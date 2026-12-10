// Las Pages Functions con una fuente falsa: ETag y 304, 404 de proyecto, medios juntos, visitas inválidas.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onRequestGet as mapa } from '../functions/api/mapa/[proyecto].ts';
import { onRequestGet as medios } from '../functions/api/medios/[proyecto].ts';
import { onRequestPost as visitas } from '../functions/api/visitas.ts';
import { coincide } from '../lib/http.ts';
import { hoyEnLima, validarVisita } from '../lib/visita.ts';
import { fuenteCloudflare } from '../lib/fuente.ts';
import { ErrorDeDatos } from '../lib/tipos.ts';

const MAPA = JSON.stringify({ v: 2, proyecto: 'brisas-de-arenisca', revision: 5, lotes: { 'S1-A-1': ['disponible', 120, 45000, []] } });

function fuenteFalsa({ mapaTexto = MAPA, fallar = false } = {}) {
  const guardadas = [];
  return {
    guardadas,
    async mapa(p) { if (fallar) throw new Error('caída'); return p === 'brisas-de-arenisca' ? mapaTexto : null; },
    async medios(p) {
      if (fallar) throw new Error('caída');
      return p === 'brisas-de-arenisca'
        ? { v: 1, revision: 4, proyecto: [{ url: '/supabase/x.webp', titulo: 'Nueva' }], lotes: { 'S1-A-1': [{ url: '/supabase/l.webp', titulo: '' }] }, lugares: { plaza: { url: '/supabase/p.webp', titulo: 'Plaza nueva' } } }
        : null;
    },
    async agendarVisita(v) {
      if (fallar) throw new Error('caída');
      if (v.lote === 'S9-Z-9') throw new ErrorDeDatos('El lote S9-Z-9 no existe en el proyecto');
      guardadas.push(v);
      return { id: guardadas.length };
    },
  };
}

const BUILD = { v: 1, revision: 3, proyecto: [{ url: '/media/galeria/1.webp', titulo: 'Vista', ancho: 1600, alto: 1000 }], lotes: {},
  lugares: { plaza: { url: '/media/lugares/plaza.webp', titulo: 'Plaza' }, club: { url: '/media/lugares/club.webp', titulo: 'Club' } } };
const ASSETS = { fetch: async url => new URL(url).pathname === '/datos/medios.json' ? Response.json(BUILD) : new Response('', { status: 404 }) };

const pedir = (ruta, opciones) => new Request(`http://localhost${ruta}`, opciones);

test('GET /api/mapa: 200 con ETag; 304 con If-None-Match (también débil o en lista); cuerpo tal cual', async () => {
  const env = { FUENTE: fuenteFalsa() };
  const primera = await mapa({ request: pedir('/api/mapa/brisas-de-arenisca'), env, params: { proyecto: 'brisas-de-arenisca' } });
  assert.equal(primera.status, 200);
  assert.equal(await primera.text(), MAPA);
  const etag = primera.headers.get('etag');
  assert.match(etag, /^"[0-9a-f]{32}"$/);
  assert.match(primera.headers.get('cache-control'), /max-age=0/);
  assert.match(primera.headers.get('content-type'), /application\/json/);
  for (const cabecera of [etag, `W/${etag}`, `"otro", ${etag}`, '*']) {
    const r = await mapa({ request: pedir('/api/mapa/brisas-de-arenisca', { headers: { 'if-none-match': cabecera } }), env, params: { proyecto: 'brisas-de-arenisca' } });
    assert.equal(r.status, 304, cabecera);
    assert.equal(r.headers.get('etag'), etag);
    assert.equal(await r.text(), '');
  }
  const viejo = await mapa({ request: pedir('/api/mapa/brisas-de-arenisca', { headers: { 'if-none-match': '"viejo"' } }), env, params: { proyecto: 'brisas-de-arenisca' } });
  assert.equal(viejo.status, 200);
  const otroEnv = { FUENTE: fuenteFalsa({ mapaTexto: MAPA.replace('45000', '46000') }) };
  const cambiado = await mapa({ request: pedir('/api/mapa/brisas-de-arenisca', { headers: { 'if-none-match': etag } }), env: otroEnv, params: { proyecto: 'brisas-de-arenisca' } });
  assert.equal(cambiado.status, 200, 'un cuerpo distinto cambia el ETag');
});

