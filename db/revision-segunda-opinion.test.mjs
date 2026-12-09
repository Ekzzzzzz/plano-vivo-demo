// Revisión de segunda opinión (otro proveedor) sobre T02, contra un PostgreSQL 17 real.
// [HALLAZGO …, corregido]: el defecto se corrigió y la prueba queda como regresión.
// [HALLAZGO …, pendiente]: `todo` (se corre, pero no rompe el comando único) hasta que su pieza lo cierre.
// Las demás son ataques que resisten (las suites originales corren casi todo en PGlite, que es PostgreSQL 19).
// Correr desde db/: node --test --test-isolation=none revision-segunda-opinion.test.mjs
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { setTimeout as esperar } from 'node:timers/promises';
import { baseConMigracion, claveDelPublicador, levantarPostgres17 } from './apoyo/postgres17.mjs';

const U = {
  a: '00000000-0000-4000-8000-0000000000a1',
  b: '00000000-0000-4000-8000-0000000000b2',
  ajeno: '00000000-0000-4000-8000-0000000000c3', // editor de otro proyecto
  suelto: '00000000-0000-4000-8000-0000000000d4', // autenticado sin ninguna membresía
};
const TODO = ['estado', 'area_m2', 'precio_contado', 'planes'];
const MATRIZ_ABIERTA = { disponible: TODO, separado: TODO, vendido: TODO };
let servidor, db, conectarApi, publicador;
const s = {};

async function valor(c, sql, args) {
  const { rows } = await c.query(sql, args);
  return Object.values(rows[0])[0];
}
async function sesionApi(rol, uid) {
  const c = await conectarApi();
  await c.query("set statement_timeout = '15s'");
  await c.query(rol === 'anon' ? 'set role anon' : 'set role authenticated');
  if (uid) await c.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: uid, role: rol })]);
  return c;
}
async function proyecto(p, { campos, lotes = [['A', '1', 120, 50000, 'solo equipo']], editores = [U.a, U.b] } = {}) {
  await db.query('insert into public.proyectos(proyecto,nombre) values ($1,$1)', [p]);
  if (campos) await db.query('update public.proyectos set campos=$1 where proyecto=$2', [JSON.stringify(campos), p]);
  await db.query("insert into public.sectores values ($1,'S1',true)", [p]);
  for (const [manzana, lote, area, precio, nota] of lotes) {
    await db.query(`insert into public.lotes(proyecto,sector,manzana,lote,area_m2,precio_contado,nota)
      values ($1,'S1',$2,$3,$4,$5,$6)`, [p, manzana, lote, area, precio, nota]);
  }
  for (const uid of editores) await db.query('insert into public.editores_proyecto values ($1,$2)', [uid, p]);
}
const guardar = (c, p, codigo, rev, cambios) => valor(c, 'select public.guardar_lote($1,$2,$3,$4::jsonb)',
  [p, codigo, rev, typeof cambios === 'string' ? cambios : JSON.stringify(cambios)]);
const exportar = (c, p) => valor(c, 'select public.exportar_lotes($1)', [p]);
const importar = (c, doc, revisar, revisados) => valor(c, 'select public.importar_lotes($1::jsonb,$2,$3::jsonb)',
  [JSON.stringify(doc), revisar, revisados === undefined ? null : JSON.stringify(revisados)]);
const mapa = p => valor(publicador, 'select public.mapa_publico($1)', [p]);
const lote = (p, codigo) => db.query('select * from public.lotes where proyecto=$1 and codigo=$2', [p, codigo])
  .then(r => r.rows[0]);

// La primera sesión toma el bloqueo dentro de una transacción; la segunda debe quedar esperándola.
async function competir(primera, segunda) {
  const { a, b } = s;
  await a.query('begin');
  let pendiente;
  try {
    const ganadora = await primera(a);
    pendiente = segunda(b).then(resultado => ({ resultado }), error => ({ error }));
    const hasta = Date.now() + 8000;
    while (!await valor(db, 'select $1::int = any(pg_blocking_pids($2))', [a.processID, b.processID])) {
      assert.ok(Date.now() < hasta, 'La segunda sesión no llegó a esperar a la primera');
      await esperar(20);
    }
    const durante = await mapa('carrera').catch(() => null);
    await a.query('commit');
    return { ganadora, segunda: await pendiente, durante };
  } finally {
    if (a.getTransactionStatus() !== 'I') await a.query('rollback');
    if (pendiente) await pendiente;
  }
}

