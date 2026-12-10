// Los datos ficticios de la demo (demo/generar/generar.mjs): plano.json con el formato del plan, lotes que no se
// pisan ni salen de su manzana, el mismo plano al mover el centro, la copia v2 coherente con el plano y una
// semilla que la base acepta y publica igual que la copia del build.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { construirPlano, leerLugar, PROYECTO } from '../demo/generar/generar.mjs';
import { aMetrosLocales, areaFirmada, radios } from '../demo/generar/geo.mjs';

const raiz = new URL('../', import.meta.url);
const leer = async ruta => JSON.parse(await readFile(new URL(ruta, raiz), 'utf8'));
const plano = await leer('web/public/datos/plano.json');
const mapa = await leer('web/public/datos/mapa-publico.json');

// Metros locales alrededor del centro del proyecto: x al este, y al norte.
const [lng0, lat0] = plano.centro;
const [mLat, mLng] = radios(lat0);
const m = ([lng, lat]) => [(lng - lng0) * Math.PI / 180 * mLng, (lat - lat0) * Math.PI / 180 * mLat];
const esPunto = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const esAnillo = a => Array.isArray(a) && a.length >= 3 && a.every(esPunto);

test('plano.json tiene exactamente las claves del plan (más `areas`, opcional) y sus tipos', () => {
  assert.deepEqual(Object.keys(plano).sort(), ['arboles', 'areas', 'caja', 'calles', 'camaras', 'centro', 'etapas',
    'financiamiento', 'limite', 'lotes', 'lugares', 'manzanas', 'nombre', 'parques', 'plaza', 'portico', 'proyecto',
    'rumbo', 'v', 'veredas'].sort());
  assert.equal(plano.v, 1);
  assert.equal(plano.proyecto, PROYECTO);
  assert.equal(plano.nombre, 'Verdal Inmobiliaria');
  assert.ok(esPunto(plano.centro) && Number.isFinite(plano.rumbo));
  const [[o, s], [e, n]] = plano.caja;
  assert.ok(o < e && s < n);
  assert.ok(esAnillo(plano.limite));
  for (const [lng, lat] of plano.limite) assert.ok(lng >= o && lng <= e && lat >= s && lat <= n);
  assert.deepEqual(plano.etapas.map(x => [x.id, x.nombre]), [['S1', 'Etapa 1'], ['S2', 'Etapa 2']]);
  plano.etapas.forEach(x => assert.ok(esAnillo(x.poly)));
  for (const mz of plano.manzanas) {
    assert.deepEqual(Object.keys(mz).sort(), ['etiqueta', 'id', 'poly', 'sector']);
    assert.match(mz.id, /^[A-Z0-9]+$/);
    assert.ok(['S1', 'S2'].includes(mz.sector) && esAnillo(mz.poly) && esPunto(mz.etiqueta));
  }
  assert.equal(new Set(plano.manzanas.map(z => z.id)).size, plano.manzanas.length, 'letras de manzana únicas');
  for (const c of plano.calles) {
    assert.deepEqual(Object.keys(c).sort(), ['ancho_m', 'eje', 'nombre']);
    assert.ok(c.eje.length >= 2 && c.eje.every(esPunto) && c.ancho_m > 0 && c.nombre);
  }
  plano.veredas.forEach(v => assert.ok(esAnillo(v)));
  assert.ok(plano.parques.length >= 2 && plano.parques.length <= 4);
  for (const p of plano.parques) assert.ok(p.id && p.nombre && esAnillo(p.poly));
  assert.ok(esAnillo(plano.plaza.poly) && esAnillo(plano.plaza.ovalo));
  assert.ok(esPunto(plano.portico.c) && plano.portico.rumbo === plano.rumbo && plano.portico.ancho_m > 0);
  for (const a of plano.arboles) {
    assert.equal(a.length, 4);
    assert.ok(esPunto(a.slice(0, 2)) && a[2] > 0 && ['molle', 'huarango', 'palmera'].includes(a[3]));
  }
  assert.deepEqual(plano.lugares.map(l => l.id).sort(),
    ['club', 'mirador', 'parque-las-jacarandas', 'parque-los-ficus', 'plaza', 'portico']);
  for (const l of plano.lugares) {
    assert.deepEqual(Object.keys(l).sort(), ['c', 'id', 'nombre', 'texto', 'tipo']);
    assert.ok(esPunto(l.c) && l.texto.length < 100 && !l.texto.includes('\n'));
  }
  for (const c of ['general', 'lejos']) {
    assert.deepEqual(Object.keys(plano.camaras[c]).sort(), ['centro', 'pitch', 'rumbo', 'zoom']);
  }
  assert.deepEqual(plano.financiamiento, { moneda: 'PEN', separacion: 1000, inicial_min_pct: 10, inicial_max_pct: 60,
    plazos_meses: [12, 24, 36, 48, 60], tea: 0 });
});

