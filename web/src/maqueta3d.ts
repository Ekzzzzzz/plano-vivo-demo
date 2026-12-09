// La Maqueta 3D (se descarga solo al pedirla): terreno con el relieve de la pieza marca (cerros afuera, plataforma
// plana adentro), manzanas y lotes levantados con su color de estado, parques con árboles 3D, plaza con óvalo y pileta,
// pórtico de ingreso, etiquetas flotantes de lugares (mapa.ts) y un vuelo de cámara de "lejos" a "general".
// Todo con capas de MapLibre (raster-dem + hillshade + fill-extrusion): sin modelos que descargar; los árboles y el
// pórtico se arman aquí a partir de puntos del plano.
import type { ExpressionSpecification, GeoJSONSource, Map as MapaGL, PaddingOptions } from "maplibre-gl";
import { relieve } from "virtual:recursos";
import { COLOR, ESTADO } from "./colores";
import { dentro, metros } from "./geo";
import type { Plano, Punto } from "./tipos";
import type { Vivo } from "./vivo";

type XY = [number, number];
const ANTES_DE = "nombres-calles";
const CAPAS_2D = ["lotes", "lotes-trama", "lotes-borde", "lotes-halo", "lotes-elegido", "arboles"];
const CAPAS_3D = ["m3-sombra", "m3-base", "m3-lotes", "m3-lotes-trama"];

/** Paso de metros locales a [lng, lat] y vuelta */
function conversor(centro: Punto) {
  const kx = 111320 * Math.cos((centro[1] * Math.PI) / 180), ky = 110574;
  return {
    aXY: metros(centro),
    aGeo: ([x, y]: XY): Punto => [centro[0] + x / kx, centro[1] + y / ky],
  };
}

/** Encoge un polígono convexo `d` metros hacia adentro (separa los lotes con una ranura clara) */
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