before(async () => {
  servidor = await levantarPostgres17();
  ({ db, conectarApi } = await baseConMigracion(servidor));
  for (const uid of Object.values(U)) await db.query('insert into auth.users values ($1)', [uid]);
  s.a = await sesionApi('authenticated', U.a);
  s.b = await sesionApi('authenticated', U.b);
  s.ajeno = await sesionApi('authenticated', U.ajeno);
  s.suelto = await sesionApi('authenticated', U.suelto);
  s.anon = await sesionApi('anon');
  publicador = await servidor.conectar({ database: 'plano', user: 'publicador', password: await claveDelPublicador(db) });
});
after(async () => { await servidor?.apagar(); });

// ───────────────────────────── Hallazgos (fallan hoy) ─────────────────────────────

test('[HALLAZGO medio, corregido] la revisión pública no debe bajar al borrar y recrear un proyecto', async () => {
  const p = 'rehacer';
  await proyecto(p);
  for (let i = 0; i < 5; i++) await db.query('update public.sectores set aprobado = not aprobado where proyecto=$1', [p]);
  const antes = (await mapa(p)).revision;
  // Una recarga completa antes de salir en vivo (T15): sin historial, el borrado es posible.
  await db.query('delete from public.editores_proyecto where proyecto=$1', [p]);
  await db.query('delete from public.lotes where proyecto=$1', [p]);
  await db.query('delete from public.sectores where proyecto=$1', [p]);
  await db.query('delete from public.proyectos where proyecto=$1', [p]);
  await proyecto(p);
  const despues = (await mapa(p)).revision;
  assert.ok(despues > antes, `la revisión volvió de ${antes} a ${despues}: el Worker (T06) solo publica si sube`);
});

test('[HALLAZGO medio, pendiente] un archivo viejo no debe deshacer en silencio un lote recargado (revisión 0 reutilizada)', {
  todo: 'Pendiente para T09/T15: toca la regla aprobada de la primera carga sin fecha (ver informe de la semana 1)',
}, async () => {
  const p = 'recarga';
  await proyecto(p);
  const viejo = await exportar(s.a, p);
  assert.equal(viejo.filas[0].revision_vista, 0);
  // El administrador recarga el lote con otro precio (borrar e insertar, sin historial previo).
  await db.query("delete from public.lotes where proyecto=$1 and codigo='S1-A-1'", [p]);
  await db.query(`insert into public.lotes(proyecto,sector,manzana,lote,area_m2,precio_contado)
    values ($1,'S1','A','1',120,60000)`, [p]);
  viejo.filas[0].estado = 'separado';
  let error;
  try { await importar(s.a, viejo, false); } catch (e) { error = e; }
  const vigente = await lote(p, 'S1-A-1');
  assert.equal(Number(vigente.precio_contado), 60000,
    `el archivo anterior a la recarga devolvió el precio a ${vigente.precio_contado} sin conflicto (error: ${error?.message ?? 'ninguno'})`);
});

test('[HALLAZGO bajo, corregido] un editor no debe poder inflar el JSON público con ceros de escala', async () => {
  const p = 'escala';
  await proyecto(p, { campos: MATRIZ_ABIERTA });
  const cambios = '{"area_m2":130.' + '0'.repeat(16000) + '}';
  const r = await guardar(s.a, p, 'S1-A-1', 0, cambios);
  assert.equal(r.conflicto, false);
  const bytes = await valor(publicador, "select octet_length((public.mapa_publico($1)->'lotes'->'S1-A-1')::text)", [p]);
  assert.ok(bytes < 200, `la tupla pública de un solo lote ocupa ${bytes} bytes`);
});

test('[HALLAZGO bajo, corregido] el propietario corrige un lote desde el editor SQL identificándose (sin JWT)', async () => {
  const p = 'correccion';
  await proyecto(p);
  await db.query('begin');
  try {
    await db.query('set local role propietario');
    await db.query('savepoint sin_actor');
    await assert.rejects(db.query("update public.lotes set estado='vendido' where proyecto=$1", [p]),
      /Indique quién hace el cambio/);
    await db.query('rollback to sin_actor');
    // Lo que indica db/operacion.md: el administrador fija su usuario en la misma transacción.
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: U.a })]);
    await assert.doesNotReject(db.query("update public.lotes set estado='vendido' where proyecto=$1", [p]));
    const { rows: [h] } = await db.query('select usuario from public.historial_cambios where proyecto=$1', [p]);
    assert.equal(h.usuario, U.a);
  } finally { await db.query('rollback'); }
});

