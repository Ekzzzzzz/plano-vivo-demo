// La Maqueta 3D (se descarga solo al pedirla): terreno con el relieve de la pieza marca (cerros afuera, plataforma
// plana adentro), manzanas y lotes levantados con su color de estado, parques con árboles 3D, plaza con óvalo y pileta,
// pórtico de ingreso, etiquetas flotantes de lugares (mapa.ts) y un vuelo de cámara de "lejos" al proyecto encuadrado.
// Todo con capas de MapLibre (raster-dem + hillshade + fill-extrusion): sin modelos que descargar; los árboles y el
// pórtico se arman aquí a partir de puntos del plano.
import { t } from "./textos/catalogo";
import type { ExpressionSpecification, GeoJSONSource, JumpToOptions, Map as MapaGL } from "maplibre-gl";
import { azoteas, crearValle, follaje, recta, techos } from "../../demo/generar/valle";
import { relieve, suelo } from "virtual:recursos";
import { COLOR, ESTADO } from "./colores";
import { dentro, metros } from "./geo";
import type { Plano, Punto } from "./tipos";
import type { Vivo } from "./vivo";

type XY = [number, number];
type Margen = { top: number; right: number; bottom: number; left: number };
type Valor = unknown;
/** Leer y poner propiedades de pintura de capas que no son de esta pieza (sus tipos exactos no se conocen aquí) */
const pintura = (m: MapaGL) => {
  const s = m as unknown as { getPaintProperty(c: string, n: string): unknown; setPaintProperty(c: string, n: string, v: unknown): void };
  return { leer: (c: string, n: string) => s.getPaintProperty(c, n), poner: (c: string, n: string, v: unknown) => s.setPaintProperty(c, n, v) };
};
const ANTES_DE = "nombres-calles";
const CAPAS_2D = ["lotes", "lotes-trama", "lotes-borde", "lotes-halo", "lotes-elegido", "arboles"];
const CAPAS_3D = ["m3-sombra", "m3-base", "m3-lotes", "m3-lotes-trama", "m3-elegido"];

/** Cuánto se levantan los cerros: el relieve de la zona es suave y la maqueta luce más con algo de exageración */
const EXAGERACION = 2.2;
/** El terreno en 3D: casi blanco, como una maqueta de arquitecto */
const TERRENO_3D = "#f4f1ea";
/**
 * El fondo aéreo (capas "suelo*" de la pieza fondo) en 3D: se aclara y se desatura para que la maqueta siga
 * viéndose clara. Para apagarlo del todo en 3D, poner opacidad: 0.
 */
const SUELO_3D = { opacidad: 0.98, saturacion: -0.08, brilloMin: 0.045 };
/** Los nombres de manzana en 3D: solo al acercarse (en la vista general se amontonan) */
const ZOOM_MZ_3D = 17.6;
/** Inclinación de la vista general en 3D y cielo libre arriba (fracción del alto libre) para que se vean los cerros */
const PITCH_GENERAL = 62;
const PITCH_CELULAR = 50;
/** El vuelo de entrada: cuánto más lejos empieza (niveles de zoom), su inclinación, el giro y la duración */
const VUELO = { alejar: 1.5, pitch: 64, ms: 6500 };
const CIELO = 0.16;
/** Margen alrededor del proyecto en la vista general (fracción del lado menor del área libre) */
const MARGEN = 0.085;

/** Paso de metros locales a [lng, lat] y vuelta */
function conversor(centro: Punto) {
  const kx = 111320 * Math.cos((centro[1] * Math.PI) / 180), ky = 110574;
  return {
    aXY: metros(centro),
    aGeo: ([x, y]: XY): Punto => [centro[0] + x / kx, centro[1] + y / ky],
  };
}

