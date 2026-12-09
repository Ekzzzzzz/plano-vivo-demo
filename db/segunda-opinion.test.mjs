import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { leerCsv } from '../compartido/plantilla/leer-csv.ts';
import { columnas, plazos, validarTabla } from '../compartido/plantilla/reglas.ts';

const db = new PGlite();
const proyecto = 'proyecto-prueba';
const codigo = 'S1-A-1';
const usuario = '00000000-0000-4000-8000-000000000001';

async function valor(sql, args) {
  const { rows } = await db.query(sql, args);
  return Object.values(rows[0])[0];
}

function exportar() {
  return valor('select public.exportar_lotes($1)', [proyecto]);
}

function importar(datos, revisar = true) {
  return valor('select public.importar_lotes($1::jsonb, $2)', [JSON.stringify(datos), revisar]);
}

function tablaDescargada(descarga, convertirFila, conRevision) {
  const filas = descarga.filas.map(lote => {
    const celdas = [
      lote.codigo, lote.estado, lote.area_m2, lote.precio_contado, lote.nota,
      descarga.proyecto, descarga.exportado_en,
      ...plazos.flatMap(meses => {
        const plan = lote.planes.find(p => p.meses === meses);
        return [plan?.inicial, plan?.cuota];
      }),
    ];
    if (conRevision) celdas.push(lote.revision_vista);
    return convertirFila(celdas);
  });
  const encabezado = conRevision ? [...columnas,'Revisión del lote'] : columnas;
  return [encabezado,...filas];
}

function pasarPorCsv(descarga, convertirFila = celdas => celdas, conRevision = false) {
  const csv = tablaDescargada(descarga, convertirFila, conRevision).map(fila =>
    fila.map(celda => '"' + String(celda ?? '').replaceAll('"', '""') + '"').join(';'),
  ).join('\r\n');
  const lectura = leerCsv(Buffer.from('\uFEFF' + csv));
  assert.deepEqual(lectura.diagnosticos, []);
  return validarTabla(lectura.filas, proyecto, new Set([codigo]));
}

before(async () => {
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
  await db.exec(await readFile(new URL('esquema.sql', import.meta.url), 'utf8'));
  await db.query('insert into auth.users values ($1)', [usuario]);
  await db.query('insert into public.proyectos values ($1, $1)', [proyecto]);
  await db.query("insert into public.sectores values ($1, 'S1',true)", [proyecto]);
  await db.query(`
    insert into public.lotes(proyecto, sector, manzana, lote, area_m2, precio_contado)
    values ($1, 'S1', 'A', '1', 120.25, 35000)
  `, [proyecto]);
  await db.query(`update public.proyectos set campos = '{"disponible":["estado","area_m2","precio_contado","planes"],"separado":["estado"],"vendido":["estado"]}'`);
  await db.query('insert into public.editores_proyecto values ($1, $2)', [usuario, proyecto]);
});

beforeEach(async () => {
  await db.exec('begin; set local role authenticated');
  await db.query("select set_config('request.jwt.claim.sub', $1, true)", [usuario]);
});

afterEach(() => db.exec('rollback'));
after(() => db.close());

test('contrato normal de CSV a SQL: centésimas, cero, plan parcial y nota', async () => {
  const resultado = pasarPorCsv(await exportar(), celdas => {
    celdas[3] = '9999999999999,99';
    celdas[4] = 'Revisión; dijo "sí"';
    celdas[10] = '0';
    return celdas;
  });
  assert.deepEqual(resultado.diagnosticos, []);
  const previa = await importar(resultado.datos);
  assert.deepEqual(previa.cambios[0].nuevo, {
    estado: 'disponible', area_m2: 120.25, precio_contado: 9999999999999.99,
    planes: [{ meses: 24, inicial: null, cuota: 0 }], nota: 'Revisión; dijo "sí"',
  });
  assert.equal(previa.cambios[0].conflicto, false);
  assert.ok((await importar(resultado.datos, false)).importacion_id);
  assert.equal(await valor('select precio_contado::text from public.lotes'), '9999999999999.99');
});

test('una descarga intacta con nota nula no debe generar cambios ni historial', async () => {
  const descarga = await exportar();
  assert.equal(descarga.filas[0].nota, null);
  const { datos, diagnosticos } = pasarPorCsv(descarga);
  assert.deepEqual(diagnosticos, []);
  const previa = await importar(datos);
  const aplicado = await importar(datos, false);
  const historial = await valor('select count(*)::int from public.historial_cambios');
  assert.deepEqual({ cambios: previa.cambios, importacion: aplicado.importacion_id, historial }, {
    cambios: [], importacion: null, historial: 0,
  });
});