test('[HALLAZGO bajo, pendiente] las exportaciones repetidas no deben acumularse sin límite', {
  todo: 'Pendiente para T08/T09: definir la retención de las marcas de descarga',
}, async () => {
  const p = 'exportes';
  await proyecto(p, { lotes: [] });
  await db.query(`insert into public.lotes(proyecto,sector,manzana,lote,area_m2)
    select $1,'S1',chr(65 + (n-1)/30),((n-1)%30+1)::text,120 from generate_series(1,630) n`, [p]);
  for (let i = 0; i < 30; i++) await exportar(s.a, p);
  const { rows: [m] } = await db.query(`select count(*)::int as filas, sum(pg_column_size(revisiones))::int as bytes
    from mapa_privado.exportaciones where proyecto=$1`, [p]);
  console.log('30 descargas de 630 lotes sin cambios: %d filas, %d bytes en exportaciones', m.filas, m.bytes);
  assert.ok(m.filas <= 10, `${m.filas} instantáneas guardadas para un catálogo que no cambió`);
});

test('[HALLAZGO bajo, corregido en operacion.md] una restauración lógica nunca baja la revisión del origen', async () => {
  // Simula el orden de datos de pg_restore: proyectos (con su revisión) y luego sectores y lotes.
  await db.query('begin');
  try {
    await db.query('set local role propietario');
    await db.query(`insert into public.proyectos(proyecto,nombre,revision,publicado_en)
      values ('restaurado','R',57,'2026-12-01T00:00:00Z')`);
    await db.query("insert into public.sectores values ('restaurado','S1',true)");
    await db.query(`insert into public.lotes(proyecto,sector,manzana,lote,area_m2) values ('restaurado','S1','A','1',120)`);
    // operacion.md: la revisión sube (nunca baja) y publicado_en toma la fecha de la restauración.
    const { rows: [r] } = await db.query(`select revision::bigint >= 57 as no_baja,
      (select count(*)::int from public.lotes where proyecto='restaurado') as lotes
      from public.proyectos where proyecto='restaurado'`);
    assert.deepEqual(r, { no_baja: true, lotes: 1 });
  } finally { await db.query('rollback'); }
});

// ─────────────────────── Ataques que hoy resisten (regresión) ───────────────────────

test('sin membresía, de otro proyecto o anónimo: ni lectura, ni RPC, ni privado; una tabla temporal no suplanta', async () => {
  const p = 'blindado';
  await proyecto(p);
  await proyecto('ajeno-propio', { editores: [U.ajeno] });
  for (const c of [s.suelto, s.ajeno]) {
    for (const t of ['proyectos', 'sectores', 'lotes', 'historial_cambios', 'importaciones'])
      assert.equal(await valor(c, `select count(*)::int from public.${t} where proyecto=$1`, [p]), 0, t);
    await assert.rejects(guardar(c, p, 'S1-A-1', 0, { estado: 'vendido' }), { code: '42501' });
    await assert.rejects(exportar(c, p), { code: '42501' });
    await assert.rejects(importar(c, { proyecto: p, exportado_en: null, filas: [] }, true), { code: '42501' });
    for (const sql of ["select public.mapa_publico('blindado')", 'select mapa_privado.comercial(null)',
      "select nextval('mapa_privado.revision_lote')", 'select * from mapa_privado.exportaciones',
      "update public.lotes set nota='x'", `insert into public.editores_proyecto values ('${U.suelto}','blindado')`,
      "update public.sectores set aprobado=true", "update public.proyectos set campos=campos"])
      await assert.rejects(c.query(sql), { code: '42501' }, sql);
  }
  for (const sql of ['select * from public.lotes', "select public.guardar_lote('blindado','S1-A-1',0,'{}')",
    "select public.exportar_lotes('blindado')", "select public.mapa_publico('blindado')"])
    await assert.rejects(s.anon.query(sql), { code: '42501' }, sql);
  // search_path del atacante con una membresía falsa en pg_temp: las funciones usan nombres calificados.
  await s.suelto.query('create temp table editores_proyecto (usuario uuid, proyecto text)');
  await s.suelto.query('insert into pg_temp.editores_proyecto values ($1,$2)', [U.suelto, p]);
  await s.suelto.query('set search_path = pg_temp, public');
  await assert.rejects(guardar(s.suelto, p, 'S1-A-1', 0, { estado: 'vendido' }), { code: '42501' });
  await assert.rejects(exportar(s.suelto, p), { code: '42501' });
  await s.suelto.query('reset search_path');
  await s.suelto.query('drop table pg_temp.editores_proyecto');
  assert.equal((await lote(p, 'S1-A-1')).estado, 'disponible');
});

