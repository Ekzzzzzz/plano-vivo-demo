// El panel, el emulador y las políticas de Storage con Postgres en memoria, sin puertos.
import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { DatosSupabase } from '../admin/src/datos/supabase.ts';
import { validarArchivo } from '../admin/src/excel/importar.ts';
import { filasDePlantilla, escribirXlsx } from '../admin/src/excel/escribir-xlsx.ts';
import { emuladorSupabase } from '../demo/servidor/supabase-local.mjs';
import { crearTemporal } from '../demo/servidor/postgres.mjs';

const db = new PGlite();
const persona = { id: '00000000-0000-4000-8000-000000000011', correo: 'pruebas@example.test', clave: 'local' };
const sql = async ruta => db.exec(await readFile(new URL(ruta, import.meta.url), 'utf8'));
const valor = async (consulta, args) => Object.values((await db.query(consulta, args)).rows[0])[0];
const proyecto = 'arena';
const base = 'https://almacen.example';
const webp = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');
let temporal, atender, datos, token;

before(async () => {
  await db.exec(`
    create role anon; create role authenticated; create role service_role; create role authenticator;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $$;
    grant usage on schema auth to authenticated;
    -- Storage aporta estas tablas, sus permisos de tabla y RLS antes de instalar las políticas.
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(bucket_id text references storage.buckets, name text, primary key(bucket_id, name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, anon;
    grant select, insert, update, delete on storage.objects to authenticated, anon;
  `);
  await sql('esquema.sql');
  await sql('../borde/sql/medios-y-visitas.sql');
  await sql('../borde/sql/storage.sql');
  await db.query('insert into mapa_privado.origen_medios(base) values ($1)', [base]);
  await db.exec(`
    insert into public.proyectos values ('arena','Arena'), ('dunas','Dunas');
    insert into public.sectores values ('arena','S1',true), ('arena','S2',false);
    insert into public.lotes(proyecto,sector,manzana,lote,area_m2)
      select 'arena','S1','A',i::text,100 from generate_series(1,1105) i;
    insert into public.lotes(proyecto,sector,manzana,lote,area_m2) values ('arena','S2','B','1',110);
  `);
  await db.query('insert into auth.users values ($1)', [persona.id]);
  await db.query('insert into public.editores_proyecto values ($1,$2)', [persona.id, proyecto]);
  temporal = await crearTemporal();
  atender = emuladorSupabase({ api: { usar: fn => fn(db) }, usuarios: [persona], claveAnon: 'local', dirMedios: join(temporal.ruta, 'medios') });
  datos = new DatosSupabase({ url: base, claveAnon: 'local', fetch: (url, init) => atender(new Request(url, init), '') });
  token = (await datos.entrar(persona.correo, persona.clave)).token;
});
after(async () => {
  await db.close();
  await temporal?.borrar();
});

test('RPC anónima valida fechas de Lima, contacto y largos, y deduplica durante diez minutos', async () => {
  const pedir = (contacto, dias = 0, lote = null, nombre = 'Ejemplo', mensaje = '') => valor(`select public.agendar_visita(
    'arena',$1,$2,$3,(now() at time zone 'America/Lima')::date + $4::int,$5)`, [lote,nombre,contacto,dias,mensaje]);
  const correo = 'visita@example.test';
  await db.exec('set role anon');
  try {
    const primera = await pedir(correo);
    assert.equal(await pedir(' Visita@example.test '), primera);
    assert.notEqual(await pedir(correo, 0, 'S1-A-1'), primera);
    assert.notEqual(await pedir(correo, 365), primera);
    assert.ok(await pedir('+00 (000) 000-000'));
    for (const args of [[correo,-1], [correo,366], ['sin contacto'], ['-------'], ['a@b..test'], [null],
      ['0'.repeat(16)], [correo,0,null,'A'], [correo,0,null,'A'.repeat(121)], [correo,0,null,null],
      [correo,0,null,'Ejemplo','x'.repeat(1001)], [correo,0,'S2-B-1']]) {
      await assert.rejects(pedir(...args), { code: '22023' });
    }
    await assert.rejects(db.query('select * from visitas'), { code: '42501' });
    await db.exec('reset role');
    await db.query("update visitas set creado_en = now() - interval '11 minutes' where id=$1", [primera]);
    assert.notEqual(await pedir(correo), primera);
  } finally { await db.exec('reset role'); }
});

