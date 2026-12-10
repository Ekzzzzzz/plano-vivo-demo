// Las imágenes de la demo, sacadas de nuestra propia Maqueta 3D (sin fotos de terceros ni de proyectos reales):
//  - la portada en dos encuadres: horizontal (web/public/media/portada-<ancho>.webp) y vertical, liviana, para la
//    primera pantalla del celular (portada-movil-<ancho>.webp; tope de peso abajo, en TOPE_MOVIL);
//  - una foto por lugar del plano (media/lugares/<id>.webp);
//  - las vistas de la galería (media/galeria/<n>.webp y <n>-800.webp);
//  - y web/public/datos/medios.json (el formato del plan: lo leen la web y borde/lib/medios.ts).
// Construye web/, lo sirve con `vite preview`, abre Chrome sin pantalla (demo/servidor/chrome.mjs), pone cada cámara
// en la maqueta, captura a alta densidad y codifica a WebP en el mismo Chrome (sin dependencias nuevas). Al final
// vuelve a construir web/ para que el build lleve las imágenes. Todo lo que levanta lo apaga, también con error o Ctrl+C.
//
// Uso (desde la raíz del repo): node demo/marca/renders.mjs [--puerto 4312] [--sin-construir]
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { abrirChrome } from "../servidor/chrome.mjs";

const raiz = fileURLToPath(new URL("../..", import.meta.url));
const web = join(raiz, "web");
const media = join(web, "public", "media");
const args = process.argv.slice(2);
const PUERTO = Number(args[args.indexOf("--puerto") + 1]) || 4312;
const construir = !args.includes("--sin-construir");
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Tope de la portada del celular (la variante de 1170 px, la que pide un celular de DPR 3): 95 KB. Es la imagen
 * más pesada de la primera pantalla medida en 4G; con ~30 KB del resto (HTML, JS, CSS, estado) la portada queda
 * bajo ~130 KB, menos de 1 s de descarga a 1,6 Mbps. La de 780 px (DPR 2) va con 60 KB.
 */
const TOPE_MOVIL = { 780: 60_000, 1170: 95_000 };
const TOPE_ANCHA = { 1280: 170_000, 1920: 300_000, 2560: 460_000 };
const AVISO = "render de la maqueta 3D (proyecto ficticio)";

/**
 * Las tomas. `general`: el proyecto entero encuadrado en una zona de la pantalla (fracciones de ancho y alto que
 * quedan libres alrededor) con Maqueta3D.camaraGeneral(); `lugar`: centrada en un lugar del plano.
 */
const PORTADA = [
  { nombre: "portada", vista: [1440, 900, 2], movil: false, anchos: TOPE_ANCHA,
    camara: { tipo: "general", libre: { left: 0.4, right: 0.03, top: 0.2, bottom: 0.1 }, otra: { pitch: 71, giro: -26, cielo: 0.1 } } },
  { nombre: "portada-movil", vista: [390, 844, 3], movil: true, anchos: TOPE_MOVIL,
    camara: { tipo: "general", libre: { left: 0.02, right: 0.02, top: 0.1, bottom: 0.6 }, otra: { pitch: 66, giro: -10, cielo: 0.08 } } },
];
const GALERIA = [
  { titulo: "Vista general del masterplan", camara: { tipo: "general", libre: { left: 0.04, right: 0.04, top: 0.06, bottom: 0.06 }, otra: { pitch: 58, giro: -8, cielo: 0.08 } } },
  { titulo: "Llegando: el proyecto entre los cerros", camara: { tipo: "general", libre: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.25 }, otra: { pitch: 74, giro: -60, cielo: 0 } } },
  { titulo: "La plaza central y su óvalo", camara: { tipo: "lugar", lugar: "plaza", zoom: 18.25, pitch: 56, giro: 35 } },
  { titulo: "El pórtico de ingreso y la alameda", camara: { tipo: "lugar", lugar: "portico", zoom: 18.3, pitch: 68, giro: 8, adelante: 70 } },
  { titulo: "Parque Las Dunas", camara: { tipo: "lugar", lugar: "parque-las-dunas", zoom: 17.85, pitch: 62, giro: -30 } },
  { titulo: "Lotes de la Etapa 1 frente al parque", camara: { tipo: "lugar", lugar: "parque-los-medanos", zoom: 18.1, pitch: 52, giro: 60 } },
];
/** Acercamiento por tipo de lugar (lo chico, más cerca) */
const ZOOM_LUGAR = { acceso: 18.55, club: 18.45, mirador: 18.6, plaza: 18.15, parque: 17.9 };