test('GET /api/mapa: proyecto inexistente o mal escrito = 404; fuente caída = 503', async () => {
  const env = { FUENTE: fuenteFalsa() };
  for (const proyecto of ['otro-proyecto', 'Con-Mayusculas', '../x', '']) {
    const r = await mapa({ request: pedir(`/api/mapa/${proyecto}`), env, params: { proyecto } });
    assert.equal(r.status, 404, proyecto);
    assert.equal((await r.json()).error, 'PROYECTO_DESCONOCIDO');
  }
  const caida = await mapa({ request: pedir('/api/mapa/brisas-de-arenisca'), env: { FUENTE: fuenteFalsa({ fallar: true }) }, params: { proyecto: 'brisas-de-arenisca' } });
  assert.equal(caida.status, 503);
});

test('GET /api/medios: junta build + subidos (lo subido primero; el lugar subido reemplaza), con ETag y 404', async () => {
  const env = { FUENTE: fuenteFalsa(), ASSETS };
  const r = await medios({ request: pedir('/api/medios/brisas-de-arenisca'), env, params: { proyecto: 'brisas-de-arenisca' } });
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  assert.equal(cuerpo.revision, 7);
  assert.deepEqual(cuerpo.proyecto.map(m => m.titulo), ['Nueva', 'Vista']);
  assert.equal(cuerpo.lugares.plaza.titulo, 'Plaza nueva');
  assert.equal(cuerpo.lugares.club.titulo, 'Club');
  assert.equal(cuerpo.lotes['S1-A-1'].length, 1);
  const r304 = await medios({ request: pedir('/api/medios/brisas-de-arenisca', { headers: { 'if-none-match': r.headers.get('etag') } }), env, params: { proyecto: 'brisas-de-arenisca' } });
  assert.equal(r304.status, 304);
  const sinBuild = await medios({ request: pedir('/api/medios/brisas-de-arenisca'), env: { FUENTE: fuenteFalsa() }, params: { proyecto: 'brisas-de-arenisca' } });
  assert.equal((await sinBuild.json()).revision, 4);
  const nada = await medios({ request: pedir('/api/medios/no-existe'), env, params: { proyecto: 'no-existe' } });
  assert.equal(nada.status, 404);
});

const manana = new Date(Date.now() + 86400_000 * 2).toISOString().slice(0, 10);
const VALIDA = { proyecto: 'brisas-de-arenisca', lote: 'S1-A-1', nombre: 'Ana Pérez', contacto: 'ana@ejemplo.test', fecha: manana, mensaje: 'Quiero ver el lote' };

async function enviar(cuerpo, env = { FUENTE: fuenteFalsa() }, tipo = 'application/json') {
  const r = await visitas({ request: pedir('/api/visitas', { method: 'POST', headers: { 'content-type': tipo }, body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo) }), env, params: {} });
  return { estado: r.status, cuerpo: await r.json() };
}

test('POST /api/visitas: 201 {id} con datos válidos; sin lote también', async () => {
  const env = { FUENTE: fuenteFalsa() };
  assert.deepEqual(await enviar(VALIDA, env), { estado: 201, cuerpo: { id: 1 } });
  const sinLote = await enviar({ ...VALIDA, lote: null, contacto: '000 0000 000' /* forma de teléfono, sin ser un número real */, mensaje: undefined }, env);
  assert.equal(sinLote.estado, 201);
  assert.equal(env.FUENTE.guardadas[1].lote, null);
  assert.equal(env.FUENTE.guardadas[1].mensaje, '');
});

test('POST /api/visitas: inválidas = 400 con el campo; tipo, tamaño y JSON; la base rechaza = 400; caída = 503', async () => {
  const casos = [
    [{ ...VALIDA, nombre: 'A' }, 'nombre'],
    [{ ...VALIDA, contacto: 'sin contacto' }, 'contacto'],
    [{ ...VALIDA, fecha: '2020-01-01' }, 'fecha'],
    [{ ...VALIDA, fecha: '2026-02-30' }, 'fecha'],
    [{ ...VALIDA, lote: 's1-a-1' }, 'lote'],
    [{ ...VALIDA, proyecto: 'Otro Proyecto' }, 'proyecto'],
    [{ ...VALIDA, mensaje: 'x'.repeat(1001) }, 'mensaje'],
    [{ ...VALIDA, nombre: 42 }, 'nombre'],
  ];
  for (const [cuerpo, campo] of casos) {
    const r = await enviar(cuerpo);
    assert.equal(r.estado, 400, campo);
    assert.equal(r.cuerpo.error, 'VISITA_INVALIDA');
    assert.ok(r.cuerpo.errores.some(e => e.campo === campo), `${campo}: ${JSON.stringify(r.cuerpo)}`);
  }
  assert.equal((await enviar([1, 2])).estado, 400);
  assert.equal((await enviar('{no es json')).estado, 400);
  assert.equal((await enviar(VALIDA, undefined, 'text/plain')).estado, 415);
  assert.equal((await enviar({ ...VALIDA, relleno: 'x'.repeat(5000) })).estado, 413);
  const rechazada = await enviar({ ...VALIDA, lote: 'S9-Z-9' });
  assert.equal(rechazada.estado, 400);
  assert.match(rechazada.cuerpo.mensaje, /no existe/);
  assert.equal((await enviar(VALIDA, { FUENTE: fuenteFalsa({ fallar: true }) })).estado, 503);
});

