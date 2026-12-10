// El fondo de la vista Mapa: una "foto aérea" del desierto hecha por nosotros (demo/marca/suelo.py).
// Hasta el zoom 16 son teselas WebP guardadas en /suelo/ (las que se ven en la vista general); desde el 17 las pinta
// suelo-detalle.worker.ts en el navegador a partir de la base de tierra, así que acercarse a un lote solo pide bases pequeñas
// y el fondo sigue nítido a cualquier zoom. Todo pasa por el protocolo "suelo://" de MapLibre (una sola fuente
// raster, sin costuras entre capas, que la Maqueta 3D también drapea sobre el relieve).
import { t } from "./textos/catalogo";
import * as maplibregl from "maplibre-gl";
import type { RasterSourceSpecification } from "maplibre-gl";
import { suelo } from "virtual:recursos";

/** Lo que el worker necesita de suelo.json */
export interface ConfigSuelo {
  url: string;
  pixeles: number;
  minzoom: number;
  zoomArchivos: number;
  rangos: Record<string, [number, number, number, number]>;
  detalle: {
    base?: string;
    valle?: import("../../demo/generar/valle").OrigenValle;
    centro: [number, number];
    kx: number;
    ky: number;
    grava: { octavas: [number, number, number, number][]; umbral: number; ganancia: number };
    plataforma: { rumbo: number; medio_u: number; medio_v: number; esquina: number; borde: number; ondula: [number, number, number] };
  };
}

type Respuesta = { id: number; bmp?: ImageBitmap; error?: string; cancelado?: boolean; ms?: number; bytes?: number; partes?: number[] };

let hilos: Worker[] | null = null;
let turno = 0;
let siguiente = 0;
const esperando = new Map<number, { ok: (b: ImageBitmap) => void; mal: (e: Error) => void; hilo: Worker }>();
/** Gancho de medición (lo leen los scripts de capturas): teselas pintadas aquí (ms de cada una), pedidos en curso y
 *  bytes que bajaron los hilos (las bases de tierra que amplían, si no estaban en caché). */
const medida = { pintadas: [] as number[], partes: [] as number[][], bytesHilos: 0, pendientes: () => esperando.size };
Object.assign(globalThis, { __suelo: medida });

function trabajadores(config: ConfigSuelo): Worker[] {
  if (hilos) return hilos;
  const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 2) - 1));
  hilos = Array.from({ length: n }, () => {
    const w = new Worker(new URL("./suelo-detalle.worker.ts", import.meta.url), { type: "module" });
    w.postMessage({ tipo: "config", config });
    w.onmessage = (e: MessageEvent<Respuesta>) => {
      const r = e.data, p = esperando.get(r.id);
      if (!p) { r.bmp?.close(); return; }
      esperando.delete(r.id);
      medida.bytesHilos += r.bytes ?? 0;
      if (r.partes) medida.partes.push(r.partes);
      if (r.bmp) { if (r.ms !== undefined) medida.pintadas.push(r.ms); p.ok(r.bmp); }
      else p.mal(new Error(r.cancelado ? "cancelada" : r.error ?? "falló"));
    };
    return w;
  });
  return hilos;
}

let registrado = false;

/** La fuente raster del fondo (y registra el protocolo), o null si el sitio no trae fondo de teselas */
export function fuenteSuelo(): RasterSourceSpecification | null {
  if (suelo?.tipo !== "pintado") return null;
  const s = suelo;
  const config: ConfigSuelo = { url: s.url, pixeles: s.pixeles, minzoom: s.minzoom, zoomArchivos: s.zoomArchivos, rangos: s.rangos, detalle: s.detalle };
  const enRango = (z: number, x: number, y: number) => {
    const r = s.rangos[String(z)];
    return !!r && x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
  };
  if (!registrado) {
    registrado = true;
    maplibregl.addProtocol("suelo", async (params, abortController) => {
      const m = /^suelo:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
      if (!m) throw new Error(`fondo: ${params.url}`);
      const z = Number(m[1]), x = Number(m[2]), y = Number(m[3]);
      if (z <= s.zoomArchivos && enRango(z, x, y)) {
        // guardada: MapLibre la decodifica como cualquier imagen
        const r = await fetch(s.url.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)), { signal: abortController.signal });
        if (!r.ok) throw new Error(`fondo ${z}/${x}/${y}: ${r.status}`);
        return { data: await r.arrayBuffer(), cacheControl: r.headers.get("cache-control"), expires: r.headers.get("expires") };
      }
      const hs = trabajadores(config);
      const hilo = hs[turno++ % hs.length]!;
      const id = ++siguiente;
      const bmp = await new Promise<ImageBitmap>((ok, mal) => {
        esperando.set(id, { ok, mal, hilo });
        hilo.postMessage({ tipo: "tesela", id, z, x, y });
        abortController.signal.addEventListener("abort", () => hilo.postMessage({ tipo: "cancelar", id }), { once: true });
      });
      return { data: bmp };
    });
  }
  return {
    type: "raster",
    tiles: ["suelo://{z}/{x}/{y}"],
    tileSize: s.tileSize,
    minzoom: s.minzoom,
    maxzoom: s.maxzoom,
    bounds: s.bounds as [number, number, number, number],
    attribution: s.atribucion.startsWith("Fondo propio sobre relieve Copernicus WorldDEM-30") ? t("creditosSuelo") : s.atribucion,
  };
}

/** Color liso debajo del fondo (lo que se ve fuera de la zona pintada) */
export const COLOR_FONDO = suelo?.tipo === "pintado" ? suelo.fondo : null;

/**
 * Para la Maqueta 3D (u otra vista) que quiera el fondo más claro, tipo maqueta de arquitecto, o apagarlo:
 * `aclararSuelo(mapa, 0.5)` lo lleva a la mitad del camino hacia el blanco; `aclararSuelo(mapa, 0)` lo deja como foto;
 * `aclararSuelo(mapa, null)` lo oculta. Solo cambia la pintura de la capa "suelo".
 */
export function aclararSuelo(mapa: maplibregl.Map, cuanto: number | null): void {
  if (!mapa.getLayer("suelo")) return;
  mapa.setLayoutProperty("suelo", "visibility", cuanto === null ? "none" : "visible");
  if (cuanto === null) return;
  const c = Math.min(Math.max(cuanto, 0), 1);
  mapa.setPaintProperty("suelo", "raster-brightness-min", 0.62 * c);
  mapa.setPaintProperty("suelo", "raster-saturation", -0.55 * c);
  mapa.setPaintProperty("suelo", "raster-contrast", -0.25 * c);
}
