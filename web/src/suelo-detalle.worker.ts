// El fondo de la vista Mapa más allá de las teselas guardadas (zoom 17 en adelante, o fuera de la zona de un zoom):
// amplía la tesela guardada más cercana y le pinta el detalle fino que una foto aérea tendría a esa escala: tono a
// muchas escalas, piedras con su luz y su sombra, rizos de arena, el rayado de la plataforma nivelada y grano.
// Todo anclado al terreno (metros locales): no hay costuras entre teselas ni un patrón que se note repetido, y las bases
// limpias se reutilizan entre acercamientos. La tesela se calcula aquí, en un hilo aparte, y vuelve como ImageBitmap.
// Lo que comparte con demo/marca/suelo.py (el hash, la bicúbica, la grava y la plataforma) tiene que calzar con él.
import { crearValle, type Valle } from "../../demo/generar/valle";
import { pintarValle } from "../../demo/generar/aereo";
import type { ConfigSuelo } from "./suelo";

interface Pedido { tipo: "tesela"; id: number; z: number; x: number; y: number }
type Mensaje = { tipo: "config"; config: ConfigSuelo } | { tipo: "cancelar"; id: number } | Pedido;

const hilo = self as unknown as {
  onmessage: ((e: MessageEvent<Mensaje>) => void) | null;
  postMessage(m: unknown, transferir?: Transferable[]): void;
};

let C: ConfigSuelo | null = null;
let valle: Valle | null = null;
const cola: Pedido[] = [];
const cancelados = new Set<number>();
let ocupado = false;
let bajados = 0;
const partes: number[][] = [];

hilo.onmessage = (e) => {
  const m = e.data;
  if (m.tipo === "config") {
    C = m.config;
    valle = C.detalle.valle ? crearValle(C.detalle.valle) : null;
  }
  else if (m.tipo === "cancelar") cancelados.add(m.id);
  else { cola.push(m); void atender(); }
};

async function atender(): Promise<void> {
  if (ocupado) return;
  ocupado = true;
  while (cola.length) {
    // la más reciente primero: al moverse el mapa, lo que se pidió último es lo que está en pantalla
    const p = cola.pop()!;
    if (cancelados.delete(p.id)) { hilo.postMessage({ id: p.id, cancelado: true }); continue; }
    try {
      const t0 = performance.now();
      const bmp = await pintar(p.z, p.x, p.y);
      cancelados.delete(p.id);
      hilo.postMessage({ id: p.id, bmp, ms: performance.now() - t0, bytes: bajados, partes: partes.at(-1) }, [bmp]);
      bajados = 0;
    } catch (err) {
      hilo.postMessage({ id: p.id, error: String(err) });
    }
  }
  ocupado = false;
}

// --- lo compartido con suelo.py ---
function hsh(ix: number, iy: number, s: number): number {
  let n = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s, 1442695041)) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) & 0xffff) / 65535;
}

/** Núcleo bicúbico de Pillow (a = −1) */
const cub = (v1: number, v2: number, v3: number, v4: number, d: number) =>
  v2 + d * ((v3 - v1) + d * ((2 * (v1 - v2) + v3 - v4) + d * (-v1 + v2 - v3 + v4)));

function vruido(x: number, y: number, escala: number, semilla: number, giro: number): number {
  const c = Math.cos(giro), s = Math.sin(giro);
  const u = (c * x + s * y) / escala, v = (-s * x + c * y) / escala;
  const u0 = Math.floor(u), v0 = Math.floor(v);
  const du = u - u0, dv = v - v0;
  const f = (j: number) => cub(hsh(u0 - 1, v0 + j, semilla), hsh(u0, v0 + j, semilla), hsh(u0 + 1, v0 + j, semilla), hsh(u0 + 2, v0 + j, semilla), du);
  return cub(f(-1), f(0), f(1), f(2), dv);
}

const suave = (t: number) => { t = t < 0 ? 0 : t > 1 ? 1 : t; return t * t * (3 - 2 * t); };

