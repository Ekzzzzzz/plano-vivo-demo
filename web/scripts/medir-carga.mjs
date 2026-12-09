// Variante del instrumento del plan técnico. Conserva perfiles, Brotli 5, CPU, viewport y contabilidad CDP.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, statSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { extname, join, normalize, resolve } from "node:path";
import { brotliCompressSync, constants as zc } from "node:zlib";

const [dist, salida, perfilRed = "lento", carpetaPerfiles = ".tmp", comparacion] = process.argv.slice(2);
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
  const ruta = decodeURIComponent(new URL(req.url, "http://x").pathname);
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
  try { rmSync(perfil, { recursive: true, force: true }); } catch {}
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

const lote = "M-10";
const titulo = "Mz M · Lote 10";
const confirmar = [];
const exigir = (condicion, mensaje) => { if (!condicion) confirmar.push(mensaje); };
const todas = () => [...peticiones.values()].filter(r => /^https?:/.test(r.url));
const enFase = nombre => todas().filter(r => r.fase === nombre);
const ruta = r => new URL(r.url).pathname;
const esri = r => /(^|\.)(arcgis\.com|arcgisonline\.com)$/.test(new URL(r.url).hostname);
const relieve = r => /elevation-tiles|\/relieve\/|terrarium/i.test(r.url);
const sentinel = r => ruta(r).startsWith("/entorno/");
const media = r => ruta(r).startsWith("/media/");
const exito = r => r.estado >= 200 && r.estado < 400 && !r.falla;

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
async function captura(nombre) {
  const r = await cdp("Page.captureScreenshot", { format: "jpeg", quality: 75 });
  writeFileSync(join(salida, nombre + ".jpg"), Buffer.from(r.result.data, "base64"));
}
async function clic(id) { await evaluar(`document.getElementById(${JSON.stringify(id)}).click()`); }
const quietud = () => {
  ultimaActividad = Date.now();
  return esperarQuietud(2500, 120000);
};
const ficha = `document.querySelector('#panel:not([hidden]) h3')?.textContent === ${JSON.stringify(titulo)} && location.hash === '#lote=M-10'`;