test('una edición de solo nota audita el valor y conserva la proyección pública', async () => {
  const antes = await valor('select jsonb_build_array(estado, area_m2, precio_contado) from public.lotes');
  const { datos, diagnosticos } = pasarPorCsv(await exportar(), celdas => {
    celdas[4] = 'Revisar el martes';
    return celdas;
  });
  assert.deepEqual(diagnosticos, []);
  const aplicado = await importar(datos, false);
  assert.equal(aplicado.cambios.length, 1);
  const { anterior, nuevo } = aplicado.cambios[0];
  assert.equal(anterior.nota, null);
  assert.deepEqual(nuevo, { ...anterior, nota: 'Revisar el martes' });
  assert.deepEqual(await valor(`
    select jsonb_build_object('importacion_id', importacion_id, 'origen', origen, 'usuario', usuario)
    from public.historial_cambios
  `), { importacion_id: aplicado.importacion_id, origen: 'importacion', usuario });
  await db.exec('set local role publicador');
  const publico = await valor('select public.mapa_publico($1)', [proyecto]);
  assert.deepEqual(publico.lotes, { [codigo]: [...antes, []] });
  assert.ok(!JSON.stringify(publico).includes('Revisar el martes'));
});

test('un plan con ambos importes vacíos se rechaza antes de poder perderlo en la ida y vuelta', async () => {
  const descarga = await exportar();
  await db.exec('reset role; savepoint invalido');
  await assert.rejects(db.query("update public.lotes set planes=$1",[
    JSON.stringify([{meses:12,inicial:null,cuota:null}]),
  ]), /planes inválidos/);
  await db.exec('rollback to invalido; set local role authenticated');
  descarga.filas[0].planes = [{meses:12,inicial:null,cuota:null}];
  await assert.rejects(importar(descarga,false), /Fila 2: planes inválidos/);
});

test('una fila truncada antes del bloque de cuotas no debe borrar planes', async () => {
  await db.exec('reset role');
  await db.query("update public.lotes set planes = '[{\"meses\": 12, \"inicial\": 500, \"cuota\": 100}]', nota = ''");
  await db.exec('set local role authenticated');
  const { datos, diagnosticos } = pasarPorCsv(await exportar(), celdas => celdas.slice(0, 7));
  if (datos === null) {
    assert.ok(diagnosticos.some(d => d.nivel === 'error'));
    return;
  }
  await importar(datos, false);
  assert.deepEqual(await valor('select planes from public.lotes'), [
    { meses: 12, inicial: 500, cuota: 100 },
  ]);
});

test('SQL rechaza planes repetidos aunque ambos importes sean válidos', async () => {
  const descarga = await exportar();
  descarga.filas[0].planes = [
    { meses: 12, inicial: 500, cuota: 100 },
    { meses: 12, inicial: 600, cuota: 90 },
  ];
  await assert.rejects(importar(descarga), /Fila 2: planes inválidos/);
});

test('un precio guardado debe conservar su valor numérico al leer el JSON público', async () => {
  const descarga = await exportar();
  descarga.filas[0].precio_contado = 9999999999999.99;
  await importar(descarga, false);
  const guardado = await valor('select precio_contado::text from public.lotes');
  await db.exec('set local role publicador');
  const json = await valor('select public.mapa_publico($1)::text', [proyecto]);
  const publicado = String(JSON.parse(json).lotes[codigo][2]);
  assert.equal(publicado, guardado);
  await db.exec('reset role; savepoint tope');
  await assert.rejects(db.exec('update public.lotes set precio_contado=9007199254740993'), /check/i);
  await db.exec('rollback to tope');
  await db.exec('set local role authenticated');
  descarga.filas[0].precio_contado = JSON.rawJSON('9007199254740993');
  await assert.rejects(importar(descarga, false), /Fila 2: precio_contado fuera de rango/);
});

test('la fecha aceptada por la plantilla debe ser interpretable por el RPC', async () => {
  const resultado = pasarPorCsv(await exportar(), celdas => {
    celdas[6] = '2026-12-09T10:00:00+16:00';
    return celdas;
  });
  // Una fecha interpretable pero aún no registrada debe dar el error de descarga.
  if (resultado.datos) {
    await assert.rejects(importar(resultado.datos), /no corresponde a una exportación del proyecto/);
  } else {
    assert.ok(resultado.diagnosticos.some(d => d.codigo === 'FECHA_EXPORTACION_INVALIDA'));
  }
});

