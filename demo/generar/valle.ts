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
  // Dos cauces estacionales en la pampa, cada uno con matas ralas en sus márgenes.
  for (const s0 of [-620, 530]) {
    const cauce = (d: number) => s0 + 0.22 * d + 19 * Math.sin(d / 65) + 7 * Math.sin(d / 21);
    const eje: XY[] = [];
    for (let d = -180; d <= 1600; d += 8) eje.push(punto(cauce(d), d));
    caminos.unshift({ tipo: "cauce", eje });
    for (let d = -165; d < 1500; d += 3 + azar() * 8) {
      const c = punto(cauce(d) + 4 + (azar() - 0.5) * 15, d);
      plantar(c, 0.6 + azar() * 1.1, 0.8 + azar() * 0.8);
    }
  }
  // Una trocha bordea la plataforma; otra alcanza los fundos desde el lado del cerro.
  trazar("trocha", -920, 1190, 16, s => 287 + 16 * Math.sin(s / 86) + 0.00016 * (s + 110) ** 2);
  caminos.push({
    tipo: "trocha", eje: [punto(cruce, borde(cruce)), punto(-548, -70), punto(-565, 56),
    punto(-619, 173), punto(-661, 242), punto(-796, 338), punto(-920, 287 + 16 * Math.sin(-920 / 86) + 0.00016 * 810 ** 2)]
  });
  caminos.push({
    tipo: "trocha", eje: [punto(1190, 287 + 16 * Math.sin(1190 / 86) + 0.00016 * 1300 ** 2),
    punto(1280, 482), punto(1309, 353), punto(1275, 185), punto(1290, 42), punto(1354, -62), punto(1370, borde(1370))]
  });
  // Huarangos de la acequia vieja en la explanada del ingreso.
  for (let i = 0; i < 19; i++) {
    const t = 0.18 + azar() * 0.77, k = Math.floor(t * 32);
    const c = acceso[k];
    plantar([c[0] + 10 + azar() * 4, c[1] - 12 - azar() * 5], 2.6 + azar() * 2.2, 4.5 + azar() * 2.8);
  }
  for (let i = 0; i < 110; i++) {
    const s = -1180 + azar() * 2510, d = 255 + azar() * 650;
    plantar(punto(s, d), 1.7 + azar() * 3.4, 3.2 + azar() * 4.5);
  }
  return { campos, caminos, arboles, galpones, postes, patios, estanque };
}
export type Valle = ReturnType<typeof crearValle>;