function grava(x: number, y: number): number {
  const g = C!.detalle.grava;
  let t = 0;
  for (const [escala, peso, semilla, giro] of g.octavas) t += vruido(x, y, escala, semilla, giro) * peso;
  return Math.min(Math.max((t - g.umbral) * g.ganancia, 0), 1);
}

function plataforma(x: number, y: number): number {
  const P = C!.detalle.plataforma;
  const r = (P.rumbo * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r);
  const u = x * c - y * s, v = x * s + y * c;
  const du = Math.abs(u) - (P.medio_u - P.esquina), dv = Math.abs(v) - (P.medio_v - P.esquina);
  let d = Math.hypot(Math.max(du, 0), Math.max(dv, 0)) + Math.min(Math.max(du, dv), 0) - P.esquina;
  const [esc, amp, sem] = P.ondula;
  d += (vruido(x, y, esc, sem, 0) - 0.5) * amp;
  return 1 - suave((d + P.borde / 2) / P.borde);
}

// --- ruido propio del detalle: una tabla de 256×256 valores al azar, interpolada con curva quíntica. Cada octava
// la recorre girada y corrida, así la suma no se repite (los períodos no calzan entre sí). ---
const TABLA = new Float32Array(65536);
for (let i = 0; i < 65536; i++) TABLA[i] = hsh(i & 255, i >> 8, 977);
function vn(x: number, y: number, o: number): number {
  const fx0 = Math.floor(x), fy0 = Math.floor(y);
  let fx = x - fx0, fy = y - fy0;
  fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const ix = (fx0 + o) & 255, iy = ((fy0 + o * 7) & 255) << 8, ix1 = (ix + 1) & 255, iy1 = (iy + 256) & 0xff00;
  const a = TABLA[iy | ix]!, b = TABLA[iy | ix1]!, c = TABLA[iy1 | ix]!, d = TABLA[iy1 | ix1]!;
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

/** Octavas finas: escala (m), amplitud del tono, amplitud del relieve, desplazamiento en la tabla, giro */
const OCTAVAS: [number, number, number, number, number][] = [
  [5.2, 0.06, 0.0, 11, 0.5], [2.6, 0.065, 0.05, 53, 1.7], [1.3, 0.05, 0.05, 97, 2.9],
  [0.65, 0.04, 0.045, 141, 0.9], [0.33, 0.035, 0.04, 187, 2.2], [0.16, 0.03, 0.035, 229, 1.4], [0.08, 0.02, 0.03, 31, 0.3],
];
/** Piedras: tamaño de la celda (m), densidad en la grava, en la arena, semilla */
const PIEDRAS: [number, number, number, number][] = [[1.6, 0.55, 0.1, 401], [0.7, 0.7, 0.18, 402], [0.3, 0.75, 0.3, 403]];
const lod = (escala: number, px: number) => suave((escala / px - 1.6) / 1.6);

// --- teselas guardadas (las del zoom más cercano), en memoria ya decodificadas ---
const memoria = new Map<string, Promise<ImageBitmap>>();
function guardada(z: number, x: number, y: number): Promise<ImageBitmap> {
  const clave = `${z}/${x}/${y}`;
  let p = memoria.get(clave);
  if (p) { memoria.delete(clave); memoria.set(clave, p); return p; }
  p = (async () => {
    const url = new URL((C!.detalle.base ?? C!.url).replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y)), location.href).href;
    const r = await fetch(url);
    if (!r.ok) throw new Error(`tesela ${clave}: ${r.status}`);
    const blob = await r.blob();
    // para medir lo descargado (0 si vino de la caché del navegador)
    const e = performance.getEntriesByName(url).at(-1) as PerformanceResourceTiming | undefined;
    bajados += e ? e.transferSize : blob.size;
    return createImageBitmap(blob);
  })();
  p.catch(() => memoria.delete(clave));
  memoria.set(clave, p);
  while (memoria.size > 24) {
    const vieja = memoria.keys().next().value!;
    void memoria.get(vieja)?.then((b) => b.close(), () => undefined);
    memoria.delete(vieja);
  }
  return p;
}

