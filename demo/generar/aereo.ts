// Pintura aérea en coordenadas del terreno. El horno de WebP y el worker ejecutan este mismo
// código; cada tesela recorre solamente las cajas que intersectan su ventana.
import { azoteas, follaje, recta, techos, type Campo, type Valle, type XY } from "./valle.ts";
import { SOMBRA_POR_METRO } from "./sol.ts";

export interface Ventana { oeste: number; norte: number; dx: number; dy: number; w: number; h: number }
type RGB = [number, number, number];
const rgb = (hex: string): RGB => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const copas = follaje.map(rgb), calamina = techos.map(rgb), azotea = azoteas.map(rgb);
const cultivos: RGB[] = [[121, 135, 71], [157, 146, 92], [92, 116, 65], [167, 135, 94], [142, 155, 90], [138, 131, 83], [108, 130, 76]];
const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ruido = new Float32Array(16384);
let semilla = 991;
for (let i = 0; i < ruido.length; i++) {
  semilla = (Math.imul(semilla, 1664525) + 1013904223) >>> 0;
  ruido[i] = semilla / 2 ** 32 - 0.5;
}
function veta(x: number, y: number) {
  const u = Math.floor(x), v = Math.floor(y), a = x - u, b = y - v;
  const fila = (v & 127) * 128, sig = ((v + 1) & 127) * 128, i = u & 127, j = (u + 1) & 127;
  return (ruido[fila + i] * (1 - a) + ruido[fila + j] * a) * (1 - b) + (ruido[sig + i] * (1 - a) + ruido[sig + j] * a) * b;
}
function limites(pts: XY[]) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return { x0, x1, y0, y1 };
}
export function pintarValle(bytes: Uint8ClampedArray, v: Ventana, valle: Valle) {
  const { w, h, dx, dy, oeste, norte } = v, px = (dx + dy) / 2, este = oeste + w * dx, sur = norte - h * dy;
  const mezcla = (i: number, color: RGB, luz: number, a: number) => {
    for (let k = 0; k < 3; k++) bytes[i + k] += (color[k] * luz - bytes[i + k]) * a;
  };
  type Pincel = (i: number, x: number, y: number, cobertura: number) => void;
  function caja(x0: number, y0: number, x1: number, y1: number, pinta: Pincel) {
    if (x0 >= este || x1 <= oeste || y0 >= norte || y1 <= sur) return;
    const ini = Math.max(0, Math.floor((x0 - oeste) / dx)), fin = Math.min(w, Math.ceil((x1 - oeste) / dx));
    const j0 = Math.max(0, Math.floor((norte - y1) / dy)), j1 = Math.min(h, Math.ceil((norte - y0) / dy));
    for (let j = j0; j < j1; j++) {
      const y = norte - (j + 0.5) * dy;
      for (let k = ini; k < fin; k++) pinta((j * w + k) * 4, oeste + (k + 0.5) * dx, y, 1);
    }
  }
  // Intersección por barrido horizontal. La cobertura a izquierda y derecha es fraccionaria.
  function poligono(puntos: XY[], pinta: Pincel) {
    const { x0, x1, y0, y1 } = limites(puntos);
    if (x0 >= este || x1 <= oeste || y0 >= norte || y1 <= sur) return;
    const bordes = puntos.map((p, i) => [p, puntos[(i + 1) % puntos.length]]);
    const j0 = Math.max(0, Math.floor((norte - y1) / dy)), j1 = Math.min(h, Math.ceil((norte - y0) / dy));
    for (let j = j0; j < j1; j++) {
      const techo = Math.min(y1, norte - j * dy), piso = Math.max(y0, norte - (j + 1) * dy);
      const y = (techo + piso) / 2, ay = clamp((techo - piso) / dy);
      const cruces: number[] = [];
      for (const [a, b] of bordes) if ((a[1] > y) !== (b[1] > y)) cruces.push((a[0] + (y - a[1]) * (b[0] - a[0]) / (b[1] - a[1]) - oeste) / dx);
      cruces.sort((a, b) => a - b);
      for (let n = 1; n < cruces.length; n += 2) {
        const a = cruces[n - 1], b = cruces[n];
        const ini = Math.max(0, Math.floor(a)), fin = Math.min(w, Math.ceil(b));
        for (let k = ini; k < fin; k++) pinta((j * w + k) * 4, oeste + (k + 0.5) * dx, y, ay * Math.min(1, k + 1 - a, b - k, b - a));
      }
    }
  }
  function campo(c: Campo) {
    const cs = Math.cos(c.angulo), sn = Math.sin(c.angulo), color = cultivos[c.cultivo];
    const detalle = clamp(c.paso / (2 * px) - 0.65), huerto = c.cultivo === 5;
    poligono(c.puntos, (i, x, y, a) => {
      const u = x * cs + y * sn, t = -x * sn + y * cs, sem = c.semilla;
      const humedad = veta(u / 61 + sem, t / 32) + 0.32 * veta(u / 17, t / 9 + sem);
      const hilera = t / c.paso + 0.13 * veta(u / 49, t / 27) + sem;
      const franja = 0.06 * veta(u / 98, hilera / 4 + sem);
      // Pasadas del tractor y sectores de riego, más anchos que el surco, siguen
      // leyéndose en la vista general. Su contraste varía entre siembra y barbecho.
      const tanda = (hilera + 0.35 * veta(u / 38, t / 48)) / 9;
      const cambio = 0.065 * veta(Math.floor(tanda) + sem, u / 160) + 0.03 * Math.cos(tanda * 6.283) * clamp(3 * c.paso / px);
      const luz = 1 + 0.23 * humedad + franja + cambio;
      // En el acercamiento se ven los terrones en el entresurco y el follaje
      // discontinuo de cada hilera. A distancia se integra su color en el píxel.
      mezcla(i, color, luz, 0.93 * a);
      if (!detalle) return;
      const hoja = veta(u / 0.48 + sem, t / 0.36), tierra = veta(x / 0.33, y / 0.33);
      const irregular = veta(u / 1.1, t / 0.9) + 0.55 * hoja;
      const f = hilera - Math.floor(hilera) - 0.5;
      let cubierta: number;
      if (huerto) {
        const h = u / 6.8 + 0.42 * (Math.floor(hilera) & 1) + 0.07 * veta(u / 11, t / 11);
        const d = (h - Math.floor(h) - 0.5) ** 2 + (f + 0.03) ** 2;
        cubierta = clamp((0.128 + 0.048 * irregular - d) * 15);
      } else {
        const ancho = 0.32 + 0.17 * irregular + 0.13 * humedad;
        cubierta = clamp((ancho - Math.abs(f + 0.04 * irregular)) / (0.09 + px / c.paso));
      }
      const tierraClara = c.cultivo === 3 ? 0.91 : 1;
      const terron = tierraClara * (luz + 0.18 * tierra + 0.08 * irregular);
      mezcla(i, [163, 142, 98], terron, a * detalle * (1 - cubierta) * 0.90);
      const hojaAlSol = luz - (huerto ? 0.24 : 0.07) + 0.27 * irregular + 0.23 * hoja - 0.15 * f;
      mezcla(i, color, hojaAlSol, a * detalle * cubierta);
    });
  }
  for (const c of valle.campos) campo(c);

  // Barrios vecinos. Primero las pistas (el rectángulo de cada manzana crecido media calle:
  // las de manzanas vecinas se tocan), luego veredas, patios, parques y bermas.
  const pista: RGB = [108, 107, 103], vereda: RGB = [207, 202, 190], patio: RGB = [182, 168, 145];
  const pasto: RGB = [118, 146, 80], losa: RGB = [86, 128, 138], playa: RGB = [146, 144, 138];
  for (const m of valle.manzanas)
    poligono(m.calle, (i, x, y, a) => mezcla(i, pista, 1 + 0.06 * veta(x / 2.2, y / 2.2) + 0.05 * veta(x / 23, y / 23), a));
  for (const [, , calzada] of valle.bermas)
    poligono(calzada, (i, x, y, a) => mezcla(i, pista, 1 + 0.06 * veta(x / 2.2, y / 2.2) + 0.05 * veta(x / 23, y / 23), a));
  for (const m of valle.manzanas) {
    poligono(m.puntos, (i, x, y, a) => mezcla(i, vereda, 1 + 0.05 * veta(x / 1.3, y / 1.3), a));
    const suelo = m.tipo === "parque" ? pasto : m.tipo === "mercado" ? playa : patio;
    poligono(m.interior, (i, x, y, a) => mezcla(i, suelo, 1 + 0.1 * veta(x / 3.1, y / 3.1) + 0.07 * veta(x / 0.6, y / 0.6), a));
    if (m.losa) poligono(m.losa, (i, x, y, a) => mezcla(i, losa, 1 + 0.04 * veta(x / 2, y / 2), a));
    if (m.laguna) {
      const [lx, ly] = m.laguna.reduce(([x, y], q) => [x + q[0] / m.laguna!.length, y + q[1] / m.laguna!.length], [0, 0]);
      const escala = (f: number) => m.laguna!.map(([x, y]): XY => [lx + (x - lx) * f, ly + (y - ly) * f]);
      poligono(escala(1.12), (i, x, y, a) => mezcla(i, [168, 156, 128], 1 + 0.08 * veta(x / 0.8, y / 0.8), a));
      poligono(m.laguna, (i, _x, _y, a) => mezcla(i, [76, 104, 96], 1, a));
      poligono(escala(0.9), (i, x, y, a) => mezcla(i, [82, 132, 140], 1 + 0.07 * veta(x / 9, y / 5) + 0.02 * veta(x / 2, y / 0.6), a));
    }
  }
  for (const [borde, verde] of valle.bermas) {
    poligono(borde, (i, x, y, a) => mezcla(i, vereda, 1 + 0.05 * veta(x / 1.3, y / 1.3), a));
    poligono(verde, (i, x, y, a) => mezcla(i, pasto, 1 + 0.12 * veta(x / 2.5, y / 2.5) + 0.06 * veta(x / 0.5, y / 0.5), a));
  }
  // Sombras de las casas con el sol compartido (todas antes que los techos: caen solo al piso).
  // La sombra de una caja es la envolvente de su planta y de su planta corrida.
  const [sx, sy] = SOMBRA_POR_METRO;
  const envolvente = (pts: XY[]) => {
    const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const giro = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const abajo: XY[] = [], arriba: XY[] = [];
    for (const q of p) { while (abajo.length > 1 && giro(abajo.at(-2)!, abajo.at(-1)!, q) <= 0) abajo.pop(); abajo.push(q); }
    for (const q of p.reverse()) { while (arriba.length > 1 && giro(arriba.at(-2)!, arriba.at(-1)!, q) <= 0) arriba.pop(); arriba.push(q); }
    return abajo.slice(0, -1).concat(arriba.slice(0, -1));
  };
  for (const k of valle.casas) {
    const ext = k.alto * 1.4 + Math.max(k.largo, k.ancho);
    if (k.c[0] + ext < oeste || k.c[0] - ext > este || k.c[1] + ext < sur || k.c[1] - ext > norte) continue;
    const planta = recta(k.c, k.largo, k.ancho, k.angulo);
    poligono(envolvente([...planta, ...planta.map(([x, y]): XY => [x + sx * k.alto, y + sy * k.alto])]),
      (i, _x, _y, a) => mezcla(i, [70, 67, 60], 1, 0.52 * a));
  }
  for (const k of valle.casas) {
    const ext = Math.max(k.largo, k.ancho);
    if (k.c[0] + ext < oeste || k.c[0] - ext > este || k.c[1] + ext < sur || k.c[1] - ext > norte) continue;
    const color = azotea[k.tono], cs = Math.cos(k.angulo), sn = Math.sin(k.angulo);
    poligono(recta(k.c, k.largo, k.ancho, k.angulo), (i, x, y, a) => mezcla(i, color, 1.1 + 0.03 * veta(x / 0.7, y / 0.7), a));
    poligono(recta(k.c, k.largo - 0.5, k.ancho - 0.5, k.angulo), (i, x, y, a) =>
      mezcla(i, color, 0.97 + 0.05 * veta(x / 1.7 + k.tono, y / 1.7) + 0.04 * veta(x / 0.4, y / 0.4), a));
    if (k.tanque && px < 1.6) {
      const u = k.largo / 2 - 1.3, t = k.ancho / 2 - 1.6;
      const tc: XY = [k.c[0] + u * cs - t * sn, k.c[1] + u * sn + t * cs];
      caja(tc[0] - 1.6, tc[1] - 1.6, tc[0] + 1.6, tc[1] + 1.6, (i, x, y) => {
        const d = Math.hypot(x - tc[0], y - tc[1]);
        const sombra = Math.hypot(x - tc[0] - sx * 1.2, y - tc[1] - sy * 1.2);
        if (sombra < 0.75 && d >= 0.72) mezcla(i, [60, 58, 54], 1, 0.5);
        const a = clamp((0.72 - d) / px + 0.5);
        if (a) mezcla(i, [44, 46, 49], 1 + 0.4 * clamp((tc[1] - y + tc[0] - x) * 0.6), a);
      });
    }
  }

  const tierra: RGB = [188, 160, 125], grava: RGB = [198, 177, 148], rodada: RGB = [153, 132, 103];
  const asfalto: RGB = [91, 89, 82], pintura: RGB = [216, 186, 117], cal: RGB = [202, 196, 172];
  const talud: RGB = [137, 123, 92], agua: RGB = [103, 137, 127], lecho: RGB = [194, 176, 146];
  // Cobertura de una banda con el filtro del píxel: las marcas del asfalto pierden
  // intensidad con la distancia sin ensancharse artificialmente.
  const banda = (d: number, r: number) => clamp(Math.min(r + px / 2 - Math.abs(d), 2 * r) / px);
  for (const tipo of ["cauce", "canal", "trocha", "acceso", "asfalto"] as const) {
    const radio = { cauce: 4.3, canal: 3.2, trocha: 2.25, acceso: 6.4, asfalto: 7.5 }[tipo];
    for (const camino of valle.caminos) {
      if (camino.tipo !== tipo) continue;
      let estacion = 0;
      for (let k = 1; k < camino.eje.length; k++) {
        const [ax, ay] = camino.eje[k - 1], [bx, by] = camino.eje[k];
        const largo = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / largo, uy = (by - ay) / largo;
        // Las bisectrices reparten las juntas entre tramos. Así una berma nunca
        // repinta el asfalto del tramo vecino en el interior de una curva.
        const previo = camino.eje[k - 2], siguiente = camino.eje[k + 1];
        const lp = previo ? Math.hypot(ax - previo[0], ay - previo[1]) : 1;
        const ls = siguiente ? Math.hypot(siguiente[0] - bx, siguiente[1] - by) : 1;
        const nx = previo ? ux + (ax - previo[0]) / lp : ux, ny = previo ? uy + (ay - previo[1]) / lp : uy;
        const mx = siguiente ? ux + (siguiente[0] - bx) / ls : ux, my = siguiente ? uy + (siguiente[1] - by) / ls : uy;
        const ext = radio + px;
        caja(Math.min(ax, bx) - ext, Math.min(ay, by) - ext, Math.max(ax, bx) + ext, Math.max(ay, by) + ext, (i, x, y) => {
          const t = (x - ax) * ux + (y - ay) * uy, d = (y - ay) * ux - (x - ax) * uy;
          if (previo && (x - ax) * nx + (y - ay) * ny < 0 || siguiente && (x - bx) * mx + (y - by) * my >= 0) return;
          const fin = !previo && t < 0 ? -t : !siguiente ? Math.max(0, t - largo) : 0, dist = fin ? Math.hypot(d, fin) : Math.abs(d);
          const a = banda(dist, radio);
          if (!a) return;
          const along = estacion + t;
          const piedra = veta(x / 0.38, y / 0.38), polvo = veta(x / 3.5, y / 3.5);
          const tono = 1 + 0.14 * polvo + 0.16 * piedra + 0.08 * veta(x / 1.4, y / 1.4);
          if (tipo === "cauce") { mezcla(i, lecho, tono, a * 0.38); return; }
          if (tipo === "canal") {
            mezcla(i, talud, tono, a * 0.9); mezcla(i, agua, tono, banda(dist, 1.5)); return;
          }
          const margen = clamp((radio - dist + 1.15 * polvo + 0.5 * piedra) / 1.6);
          mezcla(i, tipo === "trocha" ? tierra : grava, tono, a * margen * (tipo === "trocha" ? 0.68 : 0.89));
          if (tipo === "asfalto") {
            const pisada = clamp(1 - Math.min(Math.abs(dist - 1.0), Math.abs(dist - 2.8)) / 0.54);
            const desgaste = 0.13 * veta(along / 31, d / 2.8) + 0.17 * piedra + 0.08 * polvo;
            mezcla(i, asfalto, 1.04 + desgaste - 0.068 * pisada, banda(dist + 0.08 * polvo, 4.05));
            mezcla(i, cal, 0.9 + 0.18 * piedra, banda(Math.abs(d) - 3.62, 0.095) * a);
            if ((along % 12 + 12) % 12 < 4.4) mezcla(i, pintura, 0.93 + 0.16 * piedra, banda(d, 0.105) * a);
          } else {
            const rueda = tipo === "acceso" ? 2.15 : 0.86;
            const huella = Math.abs(d + 0.20 * veta(along / 12, d / 4)) - rueda;
            mezcla(i, rodada, tono, banda(huella, tipo === "acceso" ? 0.68 : 0.32) * a * (0.48 + 0.28 * polvo));
          }
        });
        estacion += largo;
      }
    }
  }
  // El patio lleva un cerco de adobe de 0,6 m y tierra apisonada con grano y piedras:
  // con solo la veta de 4 m se leía como una mancha borrosa al acercarse.
  const pirca: RGB = [150, 128, 97];
  for (const p of valle.patios) {
    const cx = p.reduce((s, q) => s + q[0], 0) / p.length, cy = p.reduce((s, q) => s + q[1], 0) / p.length;
    const eje = (q: XY): XY => { const l = Math.hypot(q[0] - p[0][0], q[1] - p[0][1]); return [(q[0] - p[0][0]) / l, (q[1] - p[0][1]) / l]; };
    const e1 = eje(p[1]), e2 = eje(p[3]);
    const adentro = p.map(([x, y]): XY => {
      const s1 = Math.sign((cx - x) * e1[0] + (cy - y) * e1[1]), s2 = Math.sign((cx - x) * e2[0] + (cy - y) * e2[1]);
      return [x + 0.6 * (s1 * e1[0] + s2 * e2[0]), y + 0.6 * (s1 * e1[1] + s2 * e2[1])];
    });
    poligono(p, (i, x, y, a) => mezcla(i, pirca, 1 + 0.08 * veta(x / 0.5, y / 0.5), a));
    poligono(adentro, (i, x, y, a) => {
      const piedra = veta(x / 0.38, y / 0.38), polvo = veta(x / 3.5, y / 3.5);
      mezcla(i, tierra, 1 + 0.06 * veta(x / 9, y / 9) + 0.12 * polvo + 0.15 * piedra + 0.07 * veta(x / 1.4, y / 1.4), a);
    });
  }
  const est = valle.estanque;
  const centro: XY = [(est[0][0] + est[2][0]) / 2, (est[0][1] + est[2][1]) / 2];
  const orilla = (factor: number): XY[] => est.map(([x, y]) => [centro[0] + (x - centro[0]) * factor, centro[1] + (y - centro[1]) * factor]);
  poligono(est, (i, x, y, a) => mezcla(i, tierra, 1 + 0.1 * veta(x / 4, y / 4), a));
  poligono(orilla(0.89), (i, _x, _y, a) => mezcla(i, [88, 95, 81], 1, a));
  poligono(orilla(0.80), (i, x, y, a) => mezcla(i, [83, 129, 120], 1 + 0.12 * veta(x / 13, y / 17) + 0.025 * veta(x / 4, y / 0.8), a));
  for (const casa of valle.galpones) {
    const { c, angulo, largo, ancho, alto } = casa, techo = recta(c, largo + 1, ancho + 1, angulo);
    const cs = Math.cos(angulo), sn = Math.sin(angulo);
    poligono(techo.map(([x, y]) => [x + 0.55 * alto, y - 0.65 * alto]), (i, _x, _y, a) => mezcla(i, [84, 74, 60], 1, 0.48 * a));
    poligono(techo, (i, x, y, a) => {
      const u = (x - c[0]) * cs + (y - c[1]) * sn, t = -(x - c[0]) * sn + (y - c[1]) * cs;
      mezcla(i, calamina[casa.tono], (t < 0 ? 0.86 : 1.09) + 0.06 * Math.cos(u * 7) * clamp(0.5 / px), a);
    });
  }
  for (const c of valle.postes) {
    if (px > 5) break;
    const largo = 6, ang = -0.88, sombra = recta([c[0] + 1.91, c[1] - 2.31], largo, 0.35, ang);
    poligono(sombra, (i, _x, _y, a) => mezcla(i, [91, 76, 60], 1, a * 0.62));
    poligono(recta(c, 2.4, 0.42, 0.53), (i, _x, _y, a) => mezcla(i, cal, 1, a));
  }
  // Cada huarango da sombra al SE; el perímetro de su copa se descompone en lóbulos
  // y la parte iluminada mira al NO. Las matas usan esta misma silueta a escala baja.
  for (const { c: [cx, cy], radio: r, alto, tono } of valle.arboles) {
    if (r < px * 0.24) continue;
    const sx = alto * 0.43, sy = -alto * 0.6, ext = r * 1.35 + px / 2, inv = 1 / r;
    caja(cx - ext, cy + sy - ext, cx + sx + ext, cy + ext, (i, x, y) => {
      const u = (x - cx) * inv, t = (y - cy) * inv;
      const us = u - sx * inv, ts = t - sy * inv;
      const sombraRota = veta(us * 4.5 + tono, ts * 4.5 + cx % 31);
      const sombra = clamp((0.84 + sombraRota * 0.37 - Math.hypot(us, ts * 1.23)) * r / (px + 0.58) + 0.5);
      if (sombra) mezcla(i, [57, 58, 39], 1, sombra * (0.44 + 0.24 * sombraRota));
      const dist = Math.hypot(u, t * 1.13);
      if (dist > 1.35 + px / r / 2) return;
      const mata = veta(u * 3.2 + tono, t * 3.2 + cx % 31);
      const ramas = veta(u * 9.1 + cy % 23, t * 9.1 + tono);
      const hojas = veta(x / 0.29, y / 0.29);
      const a = clamp((0.88 + 0.52 * mata + 0.26 * ramas + 0.13 * hojas - dist) * r / (px + 0.1) + 0.5);
      const luz = 0.99 + 0.19 * (t - u) + 0.58 * mata + 0.47 * ramas + 0.27 * hojas;
      if (a) mezcla(i, copas[tono], luz, a);
    });
  }
}
