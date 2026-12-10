// Construye y sirve dist/pages con un servidor HTTP de archivos. Requiere un puerto local libre y Chrome.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { USUARIO_NAVEGADOR } from '../admin/src/datos/navegador.ts';
import { abrirChrome } from '../demo/servidor/chrome.mjs';
import { servidorEstatico } from '../demo/servidor/estaticos.mjs';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const salida = join(raiz, 'dist', 'pages');
execFileSync(process.execPath, ['demo/build-pages.mjs'], { cwd: raiz, stdio: 'inherit' });

const servir = servidorEstatico(salida);
const [regla, ...lineas] = readFileSync(join(salida, '_headers'), 'utf8').trim().split(/\r?\n/);
assert.equal(regla, '/admin/*');
const cabecerasPanel = Object.fromEntries(lineas.map(linea => {
  const i = linea.indexOf(':');
  return [linea.slice(0, i).trim(), linea.slice(i + 1).trim()];
}));
const peticionesDeApi = [];
let url;

const servidor = createServer(async (req, res) => {
  try {
    const ruta = new URL(req.url, url);
    if (/^\/(?:api|supabase)(?:\/|$)/.test(ruta.pathname) || !['GET', 'HEAD'].includes(req.method)) {
      peticionesDeApi.push(`${req.method} ${ruta.pathname}`);
      res.writeHead(404).end();
      return;
    }
    const respuesta = await servir(new Request(ruta, { method: req.method }));
    if (!respuesta) {
      res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : readFileSync(join(salida, '404.html')));
      return;
    }
    const extra = ruta.pathname.startsWith('/admin/') ? cabecerasPanel : {};
    res.writeHead(respuesta.status, { ...Object.fromEntries(respuesta.headers), ...extra });
    res.end(Buffer.from(await respuesta.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
});

let chrome;
async function apagar() {
  await chrome?.cerrar();
  if (servidor.listening) await new Promise(resolve => servidor.close(resolve));
}
for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(senal, async () => { await apagar(); process.exit(130); });
}

const texto = JSON.stringify;
const MAX_MS = 5000;
try {
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  url = `http://127.0.0.1:${servidor.address().port}`;
  const noExiste = await fetch(`${url}/esta-pagina-no-existe/`);
  assert.equal(noExiste.status, 404);
  assert.match(await noExiste.text(), /No encontramos esta página/);

  const mapa = JSON.parse(readFileSync(join(salida, 'datos/mapa-publico.json'), 'utf8'));
  const [codigo, inicial] = Object.entries(mapa.lotes).find(([codigo, l]) => codigo.startsWith('S1-') && l[0] === 'disponible' && l[2] > 0);
  const codigoJs = texto(codigo);
  const nuevoPrecio = inicial[2] + 1234;
  chrome = await abrirChrome({ carpetaPerfiles: join(raiz, '.tmp'), ancho: 390, alto: 844 });
  await chrome.cdp('Page.navigate', { url: `${url}/lote/${codigo}/` });
  await chrome.esperar(`location.hash === ${texto(`#lote=${codigo}`)}
    && window.planoVivo?.origen() === "navegador" && !!document.querySelector("#ficha .js-agendar")`, 45_000);
  assert.equal(await chrome.evaluar(`window.planoVivo.precio(${codigoJs})`), inicial[2]);

  const apertura = await chrome.cdp('Runtime.evaluate', {
    expression: 'Boolean(window.panelDemo = window.open("/admin/", "_blank"))', returnByValue: true, userGesture: true,
  });
  assert.equal(apertura.result.value, true, 'Chrome debe abrir la pestaña del panel');
  const enPanel = codigo => chrome.evaluar(`(() => { const w = window.panelDemo; const d = w.document; ${codigo} })()`);
  const verPanel = condicion => chrome.esperar(`Boolean(window.panelDemo.document.querySelector(${texto(condicion)}))`);
  async function abrirEditor() {
    await verPanel('#buscar-lote');
    await enPanel(`
      const busqueda = d.querySelector("#buscar-lote");
      busqueda.value = ${codigoJs};
      busqueda.dispatchEvent(new w.Event("input", { bubbles: true }));
      d.querySelector(${texto(`.fila-lote[data-codigo="${codigo}"]`)}).click();
    `);
    await verPanel('#guardar-lote');
  }
  await verPanel('#entrar');
  assert.match(await enPanel('return d.body.textContent'), /verdal-demo/);
  await enPanel(`
    d.querySelector("#correo").value = ${texto(USUARIO_NAVEGADOR.correo)};
    d.querySelector("#clave").value = ${texto(USUARIO_NAVEGADOR.clave)};
    d.querySelector("#entrar").click();
  `);
  await abrirEditor();
  const inicioPrecio = Date.now();
  await enPanel(`d.querySelector("#precio").value = ${texto(String(nuevoPrecio))}; d.querySelector("#guardar-lote").click();`);
  await chrome.esperar(`window.planoVivo.precio(${codigoJs}) === ${nuevoPrecio}
    && document.querySelector("#ficha .ficha-precio b")?.textContent.replace(/[^0-9]/g, "").includes(${texto(String(nuevoPrecio))})`, MAX_MS);
  console.log(`Precio en la otra pestaña en ${Date.now() - inicioPrecio} ms.`);

  const agendada = await chrome.evaluar(`(() => {
    document.querySelector("#ficha .js-agendar").click();
    const form = document.querySelector("#visita-form");
    form.elements.namedItem("nombre").value = "Visita de prueba";
    form.elements.namedItem("contacto").value = "visita@example.invalid";
    form.requestSubmit();
    return true;
  })()`);
  assert.equal(agendada, true);
  await chrome.esperar('document.querySelector("#visita-estado.ok")?.textContent.includes("Visita agendada")');
  await enPanel('w.location.hash = "#visitas";');
  await chrome.esperar('window.panelDemo.document.querySelector(".lista-visitas")?.textContent.includes("Visita de prueba")');

  await enPanel('w.location.hash = "#excel";');
  await verPanel('#archivo-excel');
  async function elegirArchivo(selector, ruta, tipo) {
    await chrome.evaluar(`(async () => {
      const w = window.panelDemo;
      const input = w.document.querySelector(${texto(selector)});
      const datos = new w.DataTransfer();
      const bytes = await (await w.fetch(${texto(ruta)})).arrayBuffer();
      datos.items.add(new w.File([bytes], ${texto(ruta.split('/').at(-1))}, { type: ${texto(tipo)} }));
      input.files = datos.files;
      input.dispatchEvent(new w.Event("change", { bubbles: true }));
    })()`);
  }
  const ejemplo = await enPanel('return d.querySelector("a[download]").getAttribute("href");');
  await elegirArchivo('#archivo-excel', ejemplo, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  await verPanel('#confirmar-importacion:not([disabled])');
  assert.equal(await enPanel('return d.querySelectorAll(".lista-cambios > li").length;'), 10);
  const inicioExcel = Date.now();
  await enPanel('d.querySelector("#confirmar-importacion").click();');
  await chrome.esperar('window.planoVivo.estado("S2-P-2") === "vendido" && window.planoVivo.precio("S2-M-8") === 47900', MAX_MS);
  console.log(`Excel en la otra pestaña en ${Date.now() - inicioExcel} ms.`);

  await enPanel('w.location.hash = "#imagenes";');
  await verPanel('#archivo-imagen');
  await enPanel(`
    const destino = d.querySelector("#destino");
    destino.value = "lote";
    destino.dispatchEvent(new w.Event("change"));
    d.querySelector("#clave-lote").value = ${codigoJs};
    d.querySelector("#titulo-imagen").value = "Foto de prueba";
  `);
  await elegirArchivo('#archivo-imagen', '/media/portada-movil-780.webp', 'image/webp');
  await verPanel('#subir-imagen:not([disabled])');
  await enPanel('d.querySelector("#subir-imagen").click();');
  await chrome.esperar('document.querySelector(\'#ficha img[alt="Foto de prueba"]\')?.src.startsWith("blob:")', MAX_MS);
  assert.equal(await chrome.evaluar('(async () => (await fetch(document.querySelector(".ficha-fotos img").src)).ok)()'), true);

  const nueva = await chrome.cdp('Runtime.evaluate', {
    expression: `Boolean(window.mapaNuevo = window.open(${texto(`/lote/${codigo}/`)}, "_blank"))`,
    returnByValue: true, userGesture: true,
  });
  assert.equal(nueva.result.value, true);
  await chrome.esperar(`window.mapaNuevo.planoVivo?.precio(${codigoJs}) === ${nuevoPrecio}`);

  await enPanel('w.location.hash = "#lotes";');
  await abrirEditor();
  const inicioEstado = Date.now();
  await enPanel('d.querySelector(\'input[name="estado"][value="separado"]\').click(); d.querySelector("#guardar-lote").click();');
  await chrome.esperar(`window.planoVivo.estado(${codigoJs}) === "separado"
    && document.querySelector("#ficha .chip-estado")?.classList.contains("chip-separado")`, MAX_MS);
  console.log(`Estado en la otra pestaña en ${Date.now() - inicioEstado} ms.`);

  await enPanel('w.confirm = () => true; d.querySelector("#reiniciar-demo").click();');
  await chrome.esperar(`window.planoVivo.precio(${codigoJs}) === ${inicial[2]}
    && window.mapaNuevo.planoVivo?.precio(${codigoJs}) === ${inicial[2]}
    && window.planoVivo.revision() === ${mapa.revision} && !document.querySelector(".ficha-fotos img")`, MAX_MS);
  await enPanel('w.location.hash = "#visitas";');
  await chrome.esperar('window.panelDemo.document.querySelector(".lista-visitas")?.textContent.includes("Todavía no hay visitas")');
  await enPanel('w.location.hash = "#imagenes";');
  await chrome.esperar('window.panelDemo.document.querySelector(".galeria")?.textContent.includes("Todavía no subiste imágenes")');

  assert.deepEqual(peticionesDeApi, []);
  console.log('Panel, mapa, otra pestaña, Excel, foto, visita y reinicio comprobados con un servidor de archivos.');
} finally {
  await apagar();
}
