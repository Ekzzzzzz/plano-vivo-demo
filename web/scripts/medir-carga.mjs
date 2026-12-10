// Variante del instrumento del plan técnico. Conserva perfiles, Brotli 5, CPU, viewport y contabilidad CDP.
// Recorre la demo como en un celular: portada → "Ver mapa" (lotes y mapa completo) → ficha de un lote → "Maqueta 3D",
// en frío y con caché, y comprueba las metas (META, más abajo; ver docs/medicion-carga.md).
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, statSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { brotliCompressSync, constants as zc } from "node:zlib";

const [dist, salida, perfilRed = "lento", carpetaPerfiles = ".tmp"] = process.argv.slice(2);
if (!dist || !salida) {
  console.error("Uso: node medir-carga.mjs <dist> <carpeta-salida> <lento|rapido|sin-limite> [<carpeta-perfiles-chrome>]");
  process.exit(2);
}
// Perfiles de Chrome DevTools (los mismos números de su panel "Network throttling"; la latencia se multiplica
// porque DevTools la aplica por petición y no por paquete)
const PERFILES = {
  lento: { red: { latency: 150 * 3.75, downloadThroughput: (1.6e6 / 8) * 0.9, uploadThroughput: (750e3 / 8) * 0.9 }, cpu: 4, nombre: "4G lento (1,6 Mbps, 150 ms, CPU ×4)" },
  rapido: { red: { latency: 60 * 2.75, downloadThroughput: (9e6 / 8) * 0.9, uploadThroughput: (1.5e6 / 8) * 0.9 }, cpu: 4, nombre: "4G rápido (9 Mbps, 60 ms, CPU ×4)" },
  "sin-limite": { red: null, cpu: 1, nombre: "sin límite (para contar peticiones)" },
};
const P = PERFILES[perfilRed];
if (!P) { console.error(`Perfil desconocido: ${perfilRed}`); process.exit(2); }
const memoria = execFileSync("free", ["-m"], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" } });
console.log(memoria);
assert.ok(Number(memoria.match(/^Mem:.*?(\d+)\s*$/m)?.[1]) >= 2048, "Chrome necesita 2 GiB disponibles");
mkdirSync(salida, { recursive: true });

// --- servidor estático de dist/ con brotli para texto ---
const raiz = resolve(dist);
const tipos = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".pbf": "application/x-protobuf",
  ".mp4": "video/mp4", ".txt": "text/plain", ".xml": "application/xml" };
