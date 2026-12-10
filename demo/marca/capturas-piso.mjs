// Con web/dist servido, toma las cinco vistas a 2× en dos perfiles limpios.
// node demo/marca/capturas-piso.mjs 4311 [lote]
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crearValle } from "../generar/valle.ts";
import { abrirChrome } from "../servidor/chrome.mjs";

const salida = fileURLToPath(new URL("../../.tmp/piso/capturas/", import.meta.url));
const puerto = Number(process.argv[2] ?? 4311);
const lote = process.argv[3] ?? "S1-A-7";
const base = `http://127.0.0.1:${puerto}/?render`;
mkdirSync(salida, { recursive: true });
const medidas = [];
const excesos = [];

async function revisar(nombre, ancho, alto, movil) {
  const c = await abrirChrome({ carpetaPerfiles: salida, ancho, alto, escala: 2, movil });
  const foto = vista => c.captura(join(salida, `${nombre}-${vista}.png`));
  const recursos = `performance.getEntriesByType("resource")`;
  const quieto = () => c.esperar(`window.__mapa?.mapa.loaded() && __mapa.mapa.areTilesLoaded() &&
    !__mapa.mapa.isMoving() && window.__suelo?.pendientes() === 0`, 120000, 200);
  async function medir() {
    return c.evaluar(`(() => {
      const filas = ${recursos}.filter(e => /\\/suelo\\/|suelo-detalle\\.worker/.test(e.name));
      const ms = __suelo.pintadas.slice().sort((a,b)=>a-b);
      return { bytes: filas.reduce((n,e)=>n+e.transferSize,0) + __suelo.bytesHilos,
        bytesHilos: __suelo.bytesHilos, teselasPintadas: ms.length,
        medianaMs: ms.length ? Math.round(ms[Math.floor(ms.length/2)]) : null,
        p95Ms: ms.length ? Math.round(ms[Math.floor(ms.length*0.95)]) : null };
    })()`);
  }
  try {
    await c.cdp("Page.navigate", {url: base});
    await c.esperar("document.readyState === 'complete' && !!document.querySelector('picture img') && document.querySelector('picture img').naturalWidth > 0");
    await c.evaluar("document.fonts.ready.then(() => true)");
    await foto("portada");
    await c.evaluar("location.hash = '#mapa'");
    await quieto();
    const general = await medir();
    if (await c.evaluar(`${recursos}.some(e => /maqueta3d-|\\/relieve\\//.test(e.name))`))
      throw new Error("Se descargó la maqueta al entrar al mapa");
    await foto("mapa-general");
    await c.evaluar(`location.hash = ${JSON.stringify("#lote=" + lote)}`);
    await c.esperar("!document.querySelector('#ficha').hidden && __mapa.mapa.getZoom() >= 18", 45000);
    await quieto();
    const cerca = await medir();
    const extra = cerca.bytes - general.bytes;
    await foto("mapa-lote");
    if (movil && (general.bytes > 300_000 || extra > 60_000))
      excesos.push({ general: general.bytes, loteAdicional: extra });
    medidas.push({ pantalla: nombre, general, cerca, loteAdicional: extra });

    // Entrar desde la vista general, como un visitante. Guardar una cámara real del vuelo,
    // para poder fotografiar ese cuadro con las teselas cargadas también en GPU emulada.
    await c.evaluar("document.querySelector('#ficha .js-cerrar').click()");
    // A la escala de un lote, dejar constancia de la pintura del asfalto, las copas y los surcos.
    const cfg = await (await fetch(new URL("/suelo/suelo.json", base))).json();
    const { centro, kx, ky } = cfg.detalle;
    const casas = crearValle(cfg.detalle.valle).galpones;
    const { c: [x, y] } = casas.reduce((a, b) => Math.hypot(...a.c) < Math.hypot(...b.c) ? a : b);
    const cercaCamino = [centro[0] + x / kx, centro[1] + y / ky];
    await c.evaluar(`__mapa.mapa.jumpTo({center: ${JSON.stringify(cercaCamino)}, zoom: 18.9}), true`);
    await quieto();
    await foto("mapa-carretera");
    await c.evaluar("__mapa.encuadrar(false), true");
    await quieto();
    await c.evaluar(`(() => {
      const m = __mapa.mapa;
      let inicio;
      const mirar = () => {
        if (!document.documentElement.classList.contains("volando")) return;
        inicio ??= performance.now();
        if (performance.now() - inicio < 2350) return;
        window.__camaraVuelo = { center: m.getCenter().toArray(), zoom: m.getZoom(),
          pitch: m.getPitch(), bearing: m.getBearing(), padding: m.getPadding() };
        m.off("move", mirar);
      };
      m.on("move", mirar);
      document.querySelector('.vistas [data-vista="3d"]').click();
    })()`);
    await c.esperar("window.__camaraVuelo && !document.documentElement.classList.contains('volando')", 90000);
    await quieto();
    await foto("maqueta-general");
    await c.evaluar("__mapa.mapa.jumpTo(__camaraVuelo), true");
    await quieto();
    await foto("maqueta-vuelo");
  } finally { await c.cerrar(); }
}

await revisar("movil", 390, 844, true);
await revisar("escritorio", 1440, 900, false);
writeFileSync(join(salida, "medidas.json"), JSON.stringify(medidas, null, 2) + "\n");
console.table(medidas.map(m => ({ pantalla: m.pantalla, general: m.general.bytes, extra: m.loteAdicional, p95Ms: m.cerca.p95Ms })));
if (excesos.length) throw new Error(`Presupuesto móvil excedido: ${JSON.stringify(excesos)}`);