test('las funciones privilegiadas conservan un search_path fijo y separado del esquema público', async () => {
  await db.exec('reset role');
  const { rows } = await db.query(`
    select proname, proconfig
    from pg_proc join pg_namespace on pg_namespace.oid = pronamespace
    where prosecdef and nspname in ('public', 'mapa_privado')
    order by proname
  `);
  assert.deepEqual(rows.map(fila => fila.proname), [
    'auditar_lote', 'exportar_lotes', 'guardar_lote', 'importar_lotes', 'mapa_publico',
  ]);
  for (const funcion of rows) {
    assert.ok(funcion.proconfig.includes('search_path=pg_catalog, pg_temp'), funcion.proname);
  }
});

test('T09 conserva la revisión en CSV y rechaza mezclar una fila vieja con una descarga nueva', async () => {
  const vieja = await exportar();
  const editada = structuredClone(vieja);
  editada.filas[0].nota = 'vigente';
  await importar(editada,false);
  const actual = await exportar();
  const lectura = pasarPorCsv(actual, c => c, true);
  assert.deepEqual(lectura.diagnosticos, []);
  assert.equal(lectura.datos.filas[0].revision_vista, actual.filas[0].revision_vista);
  assert.deepEqual((await importar(lectura.datos)).cambios, []);
  const mezclado = {...actual,filas:vieja.filas};
  for (const conRevision of [true,false]) {
    const {datos} = pasarPorCsv(mezclado, c => c, conRevision);
    assert.equal((await importar(datos)).cambios[0].conflicto, true);
  }
  const truncado = pasarPorCsv(actual, c => c.slice(0,-1), true);
  assert.equal(truncado.datos, null);
  assert.equal(truncado.diagnosticos[0].codigo,'REVISION_INVALIDA');
  await assert.rejects(importar(pasarPorCsv(mezclado, c => c, true).datos,false), /conflicto/);
});

test('T09 confirma la eliminación explícita de cuotas con la misma vista previa', async () => {
  const inicial = await exportar();
  inicial.filas[0].planes = [{meses:12,inicial:0,cuota:100},{meses:24,inicial:null,cuota:50}];
  await importar(inicial,false);
  const doc = await exportar();
  doc.filas[0].planes.pop();
  assert.deepEqual((await importar(doc)).cambios, []);
  doc.filas[0].reemplazar_planes = true;
  const {cambios} = await importar(doc);
  assert.equal(cambios[0].anterior.planes.length,2);
  assert.equal(cambios[0].nuevo.planes.length,1);
  const confirmar = archivo => valor('select public.importar_lotes($1,false,$2)',[JSON.stringify(archivo),JSON.stringify(cambios)]);
  await db.exec('savepoint previa');
  const otro = structuredClone(doc);
  otro.filas[0].precio_contado = 10000;
  await assert.rejects(confirmar(otro), /vista previa cambió/);
  await db.exec('rollback to previa');
  assert.deepEqual((await confirmar(doc)).cambios,cambios);
});

test('ida y vuelta de notas literales en CSV y en un XLSX con celdas de texto', async () => {
  for (const prefijo of ['=','+','-','@','  =']) {
    const doc = await exportar();
    doc.filas[0].nota = prefijo + 'texto de ejemplo  ';
    await importar(doc,false);
    const descarga = await exportar();
    assert.equal(descarga.filas[0].nota,doc.filas[0].nota);
    const vuelta = pasarPorCsv(descarga, c => c, true);
    assert.deepEqual((await importar(vuelta.datos)).cambios,[]);

    const celdasXlsx = tablaDescargada(descarga, celdas => celdas.map(v => String(v ?? '')), true);
    const xlsx = spawnSync('python3',['-B','-c',`
import io, json, sys
from generar import escribir_xlsx
from leer_xlsx import leer
libro = io.BytesIO()
escribir_xlsx(libro, json.loads(sys.argv[1]))
print(json.dumps(leer(libro.getvalue())))
`,JSON.stringify(celdasXlsx)], {
      cwd:new URL('../compartido/plantilla/',import.meta.url),
      stdio:['ignore','pipe','pipe'], timeout:10000,
      encoding:'utf8',
    });
    assert.ifError(xlsx.error);
    assert.equal(xlsx.status,0,xlsx.stderr);
    const lectura = validarTabla(JSON.parse(xlsx.stdout),proyecto,new Set([codigo]));
    assert.deepEqual(lectura.diagnosticos,[]);
    assert.equal(lectura.datos.filas[0].nota,doc.filas[0].nota);
    assert.deepEqual((await importar(lectura.datos,false)).cambios,[]);
  }
});
