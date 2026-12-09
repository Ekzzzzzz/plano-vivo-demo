// Las piezas se integran por contrato: el sector de prueba compartido de planos/ (T03) tiene que
// ser lo que la base (T02) publica. Se cargan los 623 lotes del catálogo como una primera carga
// (crear las filas del plano y después importar el catálogo como editor) y `mapa_publico` debe
// dar exactamente el JSON v2 de ejemplo, salvo la revisión y la fecha, que son de cada base.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const raiz = new URL('../', import.meta.url);
const carpeta = new URL('planos/ejemplos/sector-compartido/', raiz);
const leer = async ruta => JSON.parse(await readFile(new URL(ruta, carpeta), 'utf8'));
const usuario = '00000000-0000-4000-8000-000000000001';

const db = new PGlite();
let sector, catalogo, publico;

before(async () => {
  sector = await leer('sector.json');
  [catalogo, publico] = await Promise.all([leer(sector.catalogo), leer(sector.publico)]);
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create role authenticator noinherit;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
  `);
  await db.exec(await readFile(new URL('db/esquema.sql', raiz), 'utf8'));
});

after(() => db.close());

test('el sector compartido apunta a archivos que existen y es del mismo proyecto y sector', async () => {
  assert.equal(catalogo.proyecto, sector.proyecto);
  assert.equal(publico.proyecto, sector.proyecto);
  assert.deepEqual(publico.sectores, [sector.sector]);
  const geo = await leer(sector.geojson);
  const ids = geo.features.map(f => f.id);
  assert.deepEqual(new Set(ids), new Set(catalogo.filas.map(f => f.codigo)));
  for (const f of geo.features) assert.equal(f.properties.id, f.id);
});

test('lo que publica la base con ese catálogo es el JSON v2 de ejemplo', async () => {
  const { proyecto } = sector;
  await db.query('insert into auth.users values ($1)', [usuario]);
  await db.query('insert into public.proyectos values ($1, $1)', [proyecto]);
  await db.query('insert into public.sectores values ($1, $2, true)', [proyecto, sector.sector]);
  await db.query('update public.proyectos set campos = $2 where proyecto = $1', [proyecto, JSON.stringify(publico.campos)]);
  await db.query('insert into public.editores_proyecto values ($1, $2)', [usuario, proyecto]);
  // Las filas nacen del plano (código y área); el estado, los precios y los planes llegan con el catálogo.
  for (const fila of catalogo.filas) {
    const [s, manzana, lote] = fila.codigo.split('-');
    await db.query('insert into public.lotes(proyecto, sector, manzana, lote, area_m2) values ($1, $2, $3, $4, $5)',
      [proyecto, s, manzana, lote, fila.area_m2]);
  }

  await db.exec('begin; set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [usuario]);
  const { rows: [{ resultado }] } = await db.query('select public.importar_lotes($1::jsonb, false) as resultado', [JSON.stringify(catalogo)]);
  assert.ok(resultado.cambios.every(c => !c.conflicto), 'la primera carga no tiene conflictos');
  await db.exec('commit');

  await db.exec('begin; set local role publicador');
  const { rows: [{ mapa }] } = await db.query('select public.mapa_publico($1) as mapa', [proyecto]);
  await db.exec('rollback');

  const { revision, publicado_en, ...resto } = mapa;
  const { revision: _r, publicado_en: _p, ...esperado } = publico;
  assert.ok(Number.isSafeInteger(revision) && revision > 0);
  assert.match(publicado_en, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(Object.keys(resto.lotes).length, catalogo.filas.length);
  assert.deepEqual(resto, esperado);
});
