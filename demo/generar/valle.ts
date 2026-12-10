// Planta ficticia del valle. Todo se expresa en metros este/norte desde el centro del plano.
// La semilla y el trazado se comparten entre el horno de teselas, el hilo de detalle y la maqueta.
export type XY = [number, number];
export interface OrigenValle { rumbo: number; portico: XY }
export interface Campo { puntos: XY[]; cultivo: number; semilla: number; paso: number; angulo: number }
type Via = "asfalto" | "acceso" | "trocha" | "canal" | "cauce";
export interface Camino { tipo: Via; eje: XY[] }
export interface Arbol { c: XY; radio: number; alto: number; tono: number }
export interface Galpon { c: XY; angulo: number; largo: number; ancho: number; alto: number; tono: number }
export const follaje = ["#5e6942", "#696f47", "#5c704b", "#73774b", "#6f7950"];
export const techos = ["#ad8267", "#a9aa9d", "#c3b798", "#998e80"];
/** Azoteas de los barrios vecinos: concreto, ladrillo, teja, pintadas de blanco o de color */
export const azoteas = ["#b9b4aa", "#a7a39b", "#c9c3b6", "#b0705a", "#c48a6b", "#dcd6c9", "#9fb2b6", "#c6a97f"];
export interface Manzana { puntos: XY[]; interior: XY[]; calle: XY[]; tipo: "casas" | "parque" | "colegio" | "mercado"; losa?: XY[]; laguna?: XY[] }
export interface Casa { c: XY; angulo: number; largo: number; ancho: number; alto: number; tono: number; tanque: boolean }
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export function recta(c: XY, largo: number, ancho: number, angulo: number): XY[] {
  const cos = Math.cos(angulo), sen = Math.sin(angulo);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) =>
    [c[0] + u * largo / 2 * cos - v * ancho / 2 * sen, c[1] + u * largo / 2 * sen + v * ancho / 2 * cos]);
}
export function crearValle(origen: OrigenValle) {
  let estado = 46527;
  const azar = () => ((estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const r = origen.rumbo * Math.PI / 180, sn = Math.sin(r), cs = Math.cos(r);
  // s recorre el valle de sur a norte; d mide distancia transversal, positiva hacia el desierto.
  const punto = (s: number, d: number): XY => [s * sn + d * cs, s * cs - d * sn];
  const borde = (s: number) => -331 + 43 * Math.sin(s / 270 + 0.7) + 115 * Math.exp(-((s + 740) ** 2) / 57000) + 107 * Math.sin(s / 1600);
  const campos: Campo[] = [], caminos: Camino[] = [], arboles: Arbol[] = [], galpones: Galpon[] = [];
  const postes: XY[] = [], patios: XY[][] = [];
  const plantar = (c: XY, radio: number, alto: number) =>
    arboles.push({ c, radio, alto, tono: Math.floor(azar() * follaje.length) });
  const trazar = (tipo: Via, desde: number, hasta: number, paso: number, ancho: (s: number) => number) => {
    const n = Math.ceil((hasta - desde) / paso);
    const eje = Array.from({ length: n + 1 }, (_, i) => {
      const s = desde + (hasta - desde) * i / n;
      return punto(s, ancho(s));
    });
    caminos.push({ tipo, eje });
  };
  // Las franjas de cultivo se reparten el agua por gravedad. Cada ramal tiene su propia
  // división de fundos y cabeceras de tierra para que giren los vehículos entre hileras.
  const lindes = [0, 118, 293, 489, 784, 1060];
  const linde = (s: number, j: number) => borde(s) - 24 - lindes[j] - (j ? 26 * Math.sin(s / 330 + j) : 0);
  for (let j = 0; j < lindes.length - 1; j++) {
    const fin = 1970 + azar() * 650, inicio = -2450 + azar() * 440;
    trazar(j % 2 ? "trocha" : "canal", inicio, fin, 32, s => linde(s, j));
    for (let s = inicio; s < fin - 70;) {
      const largo = Math.min(fin - s, 77 + azar() * 177);
      const a = s + 4, b = s + largo - 4, sesgo = 37 * Math.sin(s / 300 + j);
      const izquierda = (t: number) => linde(t, j + 1) + 3.5;
      const derecha = (t: number) => linde(t, j) - 4.5;
      // Muestrear las dos orillas conserva curvas suaves aun en las parcelas largas.
      const pts: XY[] = [];
      for (let k = 0; k <= 4; k++) { const t = a + (b - a) * k / 4; pts.push(punto(t, derecha(t))); }
      for (let k = 4; k >= 0; k--) {
        const t = a + (b - a) * k / 4;
        const desplazado = t + 37 * Math.sin(t / 300 + j);
        pts.push(punto(desplazado, izquierda(desplazado)));
      }
      const semilla = azar() * 80, cultivo = Math.floor(azar() * 7);
      if (azar() > 0.07) campos.push({
        puntos: pts, cultivo, semilla, paso: cultivo === 5 ? 6.3 : 1.5 + azar() * 2.3,
        angulo: Math.PI / 2 - r + (j % 2 ? 0.12 : 1.41) + 0.13 * Math.sin(s / 570 + j)
      });
      if (azar() < 0.48) {
        caminos.push({ tipo: "trocha", eje: [punto(s, linde(s, j)), punto(s + sesgo, linde(s + sesgo, j + 1))] });
      }
      if (azar() < 0.56) {
        for (let t = a + 7; t < b; t += 9 + azar() * 9) plantar(punto(t, derecha(t) + 2 + azar() * 1.8), 2 + azar() * 2.1, 5 + azar() * 3);
      }
      s += largo;
    }
  }
  trazar("asfalto", -15500, 15500, 40, borde);
  for (let s = -2900; s < 3100; s += 49) postes.push(punto(s, borde(s) + 8.3));
  for (let s = -2600; s < 2300; s += 19 + azar() * 35) {
    if (Math.sin(s / 155) > -0.4) plantar(punto(s, borde(s) - 9 - azar() * 4), 2.5 + azar() * 2.6, 5.2 + azar() * 3);
  }
  // Un ramal pasa bajo la carretera y riega pequeños fundos en el abanico sur.
  const ramal = (s: number) => borde(s) + 114 + 34 * Math.cos((s + 650) / 177);
  trazar("canal", -1020, -556, 16, ramal);
  caminos.push({ tipo: "canal", eje: [punto(-556, linde(-556, 0)), punto(-556, ramal(-556))] });
  for (const [a, b, cultivo] of [[-1010, -890, 3], [-884, -769, 2], [-762, -668, 5], [-661, -571, 1]]) {
    campos.push({
      puntos: [punto(a, borde(a) + 18), punto(b, borde(b) + 18), punto(b - 3, ramal(b) - 4), punto(a - 6, ramal(a) - 4)],
      cultivo, semilla: azar() * 80, paso: cultivo === 5 ? 6.3 : 2.4, angulo: Math.PI / 2 - r + 0.35
    });
    for (let t = a + 4; t < b; t += 12 + azar() * 8) plantar(punto(t, ramal(t) + 2), 2 + azar() * 1.6, 5 + azar() * 2);
  }
  const sg = origen.portico[0] * sn + origen.portico[1] * cs;
  const dg = origen.portico[0] * cs - origen.portico[1] * sn;
  const cruce = sg - 170;
  // Curva de llegada, con el último tramo tangente a la alameda en el pórtico.
  const acceso: XY[] = [];
  for (let i = 0; i <= 32; i++) {
    const t = i / 32, q = 1 - t;
    acceso.push(punto(q ** 3 * cruce + 3 * q * q * t * (cruce - 15) + 3 * q * t * t * (sg - 115) + t ** 3 * sg,
      q ** 3 * borde(cruce) + 3 * q * q * t * (borde(cruce) + 104) + (3 * q * t * t + t ** 3) * dg));
  }
  caminos.push({ tipo: "acceso", eje: acceso });
  for (const s of [-1710, -660, 105, 680, 1620]) {
    const d = linde(s, 0) - 13, c = punto(s, d), angulo = Math.PI / 2 - r + 0.11;
    patios.push(recta(c, 42, 28, angulo));
    galpones.push({ c, angulo, largo: 17 + azar() * 7, ancho: 8 + azar() * 3, alto: 3.7, tono: Math.floor(azar() * 4) });
    const caseta = punto(s + 13, d - 6);
    galpones.push({ c: caseta, angulo: angulo + Math.PI / 2, largo: 8, ancho: 5, alto: 2.9, tono: 1 });
    caminos.push({ tipo: "trocha", eje: [punto(s - 13, d), punto(s - 21, borde(s - 21))] });
  }
  const toma = 247;
  const estanque = recta(punto(toma, linde(toma, 0) - 27), 54, 33, Math.PI / 2 - r - 0.12);
  caminos.push({ tipo: "canal", eje: [punto(toma, linde(toma, 0)), punto(toma, linde(toma, 0) - 27)] });
  // Barrios vecinos: el proyecto queda en el borde de una ciudad que crece. Manzanas alineadas con el
  // proyecto, de lotes de 8 m de frente con casas de 1 a 3 pisos (azoteas variadas y su tanque de agua),
  // calles de 12 m y avenidas de 30 m con berma arbolada; cada tanto un parque, y además un colegio y un
  // mercado. Hacia afuera la ciudad se ralea: más lotes vacíos y manzanas que todavía no existen.
  const eje = Math.PI / 2 - r;
  const zonas = [[-1700, -560, -480, 860], [-600, -430, 60, 860], [420, 1700, -480, 860], [-600, 420, 320, 860]];
  const filas: number[][] = [], columnas: number[][] = [];
  for (let d = -478, k = 0; d < 860; k++) { const g = k % 4 === 3 ? 30 : 12; filas.push([d, d + 46, g]); d += 46 + g; }
  for (let s = -1676, k = 0; s < 1700; k++) { const g = k % 5 === 4 ? 30 : 12; columnas.push([s, s + 96, g]); s += 96 + g; }
  const dentro = (sa: number, sb: number, da: number, db: number) =>
    zonas.some(([s0, s1, d0, d1]) => sa >= s0 && sb <= s1 && da >= d0 && db <= d1) &&
    [sa, (sa + sb) / 2, sb].every(s => da > borde(s) + 24);
  const rect = (sa: number, sb: number, da: number, db: number): XY[] =>
    recta(punto((sa + sb) / 2, (da + db) / 2), sb - sa, db - da, eje);
  const elegidas = new Map<string, { sa: number; sb: number; da: number; db: number; i: number; j: number; ralo: number }>();
  columnas.forEach(([sa, sb], i) => filas.forEach(([da, db], j) => {
    if (!dentro(sa, sb, da, db)) return;
    const ralo = clamp01((Math.hypot((sa + sb) / 2, (da + db) / 2) - 1100) / 650);
    if (azar() < ralo * 0.8) return;
    elegidas.set(`${i},${j}`, { sa, sb, da, db, i, j, ralo });
  }));
  const cercana = (s: number, d: number) => [...elegidas.values()].reduce((a, b) =>
    Math.hypot((b.sa + b.sb) / 2 - s, (b.da + b.db) / 2 - d) < Math.hypot((a.sa + a.sb) / 2 - s, (a.da + a.db) / 2 - d) ? b : a);
  const colegio = cercana(-860, 160), mercado = cercana(700, -150), plazuela = cercana(-80, 560);
  const manzanas: Manzana[] = [], casas: Casa[] = [], bermas: XY[][][] = [];
  for (const m of elegidas.values()) {
    const { sa, sb, da, db, i, j, ralo } = m;
    const tipo = m === colegio ? "colegio" : m === mercado ? "mercado" : m === plazuela || azar() < 0.07 ? "parque" : "casas";
    const manzana: Manzana = { puntos: rect(sa, sb, da, db), interior: rect(sa + 2, sb - 2, da + 2, db - 2), calle: rect(sa - 7, sb + 7, da - 7, db + 7), tipo };
    manzanas.push(manzana);
    // Avenida al lado: berma central con árboles, solo si hay manzana enfrente.
    if (filas[j][2] === 30 && elegidas.has(`${i},${j + 1}`)) {
      bermas.push([rect(sa - 3, sb + 3, db + 7.5, db + 22.5), rect(sa - 2.6, sb + 2.6, db + 8, db + 22), rect(sa - 7, sb + columnas[i][2], db, db + 30)]);
      for (let s = sa; s <= sb; s += 10 + azar() * 4) plantar(punto(s, db + 15 + (azar() - 0.5) * 3), 2.4 + azar() * 1.8, 5.5 + azar() * 3);
    }
    if (columnas[i][2] === 30 && elegidas.has(`${i + 1},${j}`)) {
      bermas.push([rect(sb + 7.5, sb + 22.5, da - 3, db + 3), rect(sb + 8, sb + 22, da - 2.6, db + 2.6), rect(sb, sb + 30, da - 7, db + filas[j][2])]);
      for (let d = da; d <= db; d += 10 + azar() * 4) plantar(punto(sb + 15 + (azar() - 0.5) * 3, d), 2.4 + azar() * 1.8, 5.5 + azar() * 3);
    }
    if (m === plazuela) {
      // La laguna del parque vecino, con su orilla irregular y árboles alrededor.
      const cs0 = (sa + sb) / 2, cd0 = (da + db) / 2;
      manzana.laguna = Array.from({ length: 40 }, (_, n) => {
        const t = n / 40 * 2 * Math.PI, k = 1 + 0.08 * Math.sin(3 * t + 1) + 0.05 * Math.sin(5 * t);
        return punto(cs0 + Math.cos(t) * 33 * k, cd0 + Math.sin(t) * 13 * k);
      });
      for (let n = 0; n < 26; n++) {
        const t = n / 26 * 2 * Math.PI + azar() * 0.2;
        plantar(punto(cs0 + Math.cos(t) * (40 + azar() * 4), cd0 + Math.sin(t) * (18 + azar() * 2)), 2.2 + azar() * 2, 5 + azar() * 4);
      }
      continue;
    }
    if (tipo === "parque") {
      for (let n = 0; n < 22; n++) plantar(punto(sa + 5 + azar() * (sb - sa - 10), da + 5 + azar() * (db - da - 10)), 2.2 + azar() * 2.6, 5 + azar() * 4);
      continue;
    }
    if (tipo === "colegio") {
      casas.push({ c: punto((sa + sb) / 2, da + 9), angulo: eje, largo: 76, ancho: 10, alto: 7.4, tono: 5, tanque: false });
      casas.push({ c: punto(sa + 11, (da + db) / 2 + 6), angulo: eje, largo: 12, ancho: 20, alto: 7.4, tono: 5, tanque: false });
      manzana.losa = rect((sa + sb) / 2 - 10, (sa + sb) / 2 + 22, da + 19, da + 37);
      continue;
    }
    if (tipo === "mercado") {
      casas.push({ c: punto((sa + sb) / 2 - 8, (da + db) / 2), angulo: eje, largo: 70, ancho: 36, alto: 6.5, tono: 1, tanque: false });
      continue;
    }
    const vacio = 0.05 + 0.4 * ralo, frente = (sb - sa - 4) / 11;
    for (const [frenteD, lado] of [[da + 2, 1], [db - 2, -1]] as const) {
      for (let n = 0; n < 11; n++) {
        if (azar() < vacio) continue;
        const retiro = azar() < 0.3 ? 1.2 + azar() * 2 : 0, fondo = Math.min(11 + azar() * 8, 21 - retiro);
        const pisos = azar() < 0.3 ? 1 : azar() < 0.7 ? 2 : 3;
        casas.push({
          c: punto(sa + 2 + (n + 0.5) * frente, frenteD + lado * (retiro + fondo / 2)), angulo: eje,
          largo: frente - 0.35, ancho: fondo, alto: 2.7 * pisos + 0.5, tono: Math.floor(azar() * azoteas.length), tanque: azar() < 0.6,
        });
      }
      if (azar() < 0.22) for (let s = sa + 6; s < sb - 4; s += 14 + azar() * 6)
        plantar(punto(s, frenteD - lado * 0.6), 1.6 + azar() * 1.2, 4 + azar() * 2);
    }
  }
  // Huarangos de la acequia vieja en la explanada del ingreso.
  for (let i = 0; i < 19; i++) {
    const t = 0.18 + azar() * 0.77, k = Math.floor(t * 32);
    const c = acceso[k];
    plantar([c[0] + 10 + azar() * 4, c[1] - 12 - azar() * 5], 2.6 + azar() * 2.2, 4.5 + azar() * 2.8);
  }
  return { campos, caminos, arboles, galpones, postes, patios, estanque, manzanas, casas, bermas };
}
export type Valle = ReturnType<typeof crearValle>;
