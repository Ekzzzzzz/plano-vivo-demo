import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { localeSocial, resolverIdioma, rutaInicio, traducir, usarIdioma } from '../web/src/textos/catalogo.ts';
import { buscarLotes, escapar, fechaCorta, nombreLote, num, soles } from '../web/src/formato.ts';

const carpeta = new URL('../web/src/textos/idiomas/', import.meta.url);
const catalogos = new Map(await Promise.all(readdirSync(carpeta).filter(n => n.endsWith('.ts')).map(async n => [
  n.slice(0, -3), (await import(new URL(n, carpeta))).default,
])));
const dist = new URL('../web/dist/', import.meta.url);
const leer = ruta => readFileSync(new URL(ruta, dist), 'utf8');
const plano = JSON.parse(leer('datos/plano.json'));
const ejemplo = plano.lotes.find(lote => lote.id === 'S1-A-7');
const es = catalogos.get('es');
const campos = frase => [...frase.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
const contenido = html => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ');

test('cada idioma tiene las mismas claves y parámetros que el español', () => {
  for (const id of ['es', 'en', 'zh', 'pt']) assert.ok(catalogos.has(id), id);
  for (const [id, { nombre, locale, textos }] of catalogos) {
    assert.ok(nombre.trim(), id);
    assert.equal(Intl.NumberFormat.supportedLocalesOf(locale).length, 1, id);
    assert.deepEqual(Object.keys(textos).sort(), Object.keys(es.textos).sort(), id);
    for (const [clave, texto] of Object.entries(textos)) {
      assert.ok(texto.trim(), `${id}: ${clave}`);
      assert.deepEqual(campos(texto), campos(es.textos[clave]), `${id}: ${clave}`);
    }
    assert.equal(textos.avisoCompleto, textos.avisoTitulo + textos.avisoDetalle, id);
    assert.ok(textos.avisoCompleto.includes('Arenisca Inmobiliaria'), id);
    if (id !== 'es') assert.notEqual(textos.avisoCompleto, es.textos.avisoCompleto, id);
  }
});

test('el build trae la portada, la 404 y cada lote con textos y metadatos localizados', () => {
  const raiz = leer('index.html');
  const etiquetas = raiz.match(/<script type="module"[^>]* src="[^"]+"/g);
  assert.ok(etiquetas?.length);
  for (const [id, catalogo] of catalogos) {
    const { locale, textos } = catalogo;
    const prefijo = rutaInicio(id).slice(1);
    const portada = leer(prefijo + 'index.html');
    const noEncontrada = leer(prefijo + '404.html');
    for (const [html, titulo, descripcion] of [
      [portada, textos.tituloPortada, textos.descripcionPortada],
      [noEncontrada, textos.titulo404, textos.descripcion404],
    ]) {
      assert.ok(html.includes(`lang="${locale}"`), id);
      assert.ok(html.includes(`>${escapar(titulo)}</title>`), id);
      assert.ok(html.includes(`content="${escapar(descripcion)}"`), id);
      assert.ok(contenido(html).includes(escapar(textos.avisoCompleto)), id);
      assert.ok(html.includes(`<option value="${id}" lang="${locale}" selected>`), id);
      for (const codigo of catalogos.keys()) assert.ok(html.includes(`<option value="${codigo}"`), codigo);
    }
    assert.ok(noEncontrada.includes(etiquetas[0]), id);
    assert.ok(portada.includes(`content="${localeSocial(locale)}"`), id);
    assert.ok(portada.includes(`>${escapar(textos.visita)}</h2>`), id);
    assert.ok(portada.includes(`>${escapar(textos.maqueta)}</button>`), id);
    for (const lote of plano.lotes) {
      const ruta = `${prefijo}lote/${lote.id}/index.html`;
      const html = leer(ruta);
      const nombre = traducir(catalogo, 'nombreLote', lote);
      assert.ok(html.includes(`<html lang="${locale}">`), ruta);
      assert.ok(html.includes(`<title>${escapar(traducir(catalogo, 'tituloLote', { lote: nombre, proyecto: plano.nombre }))}</title>`), ruta);
      assert.ok(html.includes(`content="${escapar(traducir(catalogo, 'descripcionLote', { area: num(lote.area_m2, 2, locale), proyecto: plano.nombre }))}"`), ruta);
      assert.ok(contenido(html).includes(escapar(textos.avisoCompleto)), ruta);
    }
  }
});

test('los idiomas opcionales quedan fuera de los recursos de entrada en español', async () => {
  const manifiesto = JSON.parse(leer('.vite/manifest.json'));
  const visitados = new Set();
  function recorrer(id) {
    if (visitados.has(id)) return;
    visitados.add(id);
    for (const dependencia of manifiesto[id].imports ?? []) recorrer(dependencia);
  }
  recorrer('index.html');
  const entrada = [...visitados].map(id => leer(manifiesto[id].file)).join('\n');
  assert.ok(entrada.includes(es.textos.avisoCompleto));
  for (const [id, { textos }] of catalogos) {
    if (id === 'es') continue;
    const clave = `src/textos/idiomas/${id}.ts`;
    const modulo = manifiesto[clave];
    assert.equal(modulo?.isDynamicEntry, true, id);
    assert.ok(!visitados.has(clave), id);
    assert.ok(!entrada.includes(textos.avisoCompleto), id);
    assert.ok(!leer('index.html').includes(modulo.file), id);
    const traduccion = await import(new URL(modulo.file, dist));
    assert.deepEqual(traduccion.default.textos, textos, id);
  }
});

test('la URL prevalece sobre lo guardado y los enlaces por lote conservan la elección', () => {
  const origen = 'https://demo.example';
  const idioma = (ruta, guardado) => resolverIdioma(new URL(ruta, origen), guardado, id => catalogos.has(id));
  assert.deepEqual(idioma('/', null), { elegido: 'es', explicito: null });
  assert.deepEqual(idioma('/', 'zh'), { elegido: 'zh', explicito: null });
  assert.deepEqual(idioma('/pt/#3d', 'zh'), { elegido: 'pt', explicito: 'pt' });
  assert.deepEqual(idioma('/pt/?lang=en#mapa', 'zh'), { elegido: 'en', explicito: 'en' });
  assert.deepEqual(idioma('/?lang=invalido', 'pt'), { elegido: 'pt', explicito: null });
  function seguirLote(ruta, search) {
    const script = leer(ruta).match(/<script>([\s\S]+?)<\/script>/)[1];
    let redireccion;
    runInNewContext(script, { URL, URLSearchParams, location: {
      origin: origen, search, replace: destino => { redireccion = destino; },
    } });
    return redireccion;
  }
  const redireccion = seguirLote('zh/lote/S1-A-7/index.html', '?lang=en');
  assert.equal(redireccion, `${origen}/zh/?lang=en#lote=S1-A-7`);
  assert.equal(idioma(redireccion, 'pt').elegido, 'en');
  assert.equal(idioma(seguirLote('lote/S1-A-7/index.html', ''), 'pt').elegido, 'pt');
  assert.equal(idioma(seguirLote('lote/S1-A-7/index.html', '?lang=es'), 'pt').elegido, 'es');
});

test('cada ejemplo de búsqueda abre el lote y los formatos usan Intl con PEN', () => {
  for (const [id, catalogo] of catalogos) {
    usarIdioma(id, catalogo);
    const { locale, textos } = catalogo;
    assert.ok(buscarLotes(textos.ejemploBusqueda, plano.lotes).includes(ejemplo), id);
    assert.deepEqual(buscarLotes('S1-A-7', plano.lotes), [ejemplo], id);
    assert.equal(nombreLote(ejemplo), traducir(catalogo, 'nombreLote', ejemplo), id);
    const moneda = new Intl.NumberFormat(locale, { style: 'currency', currency: 'PEN', minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const esperado = moneda.formatToParts(7240.5).map((p) => (p.type === 'currency' ? 'S/' : p.value)).join('');
    assert.equal(soles(7240.5, 2), esperado, id);
    assert.match(soles(7240.5, 2), /S\//, id);
    assert.equal(num(7240.5), new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(7240.5), id);
    assert.equal(fechaCorta('2027-01-02'), new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date('2027-01-02')), id);
  }
  usarIdioma('es', es);
});