test('los lotes: 300 a 450, de 90 a 220 m², con medidas coherentes y sin estado ni precio', () => {
  const { lotes } = plano;
  assert.ok(lotes.length >= 300 && lotes.length <= 450, `${lotes.length} lotes`);
  assert.equal(new Set(lotes.map(l => l.id)).size, lotes.length);
  const manzanas = new Map(plano.manzanas.map(z => [z.id, z]));
  for (const l of lotes) {
    assert.deepEqual(Object.keys(l).sort(), ['area_m2', 'c', 'calle', 'esquina', 'fondo_m', 'frente_m', 'frente_parque',
      'id', 'lados_m', 'lote', 'mz', 'poly', 'sector'].sort());
    assert.equal(l.id, `${l.sector}-${l.mz}-${l.lote}`);
    assert.match(l.id, /^S[12]-[A-Z0-9]+-[0-9]+$/);
    assert.equal(manzanas.get(l.mz)?.sector, l.sector);
    assert.ok(esAnillo(l.poly) && esPunto(l.c));
    assert.notDeepEqual(l.poly[0], l.poly.at(-1), 'el anillo no repite el primer punto');
    const metros = l.poly.map(m);
    assert.ok(areaFirmada(metros) < 0, `${l.id}: anillo en sentido horario`);
    assert.ok(Math.abs(Math.abs(areaFirmada(metros)) - l.area_m2) < 0.5, `${l.id}: área ${l.area_m2}`);
    assert.ok(l.area_m2 >= 90 && l.area_m2 <= 220, `${l.id}: ${l.area_m2} m²`);
    assert.equal(l.lados_m.length, l.poly.length);
    l.lados_m.forEach((lado, i) => {
      const [a, b] = [metros[i], metros[(i + 1) % metros.length]];
      assert.ok(Math.abs(Math.hypot(b[0] - a[0], b[1] - a[1]) - lado) < 0.05, `${l.id}: lado ${i}`);
    });
    assert.ok(l.lados_m[0] <= l.frente_m + 0.01 && l.lados_m[0] >= l.frente_m - 3.01, `${l.id}: el primer lado es el frente`);
    assert.ok(l.frente_m > 0 && l.fondo_m > l.frente_m);
    assert.equal(typeof l.esquina, 'boolean');
    assert.equal(typeof l.frente_parque, 'boolean');
    assert.ok(plano.calles.some(c => c.nombre === l.calle), `${l.id}: calle ${l.calle}`);
  }
  assert.ok(lotes.filter(l => l.esquina).length > 40);
  assert.ok(lotes.filter(l => l.frente_parque).length > 40);
});

// Separación de ejes para polígonos convexos: se pisan si se solapan más de 1 cm en todos los ejes.
function convexo(pts) {
  const signo = pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length], r = pts[(i + 2) % pts.length];
    return Math.sign((q[0] - p[0]) * (r[1] - q[1]) - (q[1] - p[1]) * (r[0] - q[0]));
  }).filter(Boolean);
  return signo.every(s => s === signo[0]);
}
function sePisan(a, b, tol = 0.01) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
      const eje = [y1 - y2, x2 - x1];
      const largo = Math.hypot(...eje);
      const proy = p => (p[0] * eje[0] + p[1] * eje[1]) / largo;
      const pa = a.map(proy), pb = b.map(proy);
      if (Math.min(Math.max(...pa), Math.max(...pb)) - Math.max(Math.min(...pa), Math.min(...pb)) <= tol) return false;
    }
  }
  return true;
}
const dentroConvexo = (p, poly, tol = 0.01) => poly.every((a, i) => {
  const b = poly[(i + 1) % poly.length];
  // Sentido horario: el interior queda a la derecha de cada lado.
  return ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]) <= tol;
});