/** Encoge un polígono convexo `d` metros hacia adentro (separa los lotes con una ranura clara); d < 0 lo agranda */
export function encoger(poly: XY[], d: number): XY[] {
  const n = poly.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const [x1, y1] = poly[i]!, [x2, y2] = poly[(i + 1) % n]!; area += x1 * y2 - x2 * y1; }
  const s = area > 0 ? 1 : -1; // antihorario: el interior queda a la izquierda
  const lineas = poly.map((a, i) => {
    const b = poly[(i + 1) % n]!;
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    const nx = (-dy / l) * s, ny = (dx / l) * s;
    return { p: [a[0] + nx * d, a[1] + ny * d] as XY, v: [dx, dy] as XY };
  });
  return lineas.map((l2, i) => {
    const l1 = lineas[(i + n - 1) % n]!;
    const cruz = l1.v[0] * l2.v[1] - l1.v[1] * l2.v[0];
    if (Math.abs(cruz) < 1e-9) return l2.p;
    const t = ((l2.p[0] - l1.p[0]) * l2.v[1] - (l2.p[1] - l1.p[1]) * l2.v[0]) / cruz;
    return [l1.p[0] + l1.v[0] * t, l1.p[1] + l1.v[1] * t] as XY;
  });
}

function circulo([cx, cy]: XY, r: number, lados = 9, giro = 0, r2?: number): XY[] {
  const total = r2 ? lados * 2 : lados;
  return Array.from({ length: total }, (_, k) => {
    const a = giro + (2 * Math.PI * k) / total;
    const rr = r2 && k % 2 ? r2 : r;
    return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)] as XY;
  });
}

function rectangulo([cx, cy]: XY, ancho: number, largo: number, ang: number): XY[] {
  const c = Math.cos(ang), s = Math.sin(ang);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
    const x = (a! * ancho) / 2, y = (b! * largo) / 2;
    return [cx + x * c - y * s, cy + x * s + y * c] as XY;
  });
}

const desplazar = ([x, y]: XY, u: XY, d: number): XY => [x + u[0] * d, y + u[1] * d];

/** Número estable 0–1 por índice (cada árbol sale siempre igual) */
const azar = (i: number) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const VERDES = ["#5f8f4a", "#6b9a50", "#557f43", "#78a65a", "#4f7a3f"];
/** Copa redondeada: radios y alturas relativas de cada piso (una esfera aplanada hecha de prismas) */
const COPA = [[0.62, 0.0, 0.16], [0.92, 0.16, 0.38], [1.0, 0.38, 0.62], [0.82, 0.62, 0.84], [0.48, 0.84, 1.0]] as const;
const aclarar = (hex: string, k: number) => {
  const n = Number.parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v + (255 - v) * k));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
};
/**
 * El centro de cámara que corre la escena (dx, dy) píxeles hacia arriba/izquierda: lo que se ve en (x+dx, y+dy)
 * pasa a (x, y). Solo con project() (matemática pura): unproject() con relieve lee el último cuadro dibujado y
 * no sirve para probar cámaras sin dibujar.
 */
function correr(m: MapaGL, centro: Punto, dx: number, dy: number): Punto {
  const e = 1e-4;
  const p0 = m.project(centro), pe = m.project([centro[0] + e, centro[1]]), pn = m.project([centro[0], centro[1] + e]);
  const a = (pe.x - p0.x) / e, b = (pn.x - p0.x) / e, c = (pe.y - p0.y) / e, d = (pn.y - p0.y) / e;
  const det = a * d - b * c;
  if (Math.abs(det) < 1e-9) return centro;
  // mover el centro (u, v) grados mueve la escena -J·(u, v) en pantalla; se busca J·(u, v) = (dx, dy)
  return [centro[0] + (d * dx - b * dy) / det, centro[1] + (-c * dx + a * dy) / det];
}
const suavizar = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

export class Maqueta3D {
  private conv;
  private activa = false;
  private elegido: string | null = null;
  private antes: { fondo?: Valor; suelo: Map<string, [Valor, Valor, Valor]>; mz?: [number, number] } = { suelo: new Map() };

