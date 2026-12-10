import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { servidorPanel } from '../../demo/servidor/estaticos.mjs';
import { crearTemporal } from '../../demo/servidor/postgres.mjs';

test('el build de Pages y las respuestas locales del panel aplican la misma CSP para el origen elegido', async t => {
  const temporal = await mkdtemp(join(tmpdir(), 'panel-'));
  t.after(() => rm(temporal, { recursive: true, force: true }));
  const raiz = fileURLToPath(new URL('../', import.meta.url));
  const anterior = process.env.VITE_SUPABASE_URL;
  t.after(() => {
    if (anterior === undefined) delete process.env.VITE_SUPABASE_URL;
    else process.env.VITE_SUPABASE_URL = anterior;
  });
  for (const origen of ['', 'https://almacen.example']) {
    process.env.VITE_SUPABASE_URL = origen;
    await build({ root: raiz, build: { outDir: temporal, emptyOutDir: true }, logLevel: 'error' });
    const reglas = await readFile(join(temporal, '_headers'), 'utf8');
    assert.match(reglas, /^\/admin\/\*/);
    const politica = reglas.match(/Content-Security-Policy: (.+)/)[1];
    assert.match(politica, /frame-ancestors 'none'/);
    assert.match(politica, /script-src 'self';/);
    assert.ok(politica.includes(`connect-src 'self'${origen ? ' ' + origen : ''};`));
    assert.ok(politica.includes(`img-src 'self'${origen ? ' ' + origen : ''} blob: data:;`));
    const servir = await servidorPanel(temporal);
    const pedir = (ruta, opciones) => servir(new Request('https://panel.example' + ruta, opciones));
    const html = await pedir('/admin/');
    assert.equal(html.status, 200);
    const js = (await html.text()).match(/src="(\/admin\/assets\/[^"]+)"/)[1];
    const archivo = await pedir(js);
    assert.equal(archivo.status, 200);
    const validado = await pedir(js, { headers: { 'if-none-match': archivo.headers.get('etag') } });
    assert.equal(validado.status, 304);
    const falta = await pedir('/admin/falta.css');
    assert.equal(falta.status, 404);
    for (const respuesta of [html, archivo, validado, falta]) {
      assert.equal(respuesta.headers.get('content-security-policy'), politica);
      assert.equal(respuesta.headers.get('x-frame-options'), 'DENY');
      assert.equal(respuesta.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(respuesta.headers.get('referrer-policy'), 'no-referrer');
    }
  }
});

test('cada instancia borra únicamente su directorio temporal', async t => {
  const [a, b] = await Promise.all([crearTemporal(), crearTemporal()]);
  t.after(() => Promise.all([a.borrar(), b.borrar()]));
  assert.notEqual(a.ruta, b.ruta);
  await writeFile(join(b.ruta, 'foto.webp'), 'prueba');
  await a.borrar();
  await assert.rejects(readFile(a.ruta), { code: 'ENOENT' });
  assert.equal(await readFile(join(b.ruta, 'foto.webp'), 'utf8'), 'prueba');
});