test('ningún lote pisa a otro ni sale de su manzana', () => {
  const lotes = plano.lotes.map(l => ({ id: l.id, mz: l.mz, pts: l.poly.map(m) }));
  const manzanas = new Map(plano.manzanas.map(z => [z.id, z.poly.map(m)]));
  for (const [id, pts] of manzanas) {
    assert.ok(convexo(pts), `manzana ${id} convexa`);
    assert.ok(areaFirmada(pts) < 0, `manzana ${id} en sentido horario`);
  }
  const cajas = lotes.map(({ pts }) => [Math.min(...pts.map(p => p[0])), Math.min(...pts.map(p => p[1])),
    Math.max(...pts.map(p => p[0])), Math.max(...pts.map(p => p[1]))]);
  const pisados = [];
  for (let i = 0; i < lotes.length; i++) {
    assert.ok(convexo(lotes[i].pts), `${lotes[i].id} convexo`);
    const mz = manzanas.get(lotes[i].mz);
    for (const p of lotes[i].pts) assert.ok(dentroConvexo(p, mz), `${lotes[i].id} sale de la manzana ${lotes[i].mz}`);
    for (let j = i + 1; j < lotes.length; j++) {
      const [a, b] = [cajas[i], cajas[j]];
      if (a[2] < b[0] || b[2] < a[0] || a[3] < b[1] || b[3] < a[1]) continue;
      if (sePisan(lotes[i].pts, lotes[j].pts)) pisados.push(`${lotes[i].id} y ${lotes[j].id}`);
    }
  }
  assert.deepEqual(pisados, []);
  // Y la prueba sabe ver un lote encimado.
  const corrido = lotes[0].pts.map(([x, y]) => [x + 3, y]);
  assert.ok(sePisan(lotes[0].pts, corrido));
});

test('el generador es reproducible y, con otro centro y rumbo, da el mismo plano movido', () => {
  const lugar = leerLugar();
  const { plano: actual } = construirPlano(lugar);
  assert.deepEqual(actual, plano, 'web/public/datos/plano.json está al día: corre node demo/generar/generar.mjs');
  const { plano: movido } = construirPlano({ ...lugar, centro: [-79.95, -6.9], rumbo: lugar.rumbo + 35 });
  assert.equal(movido.lotes.length, plano.lotes.length);
  assert.notDeepEqual(movido.lotes[0].poly, plano.lotes[0].poly);
  plano.lotes.forEach((l, i) => {
    const otro = movido.lotes[i];
    assert.equal(otro.id, l.id);
    assert.deepEqual([otro.area_m2, otro.lados_m, otro.calle, otro.esquina, otro.frente_parque],
      [l.area_m2, l.lados_m, l.calle, l.esquina, l.frente_parque]);
    // La forma medida en el terreno es la misma: todas las distancias entre vértices (±5 cm por el redondeo).
    const [a, b] = [aMetrosLocales(l.poly), aMetrosLocales(otro.poly)];
    a.forEach((p, k) => a.forEach((q, j) => {
      const da = Math.hypot(q[0] - p[0], q[1] - p[1]), db = Math.hypot(b[j][0] - b[k][0], b[j][1] - b[k][1]);
      assert.ok(Math.abs(da - db) < 0.05, `${l.id}: vértices ${k}-${j}`);
    }));
  });
  // Distancia entre dos lotes lejanos: igual en los dos lugares.
  const d = (p, q) => {
    const [x, y] = aMetrosLocales([p, q]);
    return Math.hypot(y[0] - x[0], y[1] - x[1]);
  };
  const [primero, ultimo] = [0, plano.lotes.length - 1];
  assert.ok(Math.abs(d(plano.lotes[primero].c, plano.lotes[ultimo].c) - d(movido.lotes[primero].c, movido.lotes[ultimo].c)) < 0.1);
});