  constructor(private mapa: MapaGL, private plano: Plano, private vivo: Vivo) {
    this.conv = conversor(plano.centro);
    if (relieve) {
      mapa.addSource("relieve", {
        // rutas del sitio → absolutas: el worker de MapLibre no resuelve rutas relativas
        type: "raster-dem", tiles: relieve.tiles.map((t) => new URL(t, location.origin).href.replace(/%7B/g, "{").replace(/%7D/g, "}")), encoding: relieve.encoding, tileSize: relieve.tileSize,
        minzoom: relieve.minzoom, maxzoom: relieve.maxzoom, ...(relieve.bounds ? { bounds: relieve.bounds as [number, number, number, number] } : {}),
        attribution: relieve.atribucion.startsWith("produced using Copernicus WorldDEM-30") ? t("creditosRelieve") : relieve.atribucion,
      });
      const antes = mapa.getLayer("limite") ? "limite" : undefined;
      mapa.addLayer({
        id: "m3-sombra", type: "hillshade", source: "relieve", layout: { visibility: "none" },
        paint: { "hillshade-shadow-color": "#8d877c", "hillshade-highlight-color": "#ffffff", "hillshade-accent-color": "#c9c1b2",
                 "hillshade-exaggeration": 0.38, "hillshade-illumination-direction": 300 },
      }, antes);
    }
    mapa.addSource("m3", { type: "geojson", data: this.objetos() });
    mapa.addSource("m3-lotes", { type: "geojson", promoteId: "id", data: this.lotes() });
    mapa.addSource("m3-elegido", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
    const alto: ExpressionSpecification = ["case", ["boolean", ["feature-state", "elegido"], false], 3.2, ["boolean", ["feature-state", "apagado"], false], 0.55, 1.05];
    mapa.addLayer({
      id: "m3-base", type: "fill-extrusion", source: "m3", layout: { visibility: "none" },
      paint: { "fill-extrusion-color": ["get", "color"], "fill-extrusion-base": ["get", "base"], "fill-extrusion-height": ["get", "alto"],
               "fill-extrusion-vertical-gradient": true, "fill-extrusion-opacity": 1 },
    }, ANTES_DE);
    mapa.addLayer({
      id: "m3-lotes", type: "fill-extrusion", source: "m3-lotes", filter: ["!", ["in", ["get", "estado"], ["literal", ["separado", "vendido"]]]],
      layout: { visibility: "none" },
      paint: {
        "fill-extrusion-color": ["case", ["boolean", ["feature-state", "elegido"], false], "#2f9e5b",
                                 ["match", ["get", "estado"], "disponible", ESTADO.disponible.color, COLOR.sinPublicar]],
        "fill-extrusion-base": 0.35, "fill-extrusion-height": alto, "fill-extrusion-vertical-gradient": false,
      },
    }, ANTES_DE);
    mapa.addLayer({
      id: "m3-lotes-trama", type: "fill-extrusion", source: "m3-lotes", filter: ["in", ["get", "estado"], ["literal", ["separado", "vendido"]]],
      layout: { visibility: "none" },
      paint: { "fill-extrusion-pattern": ["match", ["get", "estado"], "separado", "rayas", "puntos"],
               "fill-extrusion-base": 0.35, "fill-extrusion-height": alto, "fill-extrusion-vertical-gradient": false },
    }, ANTES_DE);
    // el lote elegido: un marco claro que lo rodea y sobresale (se distingue en cualquier estado)
    mapa.addLayer({
      id: "m3-elegido", type: "fill-extrusion", source: "m3-elegido", layout: { visibility: "none" },
      paint: { "fill-extrusion-color": COLOR.elegidoHalo, "fill-extrusion-base": 0, "fill-extrusion-height": 3.55, "fill-extrusion-vertical-gradient": true },
    }, ANTES_DE);
  }

  private objetos(): GeoJSON.FeatureCollection {
    const { aXY, aGeo } = this.conv;
    const p = this.plano;
    const F: GeoJSON.Feature[] = [];
    const add = (anillo: XY[], base: number, alto: number, color: string) => {
      const g = anillo.map(aGeo);
      F.push({ type: "Feature", properties: { base, alto, color }, geometry: { type: "Polygon", coordinates: [[...g, g[0]!]] } });
    };
    const xy = (q: Punto[]) => q.map((x) => aXY(x));
    if (suelo?.tipo === "pintado" && suelo.detalle.valle) {
      const valle = crearValle(suelo.detalle.valle);
      for (const { c, ancho, largo, angulo, alto, tono } of valle.galpones) {
        add(recta(c, largo, ancho, angulo), 0, alto, "#c4ab88");
        // Dos faldones con alero y cumbrera, visibles en la pasada baja sobre la chacra.
        for (const lado of [-1, 1]) {
          const centro: XY = [c[0] - lado * Math.sin(angulo) * ancho / 4, c[1] + lado * Math.cos(angulo) * ancho / 4];
          add(recta(centro, largo + 1, ancho / 2 + 0.6, angulo), alto, alto + 0.38, aclarar(techos[tono]!, lado > 0 ? 0.15 : 0));
        }
        add(recta(c, largo + 1, 0.6, angulo), alto + 0.38, alto + 0.62, "#c4b8a4");
      }
      // Las casas de los barrios vecinos, con su altura (1 a 3 pisos). Las lejanas quedan pintadas en el
      // fondo: en la vista general apenas se distinguen y así la escena sigue fluida en un celular.
      for (const k of valle.casas) {
        if (Math.hypot(...k.c) > 950) continue;
        add(recta(k.c, k.largo, k.ancho, k.angulo), 0, k.alto, azoteas[k.tono]!);
      }
      for (const c of valle.postes) {
        add(circulo(c, 0.28, 6), 0, 7, "#9a886e");
        add(recta(c, 2.4, 0.36, 0.53), 6.5, 6.85, "#897960");
      }
      valle.arboles.forEach(({ c, radio, alto, tono }, i) => {
        if (radio < 1.5 || Math.hypot(...c) > 1100) return;
        const z = azar(i), color = follaje[tono]!;
        add(circulo(c, 0.28, 5), 0, alto * 0.57, "#79644a");
        add(circulo(c, radio, 6, z * 6, radio * 0.79), alto * 0.41, alto * 0.78, color);
        const cima: XY = [c[0] - radio * 0.17, c[1] + radio * 0.18];
        add(circulo(cima, radio * 0.75, 7, z * 6), alto * 0.76, alto, aclarar(color, 0.07));
      });
    }
    // veredas y manzanas: un zócalo claro, como en una maqueta
    for (const v of p.veredas) add(xy(v), 0, 0.18, COLOR.vereda);
    for (const z of p.manzanas) add(xy(z.poly), 0.18, 0.35, "#f3efe6");
    for (const q of p.parques) add(xy(q.poly), 0, 0.22, COLOR.pasto);
    if (p.plaza) {
      add(xy(p.plaza.poly), 0, 0.12, "#efe8da");
      if (p.plaza.ovalo) {
        const ov = xy(p.plaza.ovalo);
        add(ov, 0, 0.3, COLOR.pasto);
        add(encoger(ov.slice().reverse(), -1.4).reverse(), 0, 0.26, "#d9cdb6");
        const c: XY = [ov.reduce((s, q) => s + q[0], 0) / ov.length, ov.reduce((s, q) => s + q[1], 0) / ov.length];
        add(circulo(c, 7.5, 24), 0.3, 0.9, "#e9e1d3");
        add(circulo(c, 6.3, 24), 0.3, 0.75, COLOR.agua);
        add(circulo(c, 1.2, 12), 0.75, 2.6, "#e9e1d3");
        // flores alrededor del óvalo
        const anillo = encoger(ov, 2.5);
        anillo.forEach((q, i) => { if (i % 2 === 0) add(circulo(q, 1.1, 7, i), 0.3, 0.75, i % 4 ? COLOR.flores : "#f2d27a"); });
      }
    }
    // pórtico: dos torres de piedra clara, un dintel con el color de la marca, muros laterales y una caseta
    if (p.portico) {
      const c = aXY(p.portico.c);
      const ang = -((p.portico.rumbo) * Math.PI) / 180; // eje de la avenida → el dintel va perpendicular
      const ux: XY = [Math.cos(ang), Math.sin(ang)];   // a lo ancho de la avenida
      const uy: XY = [-ux[1], ux[0]];                   // a lo largo de la avenida
      const w = p.portico.ancho_m / 2 + 2.2;
      const marca = getComputedStyle(document.documentElement).getPropertyValue("--marca-primario").trim() || "#b86a3c";
      for (const k of [-1, 1]) {
        const torre = desplazar(c, ux, w * k);
        add(rectangulo(torre, 4.2, 4.2, ang), 0, 1.0, "#d9cfbd");                 // zócalo
        add(rectangulo(torre, 3.4, 3.4, ang), 1.0, 12.5, "#f1ebe0");              // torre
        add(rectangulo(torre, 4.0, 4.0, ang), 12.5, 13.3, "#e2d8c6");             // remate
        const muro = desplazar(c, ux, (w + 9.5) * k);
        add(rectangulo(muro, 15, 1.1, ang), 0, 3.2, "#e6ddcc");                   // muro lateral
        add(rectangulo(desplazar(muro, ux, 7 * k), 1.6, 1.6, ang), 0, 4.2, "#d9cfbd");
      }
      add(rectangulo(c, 2 * w + 3.4, 2.6, ang), 9.6, 11.8, marca);                // dintel
      add(rectangulo(c, 2 * w + 4.6, 3.4, ang), 11.8, 12.3, "#f6f1e8");
      add(rectangulo(desplazar(c, uy, -1.4), 2 * w - 2, 0.25, ang), 10.1, 11.3, "#f6f1e8"); // franja clara del dintel
      add(rectangulo(c, 1.2, p.portico.ancho_m * 0.22, ang + Math.PI / 2), 0, 0.9, "#ded5c4"); // separador central
      const caseta = desplazar(desplazar(c, ux, 3.2), uy, 7);
      add(rectangulo(caseta, 3.2, 4.2, ang), 0, 3.1, "#f7f4ee");
      add(rectangulo(caseta, 4.2, 5.2, ang), 3.1, 3.5, marca);
    }
    // club y mirador, si caen fuera de los lotes
    const libre = (q: Punto) => !p.lotes.some((l) => dentro(q, l.poly));
    for (const l of p.lugares) {
      const c = aXY(l.c);
      const ang = -(p.rumbo * Math.PI) / 180;
      if (l.tipo === "club" && libre(l.c)) {
        add(rectangulo([c[0], c[1] - 12], 30, 14, ang), 0.2, 4.6, "#f7f4ee");
        add(rectangulo([c[0], c[1] - 12], 33, 17, ang), 4.6, 5.1, "#d8d0c2");
        add(rectangulo([c[0], c[1] + 6], 22, 11, ang), 0, 0.3, "#efe9dd");
        add(rectangulo([c[0], c[1] + 6], 18, 8, ang), 0, 0.35, "#7cc3dc");
      }
      if (l.tipo === "mirador" && libre(l.c)) {
        add(rectangulo(c, 3.2, 3.2, ang), 0, 7.5, "#e6dece");
        add(rectangulo(c, 6, 6, ang), 7.5, 8, marcaOscura());
      }
    }
    // árboles: tronco y copa redondeada (pisos de prismas) o palmera con hojas en estrella
    p.arboles.forEach(([lng, lat, h, tipo], i) => {
      const c = aXY([lng, lat]);
      const z = azar(i);
      const verde = VERDES[i % VERDES.length]!;
      if (tipo === "palmera") {
        const a = Math.max(5, h);
        const verde2 = VERDES[(i + 2) % VERDES.length]!;
        add(circulo(c, 0.24, 6), 0, a - 0.5, "#9a7b58");
        add(circulo(c, 2.9 + z * 0.5, 8, z * 6, 0.55), a - 0.85, a - 0.35, verde);
        add(circulo(c, 2.1 + z * 0.3, 8, z * 6 + 0.39, 0.45), a - 0.35, a + 0.15, verde2);
        add(circulo(c, 0.7, 6), a - 0.5, a + 0.35, "#6d8f46");
        return;
      }
      // molle: copa alta y redonda; huarango: copa ancha y baja
      const ancho = tipo === "huarango";
      const a = Math.max(ancho ? 4 : 3.5, h);
      const r = a * (ancho ? 0.5 : 0.34) * (0.9 + z * 0.2);
      const fuste = a * (ancho ? 0.42 : 0.34);
      const copa = a - fuste * 0.85;
      add(circulo(c, ancho ? 0.32 : 0.26, 6), 0, fuste + 0.2, "#7a5b3e");
      COPA.forEach(([kr, k0, k1], piso) => {
        const base = a - copa + copa * k0, tope = a - copa + copa * k1 * (ancho ? 0.85 : 1);
        add(circulo(c, r * kr, 12, z + piso * 0.26), base, Math.max(base + 0.1, tope), aclarar(verde, piso * 0.045));
      });
    });
    return { type: "FeatureCollection", features: F };
  }

  private lotes(): GeoJSON.FeatureCollection {
    const { aXY, aGeo } = this.conv;
    return {
      type: "FeatureCollection",
      features: this.plano.lotes.map((l) => {
        const g = encoger(l.poly.map((q) => aXY(q)), 0.32).map(aGeo);
        return {
          type: "Feature",
          properties: { id: l.id, estado: this.vivo.lote(l.id)?.estado ?? (this.vivo.mapa ? "sin" : "disponible") },
          geometry: { type: "Polygon", coordinates: [[...g, g[0]!]] },
        };
      }),
    };
  }

  /** El marco del lote elegido: un anillo entre el borde del lote agrandado y el lote */
  private marco(id: string | null): GeoJSON.FeatureCollection {
    const l = id ? this.plano.lotes.find((x) => x.id === id) : null;
    if (!l) return { type: "FeatureCollection", features: [] };
    const { aXY, aGeo } = this.conv;
    const anillo = l.poly.map((q) => aXY(q));
    const afuera = encoger(anillo, -0.55).map(aGeo), adentro = encoger(anillo, 0.3).map(aGeo).reverse();
    return { type: "FeatureCollection", features: [{ type: "Feature", properties: {},
      geometry: { type: "Polygon", coordinates: [[...afuera, afuera[0]!], [...adentro, adentro[0]!]] } }] };
  }

  actualizarEstados(): void {
    (this.mapa.getSource("m3-lotes") as GeoJSONSource).setData(this.lotes());
    if (this.elegido) this.mapa.setFeatureState({ source: "m3-lotes", id: this.elegido }, { elegido: true });
  }

  marcar(id: string | null): void {
    if (this.elegido) this.mapa.setFeatureState({ source: "m3-lotes", id: this.elegido }, { elegido: false });
    this.elegido = id;
    if (id) this.mapa.setFeatureState({ source: "m3-lotes", id }, { elegido: true });
    (this.mapa.getSource("m3-elegido") as GeoJSONSource | undefined)?.setData(this.marco(id));
  }

  activar(elegido: string | null): void {
    this.activa = true;
    const m = this.mapa;
    for (const c of CAPAS_2D) if (m.getLayer(c)) m.setLayoutProperty(c, "visibility", "none");
    for (const c of CAPAS_3D) if (m.getLayer(c)) m.setLayoutProperty(c, "visibility", "visible");
    if (relieve) m.setTerrain({ source: "relieve", exaggeration: EXAGERACION });
    m.setSky({
      // niebla clara en lo lejano: esconde el borde del relieve (más allá de ~12 km no hay datos)
      "sky-color": "#a9cbe4", "horizon-color": "#f2eee8", "fog-color": "#f2eee8", "sky-horizon-blend": 0.7,
      "horizon-fog-blend": 0.85, "fog-ground-blend": 0.45, "atmosphere-blend": 0,
    });
    m.setLight({ anchor: "viewport", color: "#ffffff", intensity: 0.36, position: [1.3, 200, 38] });
    // terreno claro y fondo aéreo aclarado
    const p = pintura(m);
    if (m.getLayer("fondo")) { this.antes.fondo = p.leer("fondo", "background-color"); p.poner("fondo", "background-color", TERRENO_3D); }
    for (const capa of m.getStyle().layers) {
      if (capa.type !== "raster" || !capa.id.startsWith("suelo")) continue;
      this.antes.suelo.set(capa.id, [p.leer(capa.id, "raster-opacity"), p.leer(capa.id, "raster-saturation"), p.leer(capa.id, "raster-brightness-min")]);
      p.poner(capa.id, "raster-opacity", SUELO_3D.opacidad);
      p.poner(capa.id, "raster-saturation", SUELO_3D.saturacion);
      p.poner(capa.id, "raster-brightness-min", SUELO_3D.brilloMin);
    }
    const mz = m.getLayer("nombres-mz");
    if (mz) { this.antes.mz = [mz.minzoom ?? 0, mz.maxzoom ?? 24]; m.setLayerZoomRange("nombres-mz", ZOOM_MZ_3D, this.antes.mz[1]); }
    this.marcar(elegido);
    // los créditos del relieve son largos: quedan en el botón (i) de MapLibre, plegados como tras el primer gesto
    m.once("idle", () => m.getContainer().querySelector(".maplibregl-compact-show")?.classList.remove("maplibregl-compact-show"));
  }

  desactivar(): void {
    this.activa = false;
    const m = this.mapa;
    for (const c of CAPAS_3D) if (m.getLayer(c)) m.setLayoutProperty(c, "visibility", "none");
    for (const c of CAPAS_2D) if (m.getLayer(c)) m.setLayoutProperty(c, "visibility", "visible");
    if (relieve) m.setTerrain(null);
    const p = pintura(m);
    if (this.antes.fondo !== undefined && m.getLayer("fondo")) p.poner("fondo", "background-color", this.antes.fondo);
    for (const [id, [o, s, b]] of this.antes.suelo) {
      if (!m.getLayer(id)) continue;
      p.poner(id, "raster-opacity", o); p.poner(id, "raster-saturation", s); p.poner(id, "raster-brightness-min", b);
    }
    this.antes.suelo.clear();
    if (this.antes.mz) m.setLayerZoomRange("nombres-mz", ...this.antes.mz);
  }

  get encendida(): boolean { return this.activa; }

  /**
   * La vista general en 3D: el proyecto entero encuadrado en lo que dejan libre los paneles, con la inclinación de
   * la cámara "general" del plano. En pantallas verticales el eje largo va hacia el fondo (así el proyecto llena el
   * celular). Se calcula probando cámaras sin dibujar (jumpTo y vuelta atrás en el mismo instante).
   */
  camaraGeneral(padding: Margen, otra: { pitch?: number; giro?: number; cielo?: number } = {}): JumpToOptions & { center: Punto; zoom: number; bearing: number } {
    const m = this.mapa;
    const g = this.plano.camaras.general;
    const cont = m.getContainer();
    const W = cont.clientWidth, H = cont.clientHeight;
    const alto0 = H - padding.bottom - padding.top, ancho0 = W - padding.left - padding.right;
    const vertical = alto0 > ancho0 * 1.1;
    // en el celular: eje largo hacia el fondo, sin sesgo (lo angosto del proyecto llena el ancho) y menos inclinación
    // (`otra` cambia la inclinación, el giro o el cielo: la usan los renders de demo/marca/renders.mjs)
    const bearing = (vertical ? g.rumbo - 90 : g.rumbo - 12) + (otra.giro ?? 0);
    const pitch = otra.pitch ?? (vertical ? PITCH_CELULAR : Math.max(g.pitch, PITCH_GENERAL));
    const cielo = otra.cielo ?? (vertical ? CIELO / 3 : CIELO);
    const libre = { x0: padding.left, x1: W - padding.right, y0: padding.top + Math.round(alto0 * cielo), y1: H - padding.bottom };
    const lw = Math.max(80, libre.x1 - libre.x0), lh = Math.max(80, libre.y1 - libre.y0);
    const margen = MARGEN * Math.min(lw, lh);
    const puntos: Punto[] = [...this.plano.limite, ...(this.plano.portico ? [this.plano.portico.c] : [])];
    const antes: JumpToOptions = { center: m.getCenter(), zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing(), padding: m.getPadding() };
    const cajaPx = () => {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const q of puntos) { const s = m.project(q); x0 = Math.min(x0, s.x); x1 = Math.max(x1, s.x); y0 = Math.min(y0, s.y); y1 = Math.max(y1, s.y); }
      return { x0, x1, y0, y1 };
    };
    let centro: Punto = g.centro;
    let zoom = g.zoom;
    try {
      for (let ronda = 0; ronda < 3; ronda++) {
        let lo = 12, hi = 19.5;
        for (let i = 0; i < 16; i++) {
          const z = (lo + hi) / 2;
          m.jumpTo({ center: centro, zoom: z, pitch, bearing, padding });
          const c = cajaPx();
          const cabe = c.x1 - c.x0 <= lw - 2 * margen && c.y1 - c.y0 <= lh - 2 * margen;
          if (cabe) lo = z; else hi = z;
        }
        zoom = lo;
        m.jumpTo({ center: centro, zoom, pitch, bearing, padding });
        const c = cajaPx();
        const dx = (c.x0 + c.x1) / 2 - (libre.x0 + libre.x1) / 2, dy = (c.y0 + c.y1) / 2 - (libre.y0 + libre.y1) / 2;
        centro = correr(m, centro, dx, dy);
      }
    } finally {
      m.jumpTo(antes);
    }
    return { center: centro, zoom, pitch, bearing, padding };
  }