test('guardado: bordes de precio, nulos, revisión futura o negativa y lote inexistente', async () => {
  const p = 'bordes';
  await proyecto(p, { campos: MATRIZ_ABIERTA });
  let rev = 0;
  const ok = async cambios => {
    const r = await guardar(s.a, p, 'S1-A-1', rev, cambios);
    assert.equal(r.conflicto, false);
    rev = r.vigente.revision;
  };
  await ok('{"precio_contado":9999999999999.99}');
  assert.equal(await valor(publicador, "select public.mapa_publico('bordes')->'lotes'->'S1-A-1'->>2"), '9999999999999.99');
  await ok('{"area_m2":0.01,"precio_contado":0}');
  for (const malo of ['{"precio_contado":9999999999999.995}', '{"precio_contado":10000000000000}',
    '{"precio_contado":-0.01}', '{"precio_contado":"NaN"}', '{"area_m2":0}', '{"area_m2":null}', '{"estado":"Vendido"}',
    '{"estado":null}', '{"nota":5}', '{"revision":99}', '{"planes":[{"meses":12,"inicial":null,"cuota":null}]}',
    '{"planes":[{"meses":18,"inicial":1,"cuota":1}]}', '{}', 'null', '[]'])
    await assert.rejects(guardar(s.a, p, 'S1-A-1', rev, malo), undefined, malo);
  await assert.rejects(guardar(s.a, null, 'S1-A-1', rev, { nota: 'x' }), { code: '42501' });
  await assert.rejects(guardar(s.a, p, null, rev, { nota: 'x' }));
  await assert.rejects(guardar(s.a, p, 'S1-A-1', null, { nota: 'x' }), /revisión/);
  await assert.rejects(guardar(s.a, p, 'S1-A-1', -1, { nota: 'x' }), /revisión/);
  await assert.rejects(guardar(s.a, p, 'S1-Z-9', 0, { nota: 'x' }));
  const futura = await guardar(s.a, p, 'S1-A-1', rev + 1000, { estado: 'vendido' });
  assert.equal(futura.conflicto, true);
  const vigente = await lote(p, 'S1-A-1');
  assert.deepEqual([Number(vigente.revision), vigente.estado], [rev, 'disponible']);
  assert.equal(await valor(db, 'select count(*)::int from public.lotes where proyecto=$1', [p]), 1);
});

test('JSON v2: ni notas ni sectores pendientes aun con la matriz abierta; la matriz mal configurada se rechaza', async () => {
  const p = 'filtro';
  await proyecto(p, { campos: MATRIZ_ABIERTA, lotes: [['A', '1', 120, 50000, 'NOTA-SECRETA-1']] });
  await db.query("insert into public.sectores values ($1,'S2',false)", [p]);
  await db.query(`insert into public.lotes(proyecto,sector,manzana,lote,area_m2,precio_contado,nota)
    values ($1,'S2','B','1',99,1,'NOTA-SECRETA-2')`, [p]);
  const m = await mapa(p);
  const texto = JSON.stringify(m);
  assert.ok(!texto.includes('NOTA-SECRETA') && !texto.includes('S2-'));
  assert.deepEqual(m.sectores, ['S1']);
  assert.deepEqual(Object.keys(m).sort(), ['campos', 'lotes', 'proyecto', 'publicado_en', 'revision', 'sectores', 'v']);
  for (const tupla of Object.values(m.lotes)) assert.equal(tupla.length, 4);
  for (const malo of [{ ...MATRIZ_ABIERTA, disponible: ['estado', 'nota'] }, { disponible: TODO, separado: TODO },
    { ...MATRIZ_ABIERTA, reservado: TODO }, { ...MATRIZ_ABIERTA, vendido: 'estado' }, { ...MATRIZ_ABIERTA, vendido: ['area_m2'] },
    { ...MATRIZ_ABIERTA, vendido: ['estado', 'Area_m2'] }, { ...MATRIZ_ABIERTA, vendido: ['estado', ['nota']] }, []])
    await assert.rejects(db.query('update public.proyectos set campos=$1 where proyecto=$2', [JSON.stringify(malo), p]),
      { code: '23514' }, JSON.stringify(malo));
});