const comprimible = new Set([".html", ".js", ".css", ".json", ".svg", ".pbf", ".txt", ".xml"]);
const cacheBr = new Map();
// Bytes de cuerpo que envió el servidor por ruta: el worker de MapLibre no avisa "terminado" por el protocolo,
// así que su peso se toma de aquí
const enviados = new Map();
const servidor = createServer((req, res) => {
  const original = res.end.bind(res);
  res.end = (cuerpo, ...resto) => { if (cuerpo) enviados.set(new URL(req.url, "http://x").pathname, cuerpo.length); return original(cuerpo, ...resto); };
  // Las funciones del borde, emuladas con las copias del build (mismo contenido que publican)
  const ruta = decodeURIComponent(new URL(req.url, "http://x").pathname)
    .replace(/^\/api\/mapa\/[a-z0-9-]+$/, "/datos/mapa-publico.json").replace(/^\/api\/medios\/[a-z0-9-]+$/, "/datos/medios.json");
  let archivo = normalize(join(raiz, ruta));
  if (archivo !== raiz && !archivo.startsWith(raiz + "/")) { res.writeHead(403).end(); return; }
  try { if (statSync(archivo).isDirectory()) archivo = join(archivo, "index.html"); } catch { res.writeHead(404).end(); return; }
  let datos;
  try { datos = readFileSync(archivo); } catch { res.writeHead(404).end(); return; }
  const ext = extname(archivo);
  const cabeceras = { "content-type": tipos[ext] || "application/octet-stream" };
  if (comprimible.has(ext) && /\bbr\b/.test(req.headers["accept-encoding"] || "")) {
    if (!cacheBr.has(archivo)) cacheBr.set(archivo, brotliCompressSync(datos, { params: { [zc.BROTLI_PARAM_QUALITY]: 5 } }));
    datos = cacheBr.get(archivo);
    cabeceras["content-encoding"] = "br";
  }
  cabeceras["cache-control"] = ruta.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
  cabeceras.etag = `"${datos.length}-${statSync(archivo).mtimeMs}"`;
  if (req.headers["if-none-match"] === cabeceras.etag) { res.writeHead(304, cabeceras).end(); return; }
  // El video lo pide el navegador por rangos
  const rango = req.headers.range?.match(/bytes=(\d+)-(\d*)/);
  if (rango && !cabeceras["content-encoding"]) {
    const ini = +rango[1], fin = rango[2] ? +rango[2] : datos.length - 1;
    res.writeHead(206, { ...cabeceras, "content-range": `bytes ${ini}-${fin}/${datos.length}`, "accept-ranges": "bytes" }).end(datos.subarray(ini, fin + 1));
    return;
  }
  res.writeHead(200, cabeceras).end(datos);
});
await new Promise((r) => servidor.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${servidor.address().port}/`;

// --- Chrome sin pantalla; el perfil va a disco (no a /tmp, que es RAM) y se borra siempre ---
mkdirSync(carpetaPerfiles, { recursive: true });
const perfil = mkdtempSync(join(resolve(carpetaPerfiles), "chrome-carga-"));

const chrome = spawn("/usr/bin/google-chrome", ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${perfil}`,
  "--no-first-run", "--hide-scrollbars", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const terminar = async (codigo) => {
  try { chrome.kill(); } catch {}
  await new Promise((r) => { chrome.once("exit", r); setTimeout(r, 3000); });
  // Chrome puede seguir escribiendo unos instantes después de salir: se reintenta
  try { rmSync(perfil, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {}
  servidor.close(); process.exit(codigo);
};
process.on("uncaughtException", error => { console.error(error.message); void terminar(1); });
process.on("SIGINT", () => terminar(130)); process.on("SIGTERM", () => terminar(143));
setTimeout(() => { console.error("Tiempo agotado (8 min)."); terminar(1); }, 480000).unref();

let ws;
for (let i = 0; i < 50 && !ws; i++) {
  try {
    const puerto = Number(readFileSync(join(perfil, "DevToolsActivePort"), "utf8").split("\n")[0]);
    const lista = await (await fetch(`http://127.0.0.1:${puerto}/json/list`)).json();
    const pag = lista.find((p) => p.type === "page");
    if (pag) ws = new WebSocket(pag.webSocketDebuggerUrl);
    else await dormir(200);
  } catch { await dormir(200); }
}
if (!ws) { console.error("No arrancó Chrome."); await terminar(1); }
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0; const esperando = new Map();
const peticiones = new Map();   // requestId → { url, tipo, bytes, fase, inicio, fin, estado }
const errores = [];
let fase = "1-portada", ultimaActividad = Date.now();
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && esperando.has(m.id)) {
    const { ok, fail } = esperando.get(m.id);
    esperando.delete(m.id);
    m.error ? fail(new Error(m.error.message)) : ok(m);
    return;
  }
  const p = m.params;
  if (m.method === "Network.requestWillBeSent") {
    peticiones.set(p.requestId, { url: p.request.url, tipo: p.type, bytes: 0, fase, inicio: p.timestamp, fin: null, estado: null, visto: Date.now() });
    ultimaActividad = Date.now();
  } else if (m.method === "Network.requestServedFromCache") {
    const r = peticiones.get(p.requestId); if (r) r.cache = true;
  } else if (m.method === "Network.responseReceived") {
    const r = peticiones.get(p.requestId); if (r) { r.estado = p.response.status; r.tipo = p.type; r.cache ||= p.response.fromDiskCache; }
  } else if (m.method === "Network.loadingFinished") {
    const r = peticiones.get(p.requestId); if (r) { r.bytes = p.encodedDataLength; r.fin = p.timestamp; }
    ultimaActividad = Date.now();
  } else if (m.method === "Network.loadingFailed") {
    const r = peticiones.get(p.requestId); if (r) { r.falla = p.errorText; r.fin = p.timestamp; }
    ultimaActividad = Date.now();
  } else if (m.method === "Runtime.exceptionThrown") {
    errores.push(p.exceptionDetails.text);
  } else if (m.method === "Log.entryAdded" && p.entry.level === "error") {
    errores.push(`${p.entry.source} · ${p.entry.url ? new URL(p.entry.url).pathname : "consola"}`);
  }
});
const cdp = (method, params = {}) => new Promise((ok, fail) => { const n = ++id; esperando.set(n, { ok, fail }); ws.send(JSON.stringify({ id: n, method, params })); });
const evaluar = async expression => {
  const { result } = await cdp("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || "Error en la página");
  return result.result.value;
};
// Espera a que la red quede quieta `quieto` ms (o el tope)
const esperarQuietud = async (quieto, tope) => {
  const t0 = Date.now();
  while (Date.now() - t0 < tope) {
    // Una petición sin "terminado" por más de 20 s (el worker) no cuenta como actividad
    const ahora = Date.now();
    const pendientes = [...peticiones.values()].filter((r) => r.fin === null && !r.falla && ahora - r.visto < 20000).length;
    if (pendientes === 0 && Date.now() - ultimaActividad > quieto) return Date.now() - t0;
    await dormir(250);
  }
  throw new Error(`Sin quietud de red en ${fase} tras ${tope} ms`);
};

await cdp("Network.enable"); await cdp("Page.enable"); await cdp("Runtime.enable"); await cdp("Log.enable");
await cdp("Network.setCacheDisabled", { cacheDisabled: false });
await cdp("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
await cdp("Emulation.setTouchEmulationEnabled", { enabled: true });
await cdp("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" });
if (P.red) await cdp("Network.emulateNetworkConditions", { offline: false, ...P.red });
await cdp("Emulation.setCPUThrottlingRate", { rate: P.cpu });
await cdp("Page.addScriptToEvaluateOnNewDocument", { source: `
  window.__lcp = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: "largest-contentful-paint", buffered: true });` });

const LOTE = "S1-A-7";
const TITULO = "Mz A · Lote 7";
const confirmar = [];
const exigir = (condicion, mensaje) => { if (!condicion) confirmar.push(mensaje); };
const todas = () => [...peticiones.values()].filter(r => /^https?:/.test(r.url));
const enFase = nombre => todas().filter(r => r.fase === nombre);
const ruta = r => new URL(r.url).pathname;
const esri = r => /(^|\.)(arcgis\.com|arcgisonline\.com)$/.test(new URL(r.url).hostname);
const relieve = r => /\/relieve\/|terrarium/i.test(r.url);
const motorMapa = r => /\/assets\/(mapa|maplibre-gl-worker)-/.test(ruta(r));
const motor3d = r => /\/assets\/maqueta3d-/.test(ruta(r));
const exito = r => r.estado >= 200 && r.estado < 400 && !r.falla;

// Metas de esta demo con el perfil "lento" (el prototipo: 2,2 MB y el satélite a los 22 s). Justificación en
// docs/medicion-carga.md. La portada no descarga el motor del mapa ni el 3D; el mapa y el 3D se bajan al pedirlos.
const META = {
  portada_kb: 250,      // la foto de fondo (variante del celular) + HTML, CSS y JS mínimos
  lcp_ms: 3500,         // la portada con su foto, legible
  lotes_ms: 2500,       // desde "Ver mapa" hasta ver los lotes (plano SVG ya en el HTML)
  mapa_ms: 12000,       // hasta el mapa completo (MapLibre + fondo)
  mapa_kb: 900,
  maqueta_ms: 12000,    // desde "Maqueta 3D" hasta el 3D quieto (sin contar el vuelo)
  maqueta_kb: 700,
};

async function esperar(expresion, ms = 30000) {
  const inicio = Date.now();
  do {
    const valor = await evaluar(expresion);
    if (valor) return valor;
    await dormir(40);
  } while (Date.now() - inicio < ms);
  throw new Error(`No se cumplió en ${fase}: ${expresion}`);
}
async function tocar({ x, y }) {
  await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}
async function tocarSelector(sel) {
  const p = await evaluar(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await tocar(p);
}
async function captura(nombre) {
  const r = await cdp("Page.captureScreenshot", { format: "jpeg", quality: 75 });
  writeFileSync(join(salida, nombre + ".jpg"), Buffer.from(r.result.data, "base64"));
}
const quietud = () => {
  ultimaActividad = Date.now();
  return esperarQuietud(2500, 120000);
};

function resumen(recs) {
  let bytes = 0;
  for (const r of recs) {
    bytes += r.fin === null && !r.cache && new URL(r.url).origin === new URL(url).origin
      ? (enviados.get(ruta(r)) || 0) : r.bytes;
  }
  return { bytes, kb: Math.round(bytes / 1024), peticiones: recs.length, esri: recs.filter(esri).length,
    relieve: recs.filter(relieve).length, desde_cache: recs.filter(r => r.cache).length };
}

async function visita(cache, resultado) {
  const prefijo = `${perfilRed}-${cache}`;
  const lento = perfilRed === "lento";
  // about:blank destruye JS y WebGL. Mantiene la caché HTTP y el origen entre las dos visitas.
  await cdp("Page.navigate", { url: "about:blank" });
  await esperar('location.href === "about:blank"');
  peticiones.clear(); enviados.clear(); errores.length = 0;

  // 1. La portada: foto de fondo, nombre, cifras y botones
  fase = "1-portada";
  await cdp("Page.navigate", { url });
  await esperar("document.readyState === 'complete' && !!document.querySelector('.acciones .js-abrir[data-vista=mapa]')");
  await quietud();
  const portada = resultado.portada = resumen(enFase(fase));
  portada.fcp_ms = await evaluar("Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1)");
  portada.lcp_ms = await evaluar("Math.round(window.__lcp)");
  portada.foto = await evaluar("(() => { const i = document.querySelector('.hero-foto'); return i ? { src: new URL(i.currentSrc).pathname, ancho: i.naturalWidth } : null; })()");
  exigir(!enFase(fase).some(r => motorMapa(r) || motor3d(r) || relieve(r) || esri(r)), `${cache}: la portada bajó el mapa, el 3D, relieve o Esri`);
  if (cache === "frio") {
    exigir(portada.kb <= META.portada_kb, `${cache}: portada ${portada.kb} KB > ${META.portada_kb} KB`);
    exigir(!lento || (portada.lcp_ms > 0 && portada.lcp_ms <= META.lcp_ms), `${cache}: LCP ${portada.lcp_ms} ms > ${META.lcp_ms} ms`);
  }
  await captura(prefijo + "-1-portada");

  // 2. "Ver mapa": los lotes al instante (plano SVG del HTML) y luego el mapa completo
  fase = "2-mapa";
  let t0 = performance.now();
  await tocarSelector(".acciones .js-abrir[data-vista=mapa]");
  await esperar("!document.getElementById('app').hidden && !!document.querySelector('#previa svg, #app.con-mapa')", 30000);
  resultado.lotes_ms = Math.round(performance.now() - t0);
  await esperar("!!document.querySelector('#app.con-mapa') && window.planoVivo?.revision() !== null", 90000);
  resultado.mapa_ms = Math.round(performance.now() - t0);
  await quietud();
  resultado.mapa = resumen(enFase(fase));
  exigir(!enFase(fase).some(r => motor3d(r) || relieve(r) || esri(r)), `${cache}: el Mapa bajó el 3D, relieve o Esri`);
  if (cache === "frio" && lento) {
    exigir(resultado.lotes_ms <= META.lotes_ms, `${cache}: lotes a los ${resultado.lotes_ms} ms`);
    exigir(resultado.mapa_ms <= META.mapa_ms, `${cache}: mapa a los ${resultado.mapa_ms} ms`);
    exigir(resultado.mapa.kb <= META.mapa_kb, `${cache}: mapa ${resultado.mapa.kb} KB`);
  }
  await captura(prefijo + "-2-mapa");
  await evaluar(`location.hash = "#lote=${LOTE}", true`);
  await esperar(`!document.getElementById('ficha').hidden && document.getElementById('ficha').textContent.includes(${JSON.stringify(TITULO)})`);
  await dormir(800);
  await captura(prefijo + "-3-ficha");
  await evaluar("document.querySelector('#ficha .cerrar, #ficha [aria-label=Cerrar]')?.click(), true");

  // 3. La Maqueta 3D, solo al pedirla
  fase = "3-maqueta";
  t0 = performance.now();
  await tocarSelector(".vistas [data-vista='3d']");
  await esperar("document.documentElement.classList.contains('vista-3d')", 90000);
  resultado.maqueta_lista_ms = Math.round(performance.now() - t0);
  await quietud();
  resultado.maqueta_quieta_ms = Math.round(performance.now() - t0);
  resultado.maqueta = resumen(enFase(fase));
  exigir(enFase(fase).some(r => motor3d(r) && exito(r)) || cache === "caliente", `${cache}: no se bajó el módulo 3D al pedirlo`);
  if (cache === "frio" && lento) {
    exigir(resultado.maqueta_lista_ms <= META.maqueta_ms, `${cache}: 3D a los ${resultado.maqueta_lista_ms} ms`);
    exigir(resultado.maqueta.kb <= META.maqueta_kb, `${cache}: 3D ${resultado.maqueta.kb} KB`);
  }
  await captura(prefijo + "-4-maqueta");

  resultado.por_fase = Object.fromEntries([...new Set(todas().map(r => r.fase))].map(f => [f, resumen(enFase(f))]));
  resultado.mas_pesados = todas().filter(r => !r.cache).sort((a, b) => b.bytes - a.bytes).slice(0, 12)
    .map(r => ({ ruta: ruta(r), kb: Math.round(r.bytes / 1024), fase: r.fase }));
  resultado.errores_consola = [...errores];
  exigir(!errores.length, `${cache}: errores de consola (ver JSON)`);
  exigir(!todas().some(esri), `${cache}: se pidió algo a Esri`);
  if (cache === "caliente") exigir(todas().some(r => r.cache), "La visita caliente no acreditó uso de caché HTTP");
}

const informe = { perfil: P.nombre, fecha: new Date().toISOString(), equipo: "Chrome de escritorio emulando celular (390 × 844, DPR 3)", metas: META, fallas: confirmar };
for (const cache of ["frio", "caliente"]) {
  informe[cache] = {};
  try { await visita(cache, informe[cache]); }
  catch (error) { confirmar.push(`${cache}: ${error.message}`); await captura(`${perfilRed}-${cache}-fallo`); }
  writeFileSync(join(salida, `carga-${perfilRed}.json`), JSON.stringify(informe, null, 2));
}
console.log(JSON.stringify(informe, null, 2));
await terminar(confirmar.length ? 1 : 0);
