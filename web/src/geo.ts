// Geometría sin MapLibre: metros locales, la cámara de la vista general y la proyección a pantalla que usa
// el plano SVG previo (idéntica a la de MapLibre con pitch 0, para que el relevo no salte).
import type { Plano, Punto } from "./tipos.ts";

const rad = (g: number) => (g * Math.PI) / 180;

/** [lng, lat] → [x este, y norte] en metros alrededor de `centro` */
export function metros(centro: Punto): (p: Punto) => [number, number] {
  const kx = 111320 * Math.cos(rad(centro[1]));
  const ky = 110574;
  return ([lng, lat]) => [(lng - centro[0]) * kx, (lat - centro[1]) * ky];
}

/** Gira (x, y) en metros para que el eje largo del proyecto (rumbo) quede horizontal */
export function alinear(rumbo: number): (p: [number, number]) => [number, number] {
  const r = rad(rumbo);
  const c = Math.cos(r), s = Math.sin(r);
  // u = componente sobre el eje largo (rumbo + 90°), v = sobre el eje corto (rumbo)
  return ([x, y]) => [x * c - y * s, x * s + y * c];
}

export interface Vista {
  centro: Punto;
  zoom: number;
  rumbo: number;
  padding: { top: number; right: number; bottom: number; left: number };
}

/** Metros por píxel a un zoom (MapLibre usa mosaicos de 512 px) */
export function mpp(zoom: number, lat: number): number {
  return (78271.517 * Math.cos(rad(lat))) / 2 ** zoom;
}

/**
 * La vista general en 2D: todo el proyecto, con el eje largo a lo ancho en pantallas horizontales y
 * a lo alto en las verticales. `libre` es el margen que ocupan los paneles.
 */
export function vistaGeneral(plano: Plano, ancho: number, alto: number, libre: Vista["padding"]): Vista {
  const aMetros = metros(plano.centro);
  const giro = alinear(plano.rumbo);
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const p of plano.limite) {
    const [u, v] = giro(aMetros(p));
    u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
  }
  const w = Math.max(80, ancho - libre.left - libre.right);
  const h = Math.max(80, alto - libre.top - libre.bottom);
  const vertical = h > w * 1.1;
  const [extW, extH] = vertical ? [v1 - v0, u1 - u0] : [u1 - u0, v1 - v0];
  const m = Math.max(extW / w, extH / h) * 1.06;
  const zoom = Math.log2((78271.517 * Math.cos(rad(plano.centro[1]))) / m);
  // centro del rectángulo (en metros alineados) de vuelta a lng/lat
  const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2;
  const r = rad(plano.rumbo);
  const x = cu * Math.cos(r) + cv * Math.sin(r);
  const y = -cu * Math.sin(r) + cv * Math.cos(r);
  const centro: Punto = [plano.centro[0] + x / (111320 * Math.cos(rad(plano.centro[1]))), plano.centro[1] + y / 110574];
  return { centro, zoom, rumbo: vertical ? plano.rumbo - 90 : plano.rumbo, padding: libre };
}

/** Píxeles de mundo Web Mercator (512 px por mosaico) */
function mundo([lng, lat]: Punto, zoom: number): [number, number] {
  const t = 512 * 2 ** zoom;
  const s = Math.sin(rad(lat));
  return [((lng + 180) / 360) * t, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * t];
}

/** [lng, lat] → píxel de pantalla con la misma cámara que MapLibre (pitch 0) */
export function proyector(v: Vista, ancho: number, alto: number): (p: Punto) => [number, number] {
  const [cx, cy] = mundo(v.centro, v.zoom);
  const ox = (v.padding.left + ancho - v.padding.right) / 2;
  const oy = (v.padding.top + alto - v.padding.bottom) / 2;
  const b = rad(v.rumbo);
  const c = Math.cos(b), s = Math.sin(b);
  return (p) => {
    const [x, y] = mundo(p, v.zoom);
    const dx = x - cx, dy = y - cy;
    return [ox + dx * c + dy * s, oy - dx * s + dy * c];
  };
}

/** Punto en el polígono (rayo hacia la derecha) */
export function dentro([x, y]: Punto, poly: Punto[]): boolean {
  let si = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) si = !si;
  }
  return si;
}

/** Caja [[oeste, sur], [este, norte]] de varios puntos */
export function caja(puntos: Punto[]): [Punto, Punto] {
  let o = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [x, y] of puntos) { o = Math.min(o, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
  return [[o, s], [e, n]];
}