test('mapa-publico.json (contrato v2) cubre los mismos lotes con un reparto creíble', () => {
  assert.deepEqual(Object.keys(mapa).sort(), ['campos', 'lotes', 'proyecto', 'publicado_en', 'revision', 'sectores', 'v']);
  assert.equal(mapa.v, 2);
  assert.equal(mapa.proyecto, PROYECTO);
  assert.deepEqual(mapa.sectores, ['S1', 'S2']);
  assert.ok(Number.isSafeInteger(mapa.revision) && mapa.revision >= 0);
  assert.match(mapa.publicado_en, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.deepEqual(new Set(Object.keys(mapa.lotes)), new Set(plano.lotes.map(l => l.id)));
  const area = new Map(plano.lotes.map(l => [l.id, l.area_m2]));
  const cuenta = { S1: {}, S2: {} };
  for (const [codigo, [estado, m2, precio, planes]] of Object.entries(mapa.lotes)) {
    const sector = codigo.slice(0, 2);
    cuenta[sector][estado] = (cuenta[sector][estado] ?? 0) + 1;
    if (estado === 'vendido') assert.deepEqual([m2, precio, planes], [null, null, null]);
    if (estado === 'separado') assert.deepEqual([m2, precio, planes], [area.get(codigo), null, null]);
    if (estado === 'disponible') {
      assert.equal(m2, area.get(codigo));
      const pm2 = precio / m2;
      assert.ok(pm2 > 300 && pm2 < 520, `${codigo}: S/ ${pm2.toFixed(0)} por m²`);
      assert.equal(precio % 100, 0);
      assert.deepEqual(planes.map(p => p[0]), [12, 24, 36, 48]);
      for (const [meses, inicial, cuota] of planes) {
        assert.ok(Math.abs(inicial + meses * cuota - precio) <= meses * 0.005 + 1e-6, `${codigo}: plan de ${meses} meses`);
      }
    }
  }
  const total = Object.keys(mapa.lotes).length;
  const parte = e => ((cuenta.S1[e] ?? 0) + (cuenta.S2[e] ?? 0)) / total;
  assert.ok(Math.abs(parte('disponible') - 0.55) < 0.05, `disponible ${parte('disponible')}`);
  assert.ok(Math.abs(parte('separado') - 0.15) < 0.04, `separado ${parte('separado')}`);
  assert.ok(Math.abs(parte('vendido') - 0.30) < 0.05, `vendido ${parte('vendido')}`);
  assert.ok(cuenta.S1.vendido > 3 * cuenta.S2.vendido, 'la etapa 1 va más vendida');
  // Los precios varían por esquina y frente a parque.
  const pm2 = l => mapa.lotes[l.id][2] / l.area_m2;
  const disponibles = plano.lotes.filter(l => mapa.lotes[l.id][0] === 'disponible' && l.sector === 'S2');
  const promedio = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
  assert.ok(promedio(disponibles.filter(l => l.esquina).map(pm2)) > promedio(disponibles.filter(l => !l.esquina && !l.frente_parque).map(pm2)));
  assert.ok(promedio(disponibles.filter(l => l.frente_parque).map(pm2)) > promedio(disponibles.filter(l => !l.esquina && !l.frente_parque).map(pm2)));
});

test('la semilla carga en la base y publica lo mismo que la copia del build', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls; create role authenticator noinherit;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable as
        $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
    `);
    await db.exec(await readFile(new URL('db/esquema.sql', raiz), 'utf8'));
    await db.exec(await readFile(new URL('demo/semilla/semilla.sql', raiz), 'utf8'));
    await db.exec('begin; set local role publicador');
    const { rows: [{ publicado }] } = await db.query('select public.mapa_publico($1) as publicado', [PROYECTO]);
    await db.exec('rollback');
    const { revision, publicado_en, ...resto } = publicado;
    const { revision: _r, publicado_en: _p, ...esperado } = mapa;
    assert.ok(Number.isSafeInteger(revision) && revision >= mapa.revision);
    assert.deepEqual(resto, esperado);
    // Todos los lotes nacen con revisión 0: el Excel de la demo (sin «Exportado en») se importa sin conflictos.
    const { rows: [{ n }] } = await db.query('select count(*)::int as n from public.lotes where revision <> 0');
    assert.equal(n, 0);
    const semilla = await leer('demo/semilla/semilla.json');
    assert.equal(semilla.lotes.length, plano.lotes.length);
    assert.deepEqual(semilla.campos, mapa.campos);
  } finally {
    await db.close();
  }
});
