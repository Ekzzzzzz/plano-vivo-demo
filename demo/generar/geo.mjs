// Proyecciones sin bibliotecas: metros del masterplan ↔ longitud/latitud ↔ UTM (WGS84).
// Las fórmulas son las mismas que usa planos/conversor/geodesia.py, así el área que mide el conversor
// coincide con la del catálogo.

const A = 6378137.0;
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const K0 = 0.9996;
const n = F / (2 - F);
const AA = A / (1 + n) * (1 + n ** 2 / 4 + n ** 4 / 64);
const ALFA = [n / 2 - 2 * n ** 2 / 3 + 5 * n ** 3 / 16, 13 * n ** 2 / 48 - 3 * n ** 3 / 5, 61 * n ** 3 / 240];
const E = 2 * Math.sqrt(n) / (1 + n);
const rad = g => g * Math.PI / 180;

/** Metros por radián en latitud (M) y en longitud (N·cos φ). */
export function radios(lat) {
  const s = Math.sin(rad(lat));
  const w = Math.sqrt(1 - E2 * s * s);
  return [A * (1 - E2) / w ** 3, A / w * Math.cos(rad(lat))];
}

/**
 * El masterplan se dibuja en metros con dos ejes: `u` a lo largo del eje largo (hacia el rumbo) y `w` a lo
 * ancho (a la derecha de quien mira hacia el rumbo). Esto lo pasa a [lng, lat] alrededor del centro.
 */
export function proyeccion(centro, rumbo) {
  const [lng0, lat0] = centro;
  const [m, nc] = radios(lat0);
  const r = rad(rumbo);
  const s = Math.sin(r), c = Math.cos(r);
  const aEN = ([u, w]) => [u * s + w * c, u * c - w * s];
  const aLonLat = ([este, norte]) => [lng0 + este / nc * 180 / Math.PI, lat0 + norte / m * 180 / Math.PI];
  return { aEN, aLonLat, lonlat: p => aLonLat(aEN(p)) };
}

export class ZonaUTM {
  constructor(numero, sur) {
    this.numero = numero;
    this.sur = sur;
    this.lon0 = rad(-183 + 6 * numero);
  }

  static para(lng, lat) {
    return new ZonaUTM(Math.min(60, Math.floor((lng + 180) / 6) + 1), lat < 0);
  }

  get epsg() {
    return `EPSG:${(this.sur ? 32700 : 32600) + this.numero}`;
  }

  aUtm([lng, lat]) {
    const fi = rad(lat);
    const dl = rad(lng) - this.lon0;
    const t = Math.sinh(Math.atanh(Math.sin(fi)) - E * Math.atanh(E * Math.sin(fi)));
    const xi = Math.atan2(t, Math.cos(dl));
    const eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
    let x = eta, y = xi;
    ALFA.forEach((a, i) => {
      const j = i + 1;
      x += a * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
      y += a * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
    });
    return [500000 + K0 * AA * x, (this.sur ? 10000000 : 0) + K0 * AA * y];
  }
}

/** Área con signo (shoelace) de un anillo sin repetir el primer punto. Positiva = antihoraria. */
export function areaFirmada(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function centroide(pts) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    const f = x1 * y2 - x2 * y1;
    a += f; cx += (x1 + x2) * f; cy += (y1 + y2) * f;
  }
  return [cx / (3 * a), cy / (3 * a)];
}

/** Anillo [lng, lat] → metros locales sobre el plano tangente en su centro (como geodesia.a_metros_locales). */
export function aMetrosLocales(anillo) {
  const lng0 = anillo.reduce((s, p) => s + p[0], 0) / anillo.length;
  const lat0 = anillo.reduce((s, p) => s + p[1], 0) / anillo.length;
  const [m, nc] = radios(lat0);
  return anillo.map(([lng, lat]) => [rad(lng - lng0) * nc, rad(lat - lat0) * m]);
}

export const redondear = (x, d) => {
  const f = 10 ** d;
  const r = Math.round(x * f) / f;
  return Object.is(r, -0) ? 0 : r;
};
