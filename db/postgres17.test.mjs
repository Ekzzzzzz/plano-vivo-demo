// Se ejecuta con dos sesiones TCP del panel y una tercera que observa quién bloquea a quién.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as esperar } from 'node:timers/promises';
import { baseConMigracion, claveDelPublicador, levantarPostgres17 } from './apoyo/postgres17.mjs';

const usuarios = ['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
const codigo = 'S1-A-1';
let servidor, db, conectarApi;
const sesiones = [];
async function valor(cliente, sql, args) {
  const {rows} = await cliente.query(sql, args);
  return Object.values(rows[0])[0];
}
before(async () => {
  servidor = await levantarPostgres17();
  ({db, conectarApi} = await baseConMigracion(servidor));
  for (const uid of usuarios) {
    await db.query('insert into auth.users values ($1)',[uid]);
    const cliente = await conectarApi();
    sesiones.push(cliente);
    await cliente.query("set statement_timeout = '15s'");
    await cliente.query('set role authenticated');
    await cliente.query("select set_config('request.jwt.claims',$1,false)",[JSON.stringify({sub:uid})]);
  }
});
after(async () => { await servidor?.apagar(); });

async function catalogo(proyecto) {
  await db.query('insert into public.proyectos(proyecto,nombre) values ($1,$1)',[proyecto]);
  await db.query("insert into public.sectores values ($1,'S1',true)",[proyecto]);
  await db.query(`insert into public.lotes(proyecto,sector,manzana,lote,area_m2,nota)
    values ($1,'S1','A','1',120,'solo equipo'),($1,'S1','A','2',130,null)`,[proyecto]);
  for (const uid of usuarios) await db.query('insert into public.editores_proyecto values ($1,$2)',[uid,proyecto]);
}
function guardar(cliente, proyecto, revision, estado) {
  return valor(cliente,'select public.guardar_lote($1,$2,$3,$4)',[proyecto,codigo,revision,JSON.stringify({estado})]);
}
function importar(cliente, doc, revisar) {
  return valor(cliente,'select public.importar_lotes($1,$2)',[JSON.stringify(doc),revisar]);
}
function revision(cliente, proyecto) {
  return valor(cliente,'select revision from public.lotes where proyecto=$1 and codigo=$2',[proyecto,codigo]);
}

// La segunda consulta ya está esperando a la primera cuando se confirma la ganadora.
// Adjuntar el manejador antes del sondeo evita un rechazo sin observar si el SQL falla.
async function competir(primera, segunda) {
  const [a,b] = sesiones;
  await a.query('begin');
  let pendiente;
  try {
    const ganadora = await primera(a);
    pendiente = segunda(b).then(resultado => ({resultado}), error => ({error}));
    const hasta = Date.now() + 8000;
    while (!await valor(db,'select $1::int = any(pg_blocking_pids($2))',[a.processID,b.processID])) {
      assert.ok(Date.now() < hasta, 'La segunda sesión no llegó a esperar el bloqueo de la primera');
      await esperar(20);
    }
    await a.query('commit');
    return {ganadora, segunda:await pendiente};
  } finally {
    // ROLLBACK tras COMMIT es inocuo. Ante un fallo libera al otro cliente antes de esperarle.
    if (a.getTransactionStatus() !== 'I') await a.query('rollback');
    if (pendiente) await pendiente;
  }
}

test('Postgres 17 aplica la migración como propietario sin superusuario', async () => {
  const version = await valor(db,'show server_version_num');
  assert.equal(Math.floor(Number(version)/10000),17);
  const propietario = await db.query(`select rolname, rolsuper from pg_class
    join pg_roles on pg_roles.oid = relowner where pg_class.oid = 'public.lotes'::regclass`);
  assert.deepEqual(propietario.rows,[{rolname:'propietario',rolsuper:false}]);
});

test('el login del publicador solo ejecuta mapa_publico entre los objetos de la aplicación', async () => {
  await catalogo('permisos');
  const lector = await servidor.conectar({database:'plano',user:'publicador',password:await claveDelPublicador(db)});
  assert.equal(await valor(lector,'select session_user'),'publicador');
  const permisos = await lector.query(`select proname from pg_proc join pg_namespace n on n.oid=pronamespace
    where nspname in ('public','mapa_privado') and has_schema_privilege(n.oid,'USAGE')
      and has_function_privilege(pg_proc.oid,'EXECUTE') order by proname`);
  assert.deepEqual(permisos.rows,[{proname:'mapa_publico'}]);
  assert.equal(await valor(lector,`select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where nspname in ('public','mapa_privado','auth') and case
      when relkind='r' then has_table_privilege(c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
        or has_any_column_privilege(c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
      when relkind='S' then has_sequence_privilege(c.oid,'SELECT,UPDATE,USAGE') else false end`),0);
  const banderas = await valor(lector,`select rolcanlogin and not
    (rolsuper or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)
    from pg_roles where rolname = current_user`);
  assert.ok(banderas);
  assert.equal(await valor(lector,"select has_schema_privilege('public','CREATE')"),false);
  for (const sql of ['select nota from public.lotes','update public.lotes set nota=null','set role authenticated',
    "select public.exportar_lotes('permisos')","select public.importar_lotes('{}')",
    "select public.guardar_lote('permisos','S1-A-1',0,'{}')"]) {
    await assert.rejects(lector.query(sql),{code:'42501'});
  }
  const mapa = await valor(lector,"select public.mapa_publico('permisos')");
  assert.deepEqual(mapa.lotes[codigo], ['disponible',null,null,null]);
  const api = await conectarApi();
  await assert.rejects(api.query('set role publicador'),{code:'42501'});
  await api.end();
  await lector.end();
});

test('panel contra panel devuelve el valor confirmado al editor que esperaba', async () => {
  const proyecto = 'dos-paneles';
  await catalogo(proyecto);
  const [a,b] = sesiones;
  assert.notEqual(a.processID,b.processID);
  await assert.rejects(a.query("update public.lotes set estado='vendido' where proyecto=$1",[proyecto]),{code:'42501'});
  const vistaA = await revision(a,proyecto);
  const vistaB = await revision(b,proyecto);
  const {ganadora,segunda} = await competir(c => guardar(c,proyecto,vistaA,'separado'),
    c => guardar(c,proyecto,vistaB,'vendido'));
  assert.equal(ganadora.conflicto,false);
  assert.deepEqual(segunda,{resultado:{conflicto:true,vigente:ganadora.vigente}});
  assert.equal(ganadora.vigente.estado,'separado');
  assert.ok(ganadora.vigente.revision > vistaA);
  const {rows} = await db.query('select usuario,origen from public.historial_cambios where proyecto=$1',[proyecto]);
  assert.deepEqual(rows,[{usuario:usuarios[0],origen:'panel'}]);
});

test('panel contra importación rechaza el archivo entero tras esperar el guardado', async () => {
  const proyecto = 'gana-panel';
  await catalogo(proyecto);
  const doc = await valor(sesiones[1],'select public.exportar_lotes($1)',[proyecto]);
  for (const fila of doc.filas) fila.estado = 'vendido';
  const previa = await importar(sesiones[1],doc,true);
  assert.deepEqual(previa.cambios.map(c => c.conflicto),[false,false]);
  const {segunda} = await competir(c => guardar(c,proyecto,doc.filas[0].revision_vista,'separado'),
    c => importar(c,doc,false));
  assert.match(segunda.error?.message ?? '',/Fila 2: conflicto/);
  assert.equal(await valor(db,'select count(*) from public.importaciones where proyecto=$1',[proyecto]),0);
  const {rows} = await db.query('select estado from public.lotes where proyecto=$1 order by codigo',[proyecto]);
  assert.deepEqual(rows,[{estado:'separado'},{estado:'disponible'}]);
});

test('importación contra panel devuelve al panel la nueva revisión importada', async () => {
  const proyecto = 'gana-archivo';
  await catalogo(proyecto);
  const doc = await valor(sesiones[0],'select public.exportar_lotes($1)',[proyecto]);
  const vista = await revision(sesiones[1],proyecto);
  doc.filas[0].estado = 'vendido';
  const {ganadora,segunda} = await competir(c => importar(c,doc,false),c => guardar(c,proyecto,vista,'separado'));
  assert.ok(ganadora.importacion_id);
  assert.equal(segunda.resultado.conflicto,true);
  assert.equal(segunda.resultado.vigente.estado,'vendido');
  assert.ok(segunda.resultado.vigente.revision > vista);
  const {rows} = await db.query('select origen,importacion_id from public.historial_cambios where proyecto=$1',[proyecto]);
  assert.deepEqual(rows,[{origen:'importacion',importacion_id:ganadora.importacion_id}]);
});