// --- servidor y Chrome, con limpieza siempre ---
let vite = null, chrome = null;
const perfiles = join(raiz, ".tmp");
const perfilesAntes = new Set(existsSync(perfiles) ? readdirSync(perfiles) : []);
async function cerrar() {
  try { await chrome?.cerrar(); } catch { /* ya cerrado */ }
  chrome = null;
  // chrome.mjs borra su perfil apenas sale el proceso principal; si algún proceso hijo aún escribía, el borrado
  // falla y el perfil queda. Aquí se barren los perfiles nuevos, con reintentos.
  await dormir(500);
  for (const n of existsSync(perfiles) ? readdirSync(perfiles) : []) {
    if (/^chrome-/.test(n) && !perfilesAntes.has(n)) rmSync(join(perfiles, n), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
  if (vite && vite.exitCode === null) { vite.kill(); await new Promise((r) => { vite.once("exit", r); setTimeout(r, 3000); }); }
  vite = null;
}
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => { void cerrar().then(() => process.exit(130)); });

function npmBuild() {
  console.log("Construyendo web/ …");
  const r = spawnSync("npm", ["run", "build", "-w", "web"], { cwd: raiz, encoding: "utf8" });
  if (r.status !== 0) { console.error((r.stdout ?? "") + (r.stderr ?? "")); throw new Error("Falló npm run build -w web"); }
  const resumen = (r.stdout ?? "").split("\n").filter((l) => /Primera pantalla|KiB  \//.test(l));
  if (resumen.length) console.log(resumen.join("\n"));
}

async function servir() {
  const bin = join(raiz, "node_modules", "vite", "bin", "vite.js");
  vite = spawn(process.execPath, [bin, "preview", "--port", String(PUERTO), "--strictPort", "--host", "127.0.0.1"], { cwd: web, stdio: ["ignore", "pipe", "pipe"] });
  let salida = "";
  vite.stdout.on("data", (d) => { salida += d; });
  vite.stderr.on("data", (d) => { salida += d; });
  const base = `http://127.0.0.1:${PUERTO}`;
  for (let i = 0; i < 150; i++) {
    if (vite.exitCode !== null) throw new Error(`vite preview no arrancó (¿puerto ${PUERTO} ocupado?):\n${salida}`);
    try { if ((await fetch(base + "/")).ok) return base; } catch { /* aún no */ }
    await dormir(100);
  }
  throw new Error("vite preview no respondió");
}

// --- la página: modo render y codificación WebP ---
const CSS_RENDER = `.aviso-demo,.barra,.panel,.ficha,.controles,.cargando,.lugar,.maplibregl-control-container,.maplibregl-popup{display:none!important}
.app{inset:0!important}body{overflow:hidden}`;

async function prepararPagina(c, base) {
  await c.cdp("Page.navigate", { url: `${base}/?render#3d` });
  await c.esperar("document.documentElement.classList.contains('vista-3d') && !!window.__mapa?.maqueta", 90000, 100);
  await c.evaluar(`(() => {
    const s = document.createElement('style'); s.textContent = ${JSON.stringify(CSS_RENDER)}; document.head.appendChild(s);
    const m = window.__mapa.mapa;
    for (const id of ['numeros', 'nombres-mz', 'nombres-calles']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', 'none');
    m.stop(); m.resize(); return 0; })()`);
}

async function esperarMapa(c) {
  await c.evaluar(`new Promise((ok) => { const m = window.__mapa.mapa; m.triggerRepaint();
    const t0 = Date.now(); const ver = () => (m.loaded() && m.areTilesLoaded() && !m.isMoving()) || Date.now() - t0 > 45000 ? ok(1) : setTimeout(ver, 150);
    setTimeout(ver, 400); })`);
  await dormir(700);
}

async function ponerCamara(c, camara, vista) {
  const [w, h] = vista;
  const expr = camara.tipo === "general"
    ? `(() => { const z = window.__mapa.maqueta, l = ${JSON.stringify(camara.libre)};
        const d = z.camaraGeneral({ left: Math.round(l.left * ${w}), right: Math.round(l.right * ${w}), top: Math.round(l.top * ${h}), bottom: Math.round(l.bottom * ${h}) }, ${JSON.stringify(camara.otra)});
        window.__mapa.mapa.jumpTo(d); return 0; })()`
    : `(() => { const a = window.__mapa, p = a.maqueta.plano, l = p.lugares.find((x) => x.id === ${JSON.stringify(camara.lugar)});
        if (!l) return 0;
        const rumbo = p.camaras.general.rumbo - 12 + ${camara.giro ?? 0}, k = ${camara.adelante ?? 0};
        // "adelante": corre el centro k metros en la dirección de la cámara (el lugar queda más abajo en la foto)
        const r = rumbo * Math.PI / 180, c = [l.c[0] + Math.sin(r) * k / (111320 * Math.cos(l.c[1] * Math.PI / 180)), l.c[1] + Math.cos(r) * k / 110574];
        a.mapa.jumpTo({ center: c, zoom: ${camara.zoom ?? "null"} ?? (${JSON.stringify(ZOOM_LUGAR)}[l.tipo] ?? 18), pitch: ${camara.pitch ?? 58}, bearing: rumbo, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
        return 0; })()`;
  await c.evaluar(expr);
}

async function capturar(c, vista, movil) {
  const [w, h, dsf] = vista;
  await c.medidas(w, h, dsf, movil);
  await c.evaluar("(() => { const m = window.__mapa.mapa; m.resize(); m.setPixelRatio(Math.min(window.devicePixelRatio, 3)); return 0; })()");
}

/** Captura la pantalla y la deja decodificada en la página (window.__foto) */
async function fotografiar(c) {
  const r = await c.cdp("Page.captureScreenshot", { format: "png" });
  await c.evaluar(`(async () => { const b = await (await fetch('data:image/png;base64,${r.data}')).blob(); window.__foto = await createImageBitmap(b); return 0; })()`);
}

/** WebP de `ancho` px desde window.__foto, con la mejor calidad que quepa en `tope` bytes */
async function webp(c, ancho, tope) {
  const r = await c.evaluar(`(async () => {
    const f = window.__foto, w = ${ancho}, h = Math.round(f.height * w / f.width);
    const lienzo = new OffscreenCanvas(w, h), g = lienzo.getContext('2d');
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(f, 0, 0, w, h);
    let blob = null, q = 0.9;
    for (; q >= 0.38; q -= 0.04) { blob = await lienzo.convertToBlob({ type: 'image/webp', quality: q }); if (blob.size <= ${tope}) break; }
    const bytes = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return { b64: btoa(s), w, h, q: Math.max(q, 0.38) }; })()`);
  const buf = Buffer.from(r.b64, "base64");
  if (buf.length > tope) console.warn(`  ⚠ ${ancho} px: ${buf.length} B, sobre el tope de ${tope} B aun con calidad mínima`);
  return { buf, ancho: r.w, alto: r.h, calidad: Math.round(r.q * 100) };
}

function guardar(ruta, img) {
  mkdirSync(join(ruta, ".."), { recursive: true });
  writeFileSync(ruta, img.buf);
  console.log(`  ${ruta.slice(raiz.length)}  ${img.ancho}×${img.alto}  ${(img.buf.length / 1024).toFixed(1)} KB  (calidad ${img.calidad})`);
}

async function principal() {
  if (construir) npmBuild();
  if (!existsSync(join(web, "dist", "index.html"))) throw new Error("Falta web/dist: corre sin --sin-construir");
  const base = await servir();
  const plano = await (await fetch(`${base}/datos/plano.json`)).json();
  chrome = await abrirChrome({ carpetaPerfiles: join(raiz, ".tmp"), ancho: 1440, alto: 900, escala: 2, movil: false });
  const errores = [];
  chrome.oir((m) => { if (m.method === "Runtime.exceptionThrown") errores.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); });
  await prepararPagina(chrome, base);

  // lo viejo se borra (las carpetas y nombres son de este script)
  rmSync(join(media, "galeria"), { recursive: true, force: true });
  rmSync(join(media, "lugares"), { recursive: true, force: true });
  for (const n of existsSync(media) ? readdirSync(media) : []) if (/^portada(-movil)?-\d+\.webp$/.test(n)) rmSync(join(media, n));

  console.log("Portada");
  for (const t of PORTADA) {
    await capturar(chrome, t.vista, t.movil);
    await ponerCamara(chrome, t.camara, t.vista);
    await esperarMapa(chrome);
    await fotografiar(chrome);
    for (const [ancho, tope] of Object.entries(t.anchos)) guardar(join(media, `${t.nombre}-${ancho}.webp`), await webp(chrome, Number(ancho), tope));
  }

  console.log("Galería");
  const proyecto = [];
  await capturar(chrome, [1440, 900, 2], false);
  for (const [i, t] of GALERIA.entries()) {
    await ponerCamara(chrome, t.camara, [1440, 900]);
    await esperarMapa(chrome);
    await fotografiar(chrome);
    const grande = await webp(chrome, 1600, 230_000), chica = await webp(chrome, 800, 75_000);
    guardar(join(media, "galeria", `${i + 1}.webp`), grande);
    guardar(join(media, "galeria", `${i + 1}-800.webp`), chica);
    proyecto.push({ url: `/media/galeria/${i + 1}.webp`, srcset: `/media/galeria/${i + 1}-800.webp 800w, /media/galeria/${i + 1}.webp 1600w`,
                    titulo: `${t.titulo} · ${AVISO}`, ancho: grande.ancho, alto: grande.alto });
  }

  console.log("Lugares");
  const lugares = {};
  await capturar(chrome, [800, 500, 2], false);
  for (const [i, l] of plano.lugares.entries()) {
    await ponerCamara(chrome, { tipo: "lugar", lugar: l.id, pitch: 60, giro: (i % 3 - 1) * 35, zoom: ZOOM_LUGAR[l.tipo] }, [800, 500]);
    await esperarMapa(chrome);
    await fotografiar(chrome);
    const img = await webp(chrome, 800, 70_000);
    guardar(join(media, "lugares", `${l.id}.webp`), img);
    lugares[l.id] = { url: `/media/lugares/${l.id}.webp`, titulo: `${l.nombre} · ${AVISO}`, ancho: img.ancho, alto: img.alto };
  }
  await cerrar();
  if (errores.length) throw new Error(`Errores en la página:\n${errores.join("\n")}`);

  // medios.json: la revisión sube con cada corrida (borde/lib/medios.ts suma la del build y la de lo subido)
  const rutaMedios = join(web, "public", "datos", "medios.json");
  let revision = 1;
  try { revision = (JSON.parse(readFileSync(rutaMedios, "utf8")).revision ?? 0) + 1; } catch { /* primera vez */ }
  writeFileSync(rutaMedios, JSON.stringify({ v: 1, revision, proyecto, lotes: {}, lugares }, null, 2) + "\n");
  console.log(`Escrito web/public/datos/medios.json (revisión ${revision})`);
  if (construir) npmBuild();
}

try {
  await principal();
  console.log("Listo.");
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await cerrar();
}