// Cámara general T01/T05 a 390 × 844 en retrato. Punto de control independiente:
// centro de M-10 proyectado en Web Mercator con los cuatro vértices y el rumbo de lotes.json.
const puntoGL = { x: 259.4, y: 490.9 };
const puntoPrevio = `(() => {
  if (!document.querySelector('#app.explorando')) return false;
  if (document.querySelector('#app.con-mapa')) return ${JSON.stringify({ ...puntoGL, vista: "WebGL" })};
  const p = document.querySelector('[data-lote="M-10"]');
  if (!p) return false;
  const r = p.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
  return document.elementFromPoint(x, y) === p && { x, y, vista: "SVG" };
})()`;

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
  // about:blank destruye JS y WebGL. Mantiene la caché HTTP y el origen entre las dos visitas.
  await cdp("Page.navigate", { url: "about:blank" });
  await esperar('location.href === "about:blank"');
  peticiones.clear(); enviados.clear(); errores.length = 0;
  fase = "1-portada";
  await cdp("Page.navigate", { url });
  await esperar("document.querySelector('button.js-explorar') && document.readyState === 'complete'");
  await quietud();
  const portada = resultado.portada = resumen(enFase(fase));
  portada.fcp_ms = await evaluar("Math.round(performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? -1)");
  portada.lcp_ms = await evaluar("Math.round(window.__lcp)");
  exigir(portada.bytes <= 350 * 1024 && portada.esri === 0 && portada.relieve === 0, `${cache}: presupuesto de portada`);
  exigir(portada.fcp_ms > 0 && (perfilRed !== "lento" || portada.fcp_ms <= 2000), `${cache}: FCP ${portada.fcp_ms} ms`);
  await captura(prefijo + "-1-portada");

  fase = "2-explorar";
  const boton = await evaluar("(() => { const r = document.querySelector('button.js-explorar').getBoundingClientRect(); return { x: r.x+r.width/2, y: r.y+r.height/2 }; })()");
  const inicio = performance.now();
  await tocar(boton);
  const punto = await esperar(puntoPrevio);
  await tocar(punto);
  // El relevo SVG→WebGL puede ocurrir entre localizar el punto y enviar el toque.
  if (!await evaluar(ficha) && await evaluar("document.querySelector('#panel').hidden && document.querySelector('#app.con-mapa') !== null")) {
    await tocar(puntoGL);
    punto.vista = "WebGL";
  }
  await esperar(ficha);
  resultado.primer_lote = { codigo: lote, titulo, vista: punto.vista, ms: Math.round(performance.now() - inicio) };
  exigir(perfilRed !== "lento" || resultado.primer_lote.ms <= 6000, `${cache}: primer lote en ${resultado.primer_lote.ms} ms`);
  await captura(prefijo + "-2-ficha");
  await esperar("document.querySelector('#app.con-mapa') !== null", 90000);
  await evaluar("document.querySelector('#panel .cerrar').click()");
  await clic("zoom-todo");
  await dormir(1400);
  await quietud();
  await captura(prefijo + "-3-general");
  await tocar(puntoGL);
  await esperar(ficha);
  resultado.toque_webgl = lote;
  await evaluar("document.querySelector('#panel .cerrar').click()");
  await clic("zoom-todo");
  await dormir(1400);
  await quietud();
  exigir(!todas().some(esri), `${cache}: Esri antes de pedir Satélite`);
  fase = "3-satelite";
  await clic("ver-satelite");
  await quietud();
  exigir(enFase(fase).some(r => esri(r) && exito(r)), `${cache}: no llegó el satélite`);
  resultado.teselas_vista_general = enFase(fase).filter(esri).map(ruta);
  // Intersección del rectángulo de pantalla girado con la cuadrícula XYZ, en la
  // misma cámara de puntoGL (zoom 16.33925, rumbo 241.4°, raster de 256 px a z17).
  const visibles = new Set([
    "17/69716/37387", "17/69716/37388",
    "17/69717/37386", "17/69717/37387", "17/69717/37388", "17/69717/37389",
    "17/69718/37386", "17/69718/37387",
  ]);
  for (const tile of resultado.teselas_vista_general) {
    exigir(visibles.has(tile.split("/").slice(-3).join("/")), `${cache}: tesela fuera de vista ${tile}`);
  }
  exigir(!todas().some(sentinel), `${cache}: Sentinel antes de alejarse`);
  fase = "4-entorno";
  await clic("zoom-menos");
  await dormir(500);
  await quietud();
  exigir(enFase(fase).some(r => sentinel(r) && exito(r)), `${cache}: no llegó Sentinel al alejarse`);
  fase = "5-3d";
  await clic("modo-3d");
  await dormir(1000);
  await quietud();
  exigir(!todas().some(relieve), `${cache}: se pidió un modelo de elevación`);
  exigir(!todas().some(media), `${cache}: se adelantó el video o su cartel`);
  fase = "6-video";
  await evaluar("document.querySelector('#avance-video').scrollIntoView({behavior:'instant',block:'center'})");
  await esperar("document.querySelector('#avance-video').readyState >= 2");
  exigir(enFase(fase).some(r => media(r) && ruta(r).endsWith(".mp4") && exito(r)), `${cache}: no llegó el video`);
  resultado.por_fase = Object.fromEntries([...new Set(todas().map(r => r.fase))].map(f => [f, resumen(enFase(f))]));
  resultado.errores_consola = [...errores];
  exigir(!errores.length, `${cache}: errores de consola (ver JSON)`);
  if (cache === "caliente") exigir(todas().some(r => r.cache), "La visita caliente no acreditó uso de caché HTTP");
}

async function compararRelieve() {
  // Igual código, orientación, centro, zoom y pitch en ambos builds. Quitar la imagen
  // satelital permite ver los bordes de los lotes y los objetos contra el terreno.
  await cdp("Page.navigate", { url: url + "#lote=M-10" });
  await esperar(ficha);
  await esperar("document.querySelector('.maplibregl-canvas') !== null");
  await quietud();
  await evaluar("document.querySelector('#panel .cerrar').click()");
  if (await evaluar("document.querySelector('#ver-satelite').getAttribute('aria-pressed') === 'true'")) await clic("ver-satelite");
  await clic("modo-3d");
  await dormir(1500);
  await quietud();
  await captura(comparacion + "-lote-3d");
  await clic("zoom-todo");
  await dormir(1500);
  await quietud();
  await captura(comparacion + "-general-3d");
  if (comparacion === "con-relieve") assert.ok(todas().some(r => relieve(r) && exito(r)), "T01 sin elevación recibida: comparación inválida");
  else assert.ok(!todas().some(relieve), "Se pidió elevación en T05");
}

if (comparacion) {
  await compararRelieve();
} else {
  const informe = { perfil: P.nombre, fecha: new Date().toISOString(), equipo: "Chrome de escritorio emulando celular", fallas: confirmar };
  for (const cache of ["frio", "caliente"]) {
    informe[cache] = {};
    try { await visita(cache, informe[cache]); }
    catch (error) { confirmar.push(`${cache}: ${error.message}`); await captura(`${perfilRed}-${cache}-fallo`); }
    writeFileSync(join(salida, `carga-${perfilRed}.json`), JSON.stringify(informe, null, 2));
  }
  console.log(JSON.stringify(informe, null, 2));
}
await terminar(confirmar.length ? 1 : 0);