test('bucket y RLS permiten leer y limitan alta, reemplazo y baja a la carpeta del editor', async () => {
  assert.deepEqual((await db.query("select public,file_size_limit,allowed_mime_types from storage.buckets where id='medios'")).rows,
    [{ public: true, file_size_limit: 5242880, allowed_mime_types: ['image/webp'] }]);
  const insertar = ruta => db.query("insert into storage.objects values ('medios',$1)", [ruta]);
  await insertar('dunas/otra.webp');
  await db.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: persona.id })]);
  try {
    await db.exec('set role authenticated');
    await insertar('arena/foto.webp');
    for (const ruta of ['dunas/nueva.webp', 'arena/foto.png', 'arena/.oculta.webp', 'arena/sub/foto.webp']) {
      await assert.rejects(insertar(ruta), { code: '42501' });
    }
    await db.exec("update storage.objects set name='arena/reemplazo.webp' where name='arena/foto.webp'");
    await assert.rejects(db.exec("update storage.objects set name='dunas/nueva.webp' where name='arena/reemplazo.webp'"), { code: '42501' });
    const borrar = ruta => db.query('delete from storage.objects where name=$1 returning name', [ruta]);
    assert.deepEqual((await borrar('dunas/otra.webp')).rows, []);
    assert.equal((await borrar('arena/reemplazo.webp')).rows.length, 1);
    await db.exec('reset role; set role anon');
    assert.equal(await valor('select count(*) from storage.objects'), 1);
    await assert.rejects(insertar('arena/anon.webp'), { code: '42501' });
    assert.deepEqual((await borrar('dunas/otra.webp')).rows, []);
  } finally { await db.exec('reset role'); }
});

test('emulador, registro y baja de imágenes compartidas, origen autorizado y sectores publicados', async () => {
  const objeto = (ruta, method, sesion, body, tipo = 'image/webp') => atender(new Request(base + '/storage/v1/object/' + ruta, {
    method, headers: { apikey: 'local', authorization: 'Bearer ' + sesion, 'content-type': tipo }, body,
  }), '');
  for (const metodo of ['POST', 'PUT', 'DELETE']) {
    const cuerpo = metodo === 'DELETE' ? undefined : webp;
    assert.equal((await objeto('medios/arena/x.webp', metodo, 'local', cuerpo)).status, 401);
    assert.equal((await objeto('medios/dunas/x.webp', metodo, token, cuerpo)).status, 403);
  }
  assert.equal((await objeto('medios/arena/x.webp', 'POST', token, webp, 'image/png')).status, 415);
  assert.equal((await objeto('medios/arena/x.webp', 'POST', token, new Uint8Array(5242881))).status, 413);
  const url = await datos.subirImagen(proyecto, 'foto.webp', new Blob([webp]));
  const obtener = () => atender(new Request(url), '');
  assert.equal((await obtener()).status, 200);
  assert.equal((await objeto('medios/arena/foto.webp', 'PUT', token, webp)).status, 200);
  const registrar = (lote, direccion = url) => datos.registrarMedio(proyecto, 'lote', lote, direccion, '', 1, 1);
  const a = await registrar('S1-A-1');
  const b = await registrar('S2-B-1');
  await assert.rejects(registrar('S1-A-1', url.replace(base, 'https://otro.example')), /Storage/);
  await assert.rejects(registrar('S1-A-1', url.replace('/arena/', '/dunas/')), /Storage/);
  const publicados = () => valor("select medios_publicos('arena')->'lotes'");
  const revision = () => valor("select (medios_publicos('arena')->>'revision')::bigint");
  const previa = await revision();
  assert.deepEqual(Object.keys(await publicados()), ['S1-A-1']);
  await db.exec("update sectores set aprobado=false where proyecto='arena' and sector='S1'");
  assert.deepEqual(await publicados(), {});
  assert.ok(await revision() > previa);
  assert.equal(await datos.quitarMedio(proyecto, a.id), true);
  assert.equal((await obtener()).status, 200);
  // Si se corta la red después de borrar el objeto, la última referencia aún permite completar la baja.
  const conCorte = new DatosSupabase({ url: base, claveAnon: 'local', fetch: async (url, init) => {
    const respuesta = await atender(new Request(url, init), '');
    if (init.method === 'DELETE') throw new Error('Conexión interrumpida después de borrar el objeto');
    return respuesta;
  } });
  conCorte.retomar({ token, usuario: { id: persona.id, correo: persona.correo } });
  await assert.rejects(conCorte.quitarMedio(proyecto, b.id), /conexión/);
  assert.equal((await obtener()).status, 404);
  assert.deepEqual((await datos.medios(proyecto)).map(m => m.id), [b.id]);
  await assert.rejects(registrar('S1-A-1'), /pendiente/);
  assert.equal(await datos.quitarMedio(proyecto, b.id), true);
  assert.deepEqual(await datos.medios(proyecto), []);
});