/** Número estable 0–1 por índice (cada árbol sale siempre igual) */
const azar = (i: number) => { const x = Math.sin(i * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const VERDES = ["#5f8f4a", "#6b9a50", "#557f43", "#78a65a", "#4f7a3f"];

export class Maqueta3D {
  private conv;
  private activa = false;
  private elegido: string | null = null;

  constructor(private mapa: MapaGL, private plano: Plano, private vivo: Vivo) {
    this.conv = conversor(plano.centro);
    if (relieve) {
      mapa.addSource("relieve", {
        type: "raster-dem", tiles: relieve.tiles, encoding: relieve.encoding, tileSize: relieve.tileSize,
        minzoom: relieve.minzoom, maxzoom: relieve.maxzoom, ...(relieve.bounds ? { bounds: relieve.bounds as [number, number, number, number] } : {}),
        attribution: relieve.atribucion,
      });
      const antes = mapa.getLayer("limite") ? "limite" : undefined;
      mapa.addLayer({
        id: "m3-sombra", type: "hillshade", source: "relieve", layout: { visibility: "none" },
        paint: { "hillshade-shadow-color": "#9c9384", "hillshade-highlight-color": "#ffffff", "hillshade-accent-color": "#cfc6b5",
                 "hillshade-exaggeration": 0.55, "hillshade-illumination-direction": 300 },
      }, antes);
    }
    mapa.addSource("m3", { type: "geojson", data: this.objetos() });
    mapa.addSource("m3-lotes", { type: "geojson", promoteId: "id", data: this.lotes() });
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
    // pórtico: dos columnas y una viga con el color de la marca
    if (p.portico) {
      const c = aXY(p.portico.c);
      const ang = -((p.portico.rumbo) * Math.PI) / 180; // eje de la avenida → la viga va perpendicular
      const ux: XY = [Math.cos(ang), Math.sin(ang)];
      const w = p.portico.ancho_m / 2 + 1.6;
      const marca = getComputedStyle(document.documentElement).getPropertyValue("--marca-primario").trim() || "#b86a3c";
      for (const k of [-1, 1]) {
        const pc: XY = [c[0] + ux[0] * w * k, c[1] + ux[1] * w * k];
        add(rectangulo(pc, 2.6, 2.6, ang), 0, 8.6, "#ede6d8");
        add(rectangulo([c[0] + ux[0] * (w + 4.2) * k, c[1] + ux[1] * (w + 4.2) * k], 5.5, 1.2, ang), 0, 2.4, "#ded5c4");
      }
      add(rectangulo(c, 2 * w + 3.6, 1.8, ang), 6.8, 8.4, marca);
      add(rectangulo(c, 2 * w + 4.4, 2.4, ang), 8.4, 8.8, "#ede6d8");
      add(rectangulo(c, 0.9, p.portico.ancho_m * 0.15, ang + Math.PI / 2), 0, 1.0, "#ded5c4");
    }
    // club y mirador, si caen fuera de los lotes
    const libre = (q: Punto) => !p.lotes.some((l) => dentro(q, l.poly));
    for (const l of p.lugares) {
      const c = aXY(l.c);
      const ang = -(p.rumbo * Math.PI) / 180;
      if (l.tipo === "club" && libre(l.c)) {
        add(rectangulo([c[0], c[1] - 12], 30, 14, ang), 0.2, 4.6, "#f7f4ee");
        add(rectangulo([c[0], c[1] - 12], 33, 17, ang), 4.6, 5.1, "#d8d0c2");
        add(rectangulo([c[0], c[1] + 6], 18, 8, ang), 0, 0.35, "#7cc3dc");
      }
      if (l.tipo === "mirador" && libre(l.c)) {
        add(rectangulo(c, 3.2, 3.2, ang), 0, 7.5, "#e6dece");
        add(rectangulo(c, 6, 6, ang), 7.5, 8, marcaOscura());
      }
    }
    // árboles: tronco y copa en prismas apilados (redonda, ancha o palmera)
    p.arboles.forEach(([lng, lat, h, tipo], i) => {
      const c = aXY([lng, lat]);
      const z = azar(i);
      const verde = VERDES[i % VERDES.length]!, verde2 = VERDES[(i + 2) % VERDES.length]!;
      if (tipo === "palmera") {
        const a = Math.max(5, h);
        add(circulo(c, 0.24, 6), 0, a - 0.5, "#9a7b58");
        add(circulo(c, 2.9 + z * 0.5, 8, z * 6, 0.55), a - 0.85, a - 0.35, verde);
        add(circulo(c, 2.1 + z * 0.3, 8, z * 6 + 0.39, 0.45), a - 0.35, a + 0.15, verde2);
        add(circulo(c, 0.7, 6), a - 0.5, a + 0.35, "#6d8f46");
      } else if (tipo === "huarango") {
        const a = Math.max(4, h);
        add(circulo(c, 0.3, 6), 0, a * 0.5, "#7a5b3e");
        add(circulo(c, a * 0.5, 10, z), a * 0.45, a * 0.72, verde);
        add(circulo(c, a * 0.36, 10, z + 0.3), a * 0.72, a * 0.88, verde2);
      } else {
        const a = Math.max(3.5, h);
        add(circulo(c, 0.26, 6), 0, a * 0.36, "#7a5b3e");
        add(circulo(c, a * 0.3, 10, z), a * 0.3, a * 0.5, verde);
        add(circulo(c, a * 0.38, 10, z + 0.2), a * 0.5, a * 0.78, verde2);
        add(circulo(c, a * 0.24, 10, z + 0.4), a * 0.78, a, VERDES[(i + 4) % VERDES.length]!);
      }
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

  actualizarEstados(): void {
    (this.mapa.getSource("m3-lotes") as GeoJSONSource).setData(this.lotes());
    if (this.elegido) this.mapa.setFeatureState({ source: "m3-lotes", id: this.elegido }, { elegido: true });
  }

  marcar(id: string | null): void {
    if (this.elegido) this.mapa.setFeatureState({ source: "m3-lotes", id: this.elegido }, { elegido: false });
    this.elegido = id;
    if (id) this.mapa.setFeatureState({ source: "m3-lotes", id }, { elegido: true });
  }

  activar(elegido: string | null): void {
    this.activa = true;
    for (const c of CAPAS_2D) if (this.mapa.getLayer(c)) this.mapa.setLayoutProperty(c, "visibility", "none");
    for (const c of CAPAS_3D) if (this.mapa.getLayer(c)) this.mapa.setLayoutProperty(c, "visibility", "visible");
    if (relieve) this.mapa.setTerrain({ source: "relieve", exaggeration: 1 });
    this.mapa.setSky({
      "sky-color": "#b9d6ea", "horizon-color": "#f3eee6", "fog-color": "#eee8de", "sky-horizon-blend": 0.55,
      "horizon-fog-blend": 0.45, "fog-ground-blend": 0.82, "atmosphere-blend": 0,
    });
    this.mapa.setLight({ anchor: "viewport", color: "#ffffff", intensity: 0.38, position: [1.3, 200, 38] });
    this.marcar(elegido);
  }

  desactivar(): void {
    this.activa = false;
    for (const c of CAPAS_3D) if (this.mapa.getLayer(c)) this.mapa.setLayoutProperty(c, "visibility", "none");
    for (const c of CAPAS_2D) if (this.mapa.getLayer(c)) this.mapa.setLayoutProperty(c, "visibility", "visible");
    if (relieve) this.mapa.setTerrain(null);
  }

  get encendida(): boolean { return this.activa; }

  /** El vuelo de entrada: de la cámara "lejos" a la "general" del plano */
  vuelo(padding: PaddingOptions, celular: boolean): Promise<void> {
    const { lejos, general } = this.plano.camaras;
    this.mapa.jumpTo({ center: lejos.centro, zoom: lejos.zoom, pitch: lejos.pitch, bearing: lejos.rumbo, padding });
    return new Promise((ok) => {
      const fin = () => { clearTimeout(reloj); ok(); };
      const reloj = setTimeout(() => { this.mapa.off("moveend", fin); ok(); }, 9000);
      requestAnimationFrame(() => {
        this.mapa.flyTo({ center: general.centro, zoom: general.zoom - (celular ? 0.85 : 0), pitch: general.pitch, bearing: general.rumbo,
                          padding, duration: 6000, curve: 1.15, essential: true });
        this.mapa.once("moveend", fin);
      });
    });
  }
}

function marcaOscura(): string {
  return getComputedStyle(document.documentElement).getPropertyValue("--marca-primario-oscuro").trim() || "#7c4325";
}