test('dos conexiones: guardados en lotes distintos serializan la revisión y el publicador nunca ve una a medias', async () => {
  const p = 'carrera';
  await proyecto(p, { lotes: [['A', '1', 120, 1, null], ['A', '2', 120, 1, null]] });
  const r0 = (await mapa(p)).revision;
  const { ganadora, segunda, durante } = await competir(c => guardar(c, p, 'S1-A-1', 0, { estado: 'separado' }),
    c => guardar(c, p, 'S1-A-2', 0, { estado: 'vendido' }));
  assert.equal(ganadora.conflicto, false);
  assert.equal(segunda.resultado.conflicto, false);
  assert.equal(durante.revision, r0);
  assert.equal(durante.lotes['S1-A-1'][0], 'disponible');
  const final = await mapa(p);
  assert.equal(final.revision, r0 + 2);
  assert.deepEqual([final.lotes['S1-A-1'][0], final.lotes['S1-A-2'][0]], ['separado', 'vendido']);
});

test('dos conexiones: una descarga que espera a un guardado registra la revisión confirmada', async () => {
  const p = 'descarga-espera';
  await proyecto(p);
  const { segunda } = await competir(c => guardar(c, p, 'S1-A-1', 0, { nota: 'cambio del panel' }), c => exportar(c, p));
  const doc = segunda.resultado;
  assert.ok(doc, segunda.error?.message);
  assert.equal(doc.filas[0].revision_vista, Number((await lote(p, 'S1-A-1')).revision));
  assert.equal(doc.filas[0].nota, 'cambio del panel');
  doc.filas[0].estado = 'vendido';
  assert.equal((await importar(s.a, doc, true)).cambios[0].conflicto, false);
});

test('dos conexiones: confirmar dos veces la misma vista previa aplica una sola importación', async () => {
  const p = 'doble-clic';
  await proyecto(p);
  const doc = await exportar(s.a, p);
  doc.filas[0].estado = 'vendido';
  const previa = await importar(s.a, doc, true);
  const { ganadora, segunda } = await competir(c => importar(c, doc, false, previa.cambios),
    c => importar(c, doc, false, previa.cambios));
  assert.ok(ganadora.importacion_id);
  assert.match(segunda.error?.message ?? '', /vista previa cambió/);
  assert.equal(await valor(db, 'select count(*)::int from public.importaciones where proyecto=$1', [p]), 1);
  assert.equal(await valor(db, 'select count(*)::int from public.historial_cambios where proyecto=$1', [p]), 1);
});

test('zona horaria y estilo de fecha raros en la sesión no cambian marcas ni fechas públicas', async () => {
  const p = 'horas';
  await proyecto(p);
  for (const c of [s.a, publicador]) {
    await c.query("set timezone = 'Pacific/Chatham'");
    await c.query("set datestyle = 'SQL, DMY'");
  }
  try {
    const doc = await exportar(s.a, p);
    assert.match(doc.exportado_en, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}\+00:00$/);
    // La misma marca expresada en +13:45 debe reconocerse.
    const ms = new Date(doc.exportado_en).getTime() + (13 * 60 + 45) * 60000;
    doc.exportado_en = new Date(ms).toISOString().replace('Z', '+13:45');
    doc.filas[0].estado = 'vendido';
    assert.equal((await importar(s.a, doc, true)).cambios[0].conflicto, false);
    const publico = await mapa(p);
    const esperado = await valor(db, `select to_char(publicado_en at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
      from public.proyectos where proyecto=$1`, [p]);
    assert.equal(publico.publicado_en, esperado);
  } finally {
    for (const c of [s.a, publicador]) { await c.query('reset timezone'); await c.query('reset datestyle'); }
  }
});