test('catálogo completo para el Excel, medios descendentes y visitas ordenadas por fecha e id', async () => {
  await db.exec(`
    insert into medios(proyecto,destino,base,archivo,usuario)
      select 'arena','proyecto','https://almacen.example',i||'.webp','${persona.id}' from generate_series(1,1105) i;
    insert into visitas(proyecto,nombre,contacto,fecha)
      select 'arena','Ejemplo','p@example.test',current_date+(i%3) from generate_series(1,1105) i;
  `);
  const lotes = await datos.lotes(proyecto);
  assert.equal(lotes.length, 1106);
  assert.deepEqual(lotes.map(l => l.codigo), (await db.query("select codigo from lotes where proyecto='arena' order by codigo")).rows.map(r => r.codigo));
  const [titulos, ...filas] = filasDePlantilla(await datos.exportar(proyecto));
  const ultimo = lotes.at(-1).codigo;
  const bytes = await escribirXlsx([titulos, filas.find(f => f[0] === ultimo)]);
  const resultado = await validarArchivo('muestra.xlsx', bytes, proyecto, new Set(lotes.map(l => l.codigo)));
  assert.equal(resultado.datos.filas[0].codigo, ultimo);
  for (const [tabla, orden] of [['medios','id desc'], ['visitas','fecha,id']]) {
    const esperado = (await db.query(`select id from ${tabla} where proyecto='arena' order by ${orden}`)).rows;
    assert.ok(esperado.length > 1000);
    assert.deepEqual((await datos[tabla](proyecto)).map(r => r.id), esperado.map(r => r.id));
  }
});

test('actualizar medios antiguos conserva ids y URLs, y revierte la migración si encuentra otro origen', async () => {
  await db.exec(`
    insert into medios(proyecto,destino,base,archivo,usuario)
      values ('arena','proyecto','https://almacen.example','antigua.webp','${persona.id}');
    alter table medios add column url_vieja text;
    update medios set url_vieja = url;
    alter table medios drop column url, drop column base, drop column archivo, drop column retirando;
    alter table medios rename column url_vieja to url;
    alter table medios alter column url set not null;
    delete from mapa_privado.origen_medios;
    set plano.origen_medios = 'https://almacen.example';
  `);
  const anteriores = (await db.query('select id,url from medios order by id')).rows;
  assert.ok(anteriores.length);
  const ajena = anteriores[0].url.replace(base, 'https://otro.example');
  await db.query('update medios set url=$1 where id=$2', [ajena, anteriores[0].id]);
  await assert.rejects(sql('../borde/sql/medios-y-visitas.sql'), /Revise el origen/);
  await db.exec('rollback');
  assert.equal(await valor('select url from medios where id=$1', [anteriores[0].id]), ajena);
  await db.query('update medios set url=$1 where id=$2', [anteriores[0].url, anteriores[0].id]);
  await sql('../borde/sql/medios-y-visitas.sql');
  assert.deepEqual((await db.query('select id,url from medios order by id')).rows, anteriores);
});