test('fechas: "hoy" es el de Lima y se acepta; hasta un año', () => {
  const ahora = Date.parse('2026-12-10T03:00:00Z'); // 9-dic, 22:00 en Lima
  assert.equal(hoyEnLima(ahora), '2026-12-09');
  assert.ok('visita' in validarVisita({ ...VALIDA, fecha: '2026-12-09' }, ahora));
  assert.ok('errores' in validarVisita({ ...VALIDA, fecha: '2027-12-10' }, ahora));
});

test('coincide(): etiquetas fuertes, débiles, listas y comodín', () => {
  assert.ok(coincide('"a"', '"a"'));
  assert.ok(coincide('W/"a"', '"a"'));
  assert.ok(coincide('"b", "a"', '"a"'));
  assert.ok(coincide('*', '"a"'));
  assert.ok(!coincide('"b"', '"a"'));
  assert.ok(!coincide(null, '"a"'));
});

test('fuente de Cloudflare: lee KV y agenda por la RPC de Supabase (fetch simulado)', async () => {
  const kv = new Map([['mapa:brisas-de-arenisca', MAPA]]);
  const env = { MAPAS: { get: async c => kv.get(c) ?? null }, SUPABASE_URL: 'https://ejemplo.supabase.co/', SUPABASE_ANON_KEY: 'anon' };
  const fuente = fuenteCloudflare(env);
  assert.equal(await fuente.mapa('brisas-de-arenisca'), MAPA);
  assert.equal(await fuente.mapa('otro'), null);
  assert.deepEqual(await fuente.medios('brisas-de-arenisca'), { v: 1, revision: 0, proyecto: [], lotes: {}, lugares: {} });
  assert.equal(await fuente.medios('otro'), null);
  const original = globalThis.fetch;
  const llamadas = [];
  globalThis.fetch = async (url, opciones) => {
    llamadas.push([url, opciones]);
    const cuerpo = JSON.parse(opciones.body);
    if (cuerpo.p_lote === 'S9-Z-9') return Response.json({ code: '22023', message: 'El lote S9-Z-9 no existe en el proyecto' }, { status: 400 });
    return Response.json(12, { status: 200 });
  };
  try {
    assert.deepEqual(await fuente.agendarVisita({ ...VALIDA }), { id: 12 });
    assert.equal(llamadas[0][0], 'https://ejemplo.supabase.co/rest/v1/rpc/agendar_visita');
    assert.equal(llamadas[0][1].headers.apikey, 'anon');
    await assert.rejects(fuente.agendarVisita({ ...VALIDA, lote: 'S9-Z-9' }), ErrorDeDatos);
  } finally {
    globalThis.fetch = original;
  }
});

test('visitas admite exactamente 4096 bytes y cancela el flujo al primer fragmento que excede el límite', async () => {
  const json = JSON.stringify(VALIDA);
  const completo = json + ' '.repeat(4096 - Buffer.byteLength(json));
  assert.equal((await enviar(completo)).estado, 201);
  let lecturas = 0;
  let cancelado = false;
  const body = new ReadableStream({
    pull(c) {
      lecturas++;
      assert.ok(lecturas <= 2);
      c.enqueue(new Uint8Array(lecturas === 1 ? 4096 : 1));
    },
    cancel() { cancelado = true; },
  }, { highWaterMark: 0 });
  const request = pedir('/api/visitas', { method: 'POST', headers: { 'content-type': 'application/json' }, body, duplex: 'half' });
  const fuente = fuenteFalsa();
  const respuesta = await visitas({ request, env: { FUENTE: fuente }, params: {} });
  assert.equal(respuesta.status, 413);
  assert.equal(lecturas, 2);
  assert.equal(cancelado, true);
  assert.deepEqual(fuente.guardadas, []);
});