  /**
   * La cámara (sin padding) que deja `punto` en el píxel `objetivo`. La usa mapa.ts para el lote elegido en el
   * celular: con el relieve, un padding muy grande deja sin dibujar el centro de la vista.
   */
  centrar(punto: Punto, objetivo: [number, number], camara: { zoom: number; pitch: number; bearing: number }): JumpToOptions {
    const m = this.mapa;
    const cero = { top: 0, bottom: 0, left: 0, right: 0 };
    const antes: JumpToOptions = { center: m.getCenter(), zoom: m.getZoom(), pitch: m.getPitch(), bearing: m.getBearing(), padding: m.getPadding() };
    let centro = punto;
    try {
      for (let i = 0; i < 4; i++) {
        m.jumpTo({ center: centro, ...camara, padding: cero });
        const p = m.project(punto);
        if (Math.hypot(p.x - objetivo[0], p.y - objetivo[1]) < 1) break;
        centro = correr(m, centro, p.x - objetivo[0], p.y - objetivo[1]);
      }
    } finally {
      m.jumpTo(antes);
    }
    return { center: centro, ...camara, padding: cero };
  }

  /** La partida del vuelo: alto, casi al horizonte (se ven los cerros) y girada respecto de la llegada */
  camaraLejos(destino: ReturnType<Maqueta3D["camaraGeneral"]>): JumpToOptions {
    const origen = suelo?.tipo === "pintado" && suelo.detalle.valle;
    if (!origen) return { center: this.plano.camaras.lejos.centro, zoom: this.plano.camaras.lejos.zoom,
      pitch: this.plano.camaras.lejos.pitch, bearing: this.plano.camaras.lejos.rumbo, padding: destino.padding };
    const [x, y] = origen.portico;
    return { center: this.conv.aGeo([x - 245, y - 115]), zoom: destino.zoom - VUELO.alejar,
             pitch: VUELO.pitch, bearing: origen.rumbo + 40, padding: destino.padding };
  }

  /** El vuelo de entrada: de la cámara "lejos" del plano (cerros al fondo) al proyecto encuadrado */
  vuelo(padding: Margen): Promise<void> {
    const destino = this.camaraGeneral(padding);
    const quieto = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (quieto) { this.mapa.jumpTo(destino); return Promise.resolve(); }
    this.mapa.jumpTo(this.camaraLejos(destino));
    document.documentElement.classList.add("volando");
    return new Promise((ok) => {
      const fin = () => { clearTimeout(reloj); document.documentElement.classList.remove("volando"); ok(); };
      const reloj = setTimeout(() => { this.mapa.off("moveend", fin); fin(); }, 11000);
      requestAnimationFrame(() => {
        this.mapa.easeTo({ ...destino, duration: VUELO.ms, easing: suavizar, essential: true });
        this.mapa.once("moveend", fin);
      });
    });
  }
}

function marcaOscura(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--marca-primario-oscuro").trim() || "#7c4325";
}