function enRango(z: number, x: number, y: number): boolean {
  const r = C!.rangos[String(z)];
  return !!r && x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
}

/** Interpolación bilineal en una grilla de G×G nudos cada P píxeles */
function lento(m: Float32Array, G: number, P: number, i: number, j: number): number {
  const fx = i / P, fy = j / P;
  const a = Math.min(fx | 0, G - 2), b = Math.min(fy | 0, G - 2);
  const tx = fx - a, ty = fy - b, o = b * G + a;
  return (m[o]! * (1 - tx) + m[o + 1]! * tx) * (1 - ty) + (m[o + G]! * (1 - tx) + m[o + G + 1]! * tx) * ty;
}

let lienzo: OffscreenCanvas | null = null;

async function pintar(z: number, x: number, y: number): Promise<ImageBitmap> {
  if (!C) throw new Error("sin configuración");
  const N = C.pixeles;
  // la tesela guardada más cercana que la contiene
  let za = Math.min(z, C.zoomArchivos);
  while (za >= C.minzoom && !enRango(za, x >> (z - za), y >> (z - za))) za--;
  if (za < C.minzoom) throw new Error("fuera del fondo");
  const k = z - za, esc = 2 ** k;
  const ax = x >> k, ay = y >> k;
  const fuente = await guardada(za, ax, ay);
  const t00 = performance.now();

  // 1. la tesela guardada, ampliada por el navegador (suavizado de alta calidad, nativo)
  lienzo ??= new OffscreenCanvas(N, N);
  const g2 = lienzo.getContext("2d", { willReadFrequently: true })!;
  g2.imageSmoothingEnabled = true;
  g2.imageSmoothingQuality = "high";
  const lado = fuente.width / esc;
  g2.drawImage(fuente, (x - ax * esc) * lado, (y - ay * esc) * lado, lado, lado, 0, 0, N, N);
  const img = g2.getImageData(0, 0, N, N);
  const px = img.data;
  const tA = performance.now();

  // 2. coordenadas: metros locales de cada columna y fila
  const { centro, kx, ky } = C.detalle;
  const Z = N * 2 ** z;
  const pxm = (360 * kx) / Z;                     // metros por píxel
  const xm = (i: number) => (((x * N + i + 0.5) / Z) * 360 - 180 - centro[0]) * kx;
  const ym = (j: number) => ((Math.atan(Math.sinh(Math.PI * (1 - (2 * (y * N + j + 0.5)) / Z))) * 180) / Math.PI - centro[1]) * ky;
  const XS = new Float64Array(N + 2), YS = new Float64Array(N + 2);
  for (let i = -1; i <= N; i++) XS[i + 1] = xm(i);
  for (let j = -1; j <= N; j++) YS[j + 1] = ym(j);

  // 3. campos lentos en grillas gruesas: grava, plataforma, parches de rizos (cada 16 px) y la ondulación de los
  //    rizos y de las rayas (cada 4 px)
  const P = 16, G = N / P + 1;
  const gGrava = new Float32Array(G * G), gPlat = new Float32Array(G * G), gParche = new Float32Array(G * G);
  for (let b = 0; b < G; b++) for (let a = 0; a < G; a++) {
    const X = xm(a * P), Y = ym(b * P);
    gGrava[b * G + a] = grava(X, Y);
    gPlat[b * G + a] = plataforma(X, Y);
    gParche[b * G + a] = suave((vn(X / 18, Y / 18, 451) - 0.4) / 0.3);
  }
  const hayPlat = gPlat.some((v) => v > 0.01);
  const lRizo = 0.85, wRizo = suave((lRizo / pxm - 3) / 3);
  const lRaya = 2.4, wRaya = hayPlat ? suave((lRaya / pxm - 3) / 3) : 0;
  const P2 = 4, G2 = N / P2 + 3;      // un nudo más a cada lado (el relieve fino usa un píxel de borde)
  const gOnda = new Float32Array(G2 * G2), gRaya = new Float32Array(G2 * G2);
  if (wRizo > 0 || wRaya > 0) for (let b = 0; b < G2; b++) for (let a = 0; a < G2; a++) {
    const X = xm((a - 1) * P2), Y = ym((b - 1) * P2);
    gOnda[b * G2 + a] = (vn(X / 3.1, Y / 3.1, 461) - 0.5) * 2.2 + (vn(X / 1.2, Y / 1.2, 462) - 0.5) * 0.6;
    gRaya[b * G2 + a] = (vn(X / 9, Y / 9, 471) - 0.5) * 0.5;
  }

  const tB = performance.now();
  // 4. relieve fino H (con un píxel de borde, para la luz) y tono T
  const oct = OCTAVAS.map(([s, at, ah, off, giro]) => ({ s, at, ah, off, c: Math.cos(giro) / s, sn: Math.sin(giro) / s, w: lod(s, pxm) }))
    .filter((o) => o.w > 0.01);
  const rumbo = (C.detalle.plataforma.rumbo * Math.PI) / 180, cr = Math.cos(rumbo), sr = Math.sin(rumbo);
  const vientoC = Math.cos(0.35), vientoS = Math.sin(0.35);   // crestas casi este-oeste (viento del sur-suroeste)
  const W = N + 2;
  const H = new Float32Array(W * W), T = new Float32Array(N * N);
  for (let j = -1; j <= N; j++) {
    const Y = YS[j + 1]!;
    const jj = j < 0 ? 0 : j >= N ? N - 1 : j;
    for (let i = -1; i <= N; i++) {
      const X = XS[i + 1]!;
      const ii = i < 0 ? 0 : i >= N ? N - 1 : i;
      let h = 0, t = 0;
      for (let q = 0; q < oct.length; q++) {
        const o = oct[q]!;
        const n = vn(o.c * X + o.sn * Y, -o.sn * X + o.c * Y, o.off) - 0.5;
        h += n * o.ah * o.w;
        t += n * o.at * o.w;
      }
      const plat = hayPlat ? lento(gPlat, G, P, ii, jj) : 0;
      if (wRizo > 0 && plat < 0.98) {
        const arena = (1 - lento(gGrava, G, P, ii, jj)) * (1 - plat) * lento(gParche, G, P, ii, jj);
        if (arena > 0.02) {
          const fase = (vientoC * Y - vientoS * X) / lRizo + lento(gOnda, G2, P2, i + P2, j + P2);
          const f = fase - Math.floor(fase);
          h += (f < 0.72 ? f / 0.72 : (1 - f) / 0.28) * 0.06 * arena * wRizo;
        }
      }
      if (wRaya > 0 && plat > 0.02) {
        const fase = (X * cr - Y * sr) / lRaya + lento(gRaya, G2, P2, i + P2, j + P2);
        const f = Math.abs(fase - Math.floor(fase) - 0.5);
        h += f * 0.05 * plat * wRaya;
        t -= f * 0.025 * plat * wRaya;
      }
      H[(j + 1) * W + i + 1] = h;
      if (i >= 0 && j >= 0 && i < N && j < N) T[j * N + i] = t * (1 - 0.35 * plat);
    }
  }

  const tC = performance.now();
  // 5. color: tono, luz del noroeste sobre el relieve fino, piedras con su sombra y grano
  const kLuz = 0.55 / (2.83 * pxm);
  const piedras = PIEDRAS.map(([celda, dg, da, sem]) => ({ celda, dg, da, sem, vis: suave(((0.18 * celda) / pxm - 0.45) / 0.8) })).filter((p) => p.vis > 0);
  for (let j = 0; j < N; j++) {
    const Y = YS[j + 1]!;
    for (let i = 0; i < N; i++) {
      const X = XS[i + 1]!;
      const o = (j * N + i) * 4;
      const r0 = px[o]!, g0 = px[o + 1]!, b0 = px[o + 2]!;
      let pend = (H[(j + 2) * W + i + 2]! - H[j * W + i]!) * kLuz;
      pend = pend < -0.3 ? -0.3 : pend > 0.3 ? 0.3 : pend;
      const f = (1 + T[j * N + i]!) * (1 + pend);
      let r = r0 * f, g = g0 * f, b = b0 * f;

      if (piedras.length) {
        const gr = lento(gGrava, G, P, i, j), pl = hayPlat ? lento(gPlat, G, P, i, j) : 0;
        for (let q = 0; q < piedras.length; q++) {
          const p = piedras[q]!;
          const ci = Math.floor(X / p.celda), cj = Math.floor(Y / p.celda);
          // a lo más una piedra por celda, entera dentro de su celda
          if (hsh(ci, cj, p.sem) >= (p.da + (p.dg - p.da) * gr) * (1 - 0.45 * pl)) continue;
          const h1 = hsh(ci, cj, p.sem + 7), h2 = hsh(ci, cj, p.sem + 13), h3 = hsh(ci, cj, p.sem + 19);
          const rad = (0.1 + 0.16 * h1) * p.celda;
          const vis = suave((rad / pxm - 0.45) / 0.8);
          if (vis <= 0) continue;
          const m = rad / p.celda, cx = (ci + m + (1 - 2 * m) * h2) * p.celda, cy = (cj + m + (1 - 2 * m) * h3) * p.celda;
          const dx = X - cx, dy = Y - cy;
          if (dx * dx + dy * dy > 2.2 * rad * rad) continue;
          const ang = h1 * 6.283, ca = Math.cos(ang), sa = Math.sin(ang), asp = 0.65 + 0.35 * h2;
          const pu = (dx * ca + dy * sa) / rad, pv = (-dx * sa + dy * ca) / (rad * asp);
          const d = Math.sqrt(pu * pu + pv * pv);
          const borde = pxm / rad;
          // sombra: el mismo contorno corrido hacia el sureste
          const sx = dx - 0.35 * rad, sy = dy + 0.35 * rad;
          const su = (sx * ca + sy * sa) / rad, sv = (-sx * sa + sy * ca) / (rad * asp);
          const ds = Math.sqrt(su * su + sv * sv);
          const cubre = 1 - suave((d - 1 + borde) / (2 * borde));
          const sombra = (1 - suave((ds - 1 + borde) / (2 * borde))) * (1 - cubre) * 0.22 * vis;
          if (sombra > 0) { r *= 1 - sombra; g *= 1 - sombra; b *= 1 - sombra; }
          if (cubre > 0) {
            const oscura = h3 < 0.8;
            // la cara del noroeste, más clara (menos en las piedras claras, que si no quedan blancas)
            const luz = 1 + (oscura ? 0.35 : 0.12) * Math.max(-1, Math.min(1, (-dx + dy) / (rad * 1.41)));
            const kk = (oscura ? 0.6 + 0.2 * h1 : 1.01 + 0.05 * h1) * luz;
            const a = cubre * vis;
            r += (r0 * kk * (oscura ? 0.98 : 1) - r) * a;
            g += (g0 * kk * (oscura ? 0.9 : 1) - g) * a;
            b += (b0 * kk * (oscura ? 0.82 : 1.02) - b) * a;
          }
        }
      }
      // grano del sensor
      const gn = (hsh(x * N + i, y * N + j, z) - 0.5) * 5;
      px[o] = r + gn; px[o + 1] = g + gn; px[o + 2] = b + gn;
    }
  }
  const tD = performance.now();
  if (valle) {
    pintarValle(px, { w: N, h: N, oeste: xm(-0.5), norte: ym(-0.5), dx: pxm, dy: (ym(-0.5) - ym(N - 0.5)) / N }, valle);
  }
  g2.putImageData(img, 0, 0);
  const bmp = await createImageBitmap(lienzo);
  partes.push([tA - t00, tB - tA, tC - tB, tD - tC, performance.now() - tD]);
  return bmp;
}
