// El masterplan ficticio de "Verdal Inmobiliaria", en metros locales y sin geografía.
//
// Ejes: `u` a lo largo del proyecto (del pórtico, u = -350, hacia el mirador, u = +350) y `w` a lo ancho
// (de -240 a +240, a la derecha de quien entra). La conversión a [lng, lat] la hace generar.mjs con el centro
// y el rumbo de demo/lugar.json, así el mismo plano se puede mover a otro lugar sin cambiar nada aquí.
//
// Forma (videos 1 y 3): una avenida de ingreso con pórtico y alameda de palmeras, una plaza central con óvalo,
// manzanas regulares de dos filas de lotes, calles cada banda, parques, un club cerca del ingreso y un mirador
// al fondo, todo dentro de una franja verde perimetral. Dos etapas: la 1 (del ingreso a la plaza) y la 2.

import { azar } from './azar.mjs';
import { areaFirmada } from './geo.mjs';

export const LARGO = 700;
export const ANCHO = 480;
const FRANJA = 40;       // franja verde perimetral (huarangos, molles y un sendero)
const PERIMETRAL = 12;   // vía perimetral
const CALLE = 12;        // calles locales: 2 m de vereda + 8 m de pista + 2 m de vereda
const VEREDA = 2;
const OCHAVO = 3;        // corte de esquina de los lotes y manzanas
const U = LARGO / 2 - FRANJA - PERIMETRAL;   // 316: borde interior en u
const W = ANCHO / 2 - FRANJA - PERIMETRAL;   // 206: borde interior en w
const AV1 = 13;          // media avenida de ingreso (26 m: dos pistas de 7 m y una alameda de 12 m)
const AV2 = 7;           // media avenida de la etapa 2 (14 m)
const LS = [94, 106];    // calles longitudinales a ±100 (12 m)

const columnas = etapa => {
  const av = etapa === 'S1' ? AV1 : AV2;
  return [[-W, -LS[1]], [-LS[0], -av], [av, LS[0]], [LS[1], W]];
};

// Tipos de lote (frente × fondo) y su frente en esquina.
const T = {
  amplio: { frente: 9.5, fondo: 21, esquina: 10 },   // ~200 m²
  grande: { frente: 9, fondo: 20, esquina: 11 },     // 180 m²
  medio: { frente: 8, fondo: 18, esquina: 10.5 },    // 144 m²
  estandar: { frente: 8, fondo: 16, esquina: 10 },   // 128 m²
  compacto: { frente: 6.5, fondo: 14.5, esquina: 9 }, // ~93 m²
};

// Bandas desde el ingreso. Cada celda ocupa una o más columnas (0..3); entre bandas hay una calle local.
const BANDAS = [
  { etapa: 'S1', calle: 'Calle Los Cedros', celdas: [
    { cols: [0, 1], area: 'club' }, { cols: [2], mz: T.amplio }, { cols: [3], area: 'deportes' }] },
  { etapa: 'S1', calle: 'Calle Los Laureles', celdas: [
    { cols: [0], mz: T.grande }, { cols: [1], mz: T.grande }, { cols: [2], mz: T.grande }, { cols: [3], mz: T.grande }] },
  { etapa: 'S1', calle: 'Calle Las Acacias', celdas: [
    { cols: [0], mz: T.medio }, { cols: [1], mz: T.medio }, { cols: [2], parque: 'parque-los-ficus' }, { cols: [3], mz: T.medio }] },
  { etapa: 'S1', calle: 'Calle Los Sauces', celdas: [
    { cols: [0], mz: T.compacto }, { cols: [1], mz: T.compacto }, { cols: [2], mz: T.compacto }, { cols: [3], parque: 'parque-el-sol' }] },
  { etapa: 'S1', calle: 'Calle Las Magnolias', plaza: true, celdas: [
    { cols: [0], area: 'comercio', fondo: 84 }, { cols: [1, 2], plaza: true, fondo: 84 }, { cols: [3], area: 'educacion', fondo: 84 }] },
  { etapa: 'S2', calle: 'Calle Los Tilos', celdas: [
    { cols: [0], mz: T.medio }, { cols: [1], mz: T.medio }, { cols: [2], mz: T.medio }, { cols: [3], mz: T.medio }] },
  { etapa: 'S2', calle: 'Calle Las Retamas', celdas: [
    { cols: [0], mz: T.grande }, { cols: [1], mz: T.grande }, { cols: [2], mz: T.grande }, { cols: [3], mz: T.grande }] },
  { etapa: 'S2', calle: 'Calle Los Arces', celdas: [
    { cols: [0], mz: T.amplio }, { cols: [1], mz: T.amplio }, { cols: [2], mz: T.amplio }, { cols: [3], mz: T.amplio }] },
  // El parque grande llega hasta 40 m antes del fondo; el resto es el mirador.
  { etapa: 'S2', calle: 'Calle El Mirador', dejar: 40, celdas: [{ cols: [0, 1, 2, 3], parque: 'parque-las-jacarandas' }] },
  { etapa: 'S2', mirador: true, celdas: [{ cols: [0, 1, 2, 3], area: 'mirador' }] },
];

const NOMBRES = {
  'parque-los-ficus': 'Parque Los Ficus',
  'parque-las-jacarandas': 'Parque Las Jacarandas',
  'parque-el-sol': 'Parque El Sol',
  'alameda-verdal': 'Alameda Verdal',
  club: 'Club Verdal',
  comercio: 'Zona comercial',
  educacion: 'Área de educación',
  deportes: 'Zona deportiva',
  mirador: 'Mirador de los cerros',
};

// Letras de manzana: sin I, O ni Ñ para que no se confundan con números.
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

const rect = (u0, u1, w0, w1) => [[u0, w1], [u0, w0], [u1, w0], [u1, w1]];

/** Rectángulo con las esquinas cortadas (ochavo), en orden horario sobre el mapa (x = w, y = u). */
function ochavado(u0, u1, w0, w1, c = OCHAVO) {
  return [[u0, w1 - c], [u0, w0 + c], [u0 + c, w0], [u1 - c, w0], [u1, w0 + c], [u1, w1 - c], [u1 - c, w1], [u0 + c, w1]];
}

function elipse(cu, cw, ru, rw, n = 72) {
  // Horario sobre el mapa: el ángulo baja.
  return Array.from({ length: n }, (_, i) => {
    const a = -2 * Math.PI * i / n;
    return [cu + ru * Math.sin(a), cw + rw * Math.cos(a)];
  });
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const r2 = x => Math.round(x * 100) / 100;

export function masterplan() {
  const rnd = azar(20261209);
  const manzanas = [], lotes = [], calles = [], veredas = [], parques = [], areas = [], arboles = [];
  const celdasVerdes = [];   // para saber qué lote mira a un parque: [u0, u1, w0, w1]
  let letra = 0;
  let u = -U;
  let plaza = null, corte = null;
  const bordes = [];         // [u0, u1, etapa] de cada banda

  // Primero las bandas: posición de cada una.
  for (const banda of BANDAS) {
    const fondos = banda.celdas.map(c => c.mz ? 2 * c.mz.fondo
      : c.mzs ? c.mzs.reduce((s, t) => s + 2 * t.fondo, 0) + CALLE * (c.mzs.length - 1)
        : c.fondo ?? 0);
    const alto = banda.mirador ? U - u : banda.dejar ? U - banda.dejar - CALLE - u : Math.max(...fondos);
    banda.u0 = u;
    banda.u1 = u + alto;
    bordes.push([banda.u0, banda.u1, banda.etapa]);
    u = banda.u1 + CALLE;
  }

  const verde = (u0, u1, w0, w1) => celdasVerdes.push([u0, u1, w0, w1]);
  const esVerde = (pu, pw) => celdasVerdes.some(([u0, u1, w0, w1]) => pu > u0 && pu < u1 && pw > w0 && pw < w1);

  for (const [i, banda] of BANDAS.entries()) {
    const cols = columnas(banda.etapa);
    for (const celda of banda.celdas) {
      const w0 = cols[celda.cols[0]][0];
      const w1 = cols[celda.cols.at(-1)][1];
      const { u0, u1 } = banda;
      if (celda.parque) {
        parques.push({ id: celda.parque, nombre: NOMBRES[celda.parque], poly: rect(u0, u1, w0, w1) });
        verde(u0, u1, w0, w1);
      } else if (celda.area) {
        areas.push({ id: celda.area, nombre: NOMBRES[celda.area], tipo: celda.area, poly: rect(u0, u1, w0, w1) });
        if (celda.area === 'mirador') verde(u0, u1, w0, w1);
      } else if (celda.plaza) {
        const cu = (u0 + u1) / 2, cw = (w0 + w1) / 2;
        plaza = { poly: rect(u0, u1, w0, w1), ovalo: elipse(cu, cw, 26, 38), c: [cu, cw] };
        verde(u0, u1, w0, w1);
      }
    }
  }
  // La alameda de la avenida de ingreso también es verde (los lotes de esquina la miran).
  const plazaBanda = BANDAS.find(b => b.plaza);
  const finAvenida = plazaBanda.u0 - CALLE;
  verde(-LARGO / 2, finAvenida, -AV1 + 7, AV1 - 7);
  parques.push({ id: 'alameda-verdal', nombre: NOMBRES['alameda-verdal'],
    poly: rect(-LARGO / 2 + FRANJA, finAvenida, -AV1 + 7, AV1 - 7) });

  const nombreCalleAbajo = i => i === 0 ? 'Av. Perimetral' : BANDAS[i - 1].calle;
  const nombreCalleArriba = i => BANDAS[i].calle;

  for (const [i, banda] of BANDAS.entries()) {
    const cols = columnas(banda.etapa);
    for (const celda of banda.celdas) {
      const tipos = celda.mz ? [celda.mz] : celda.mzs ?? [];
      let base = banda.u0;
      for (const [k, tipo] of tipos.entries()) {
        const [w0, w1] = cols[celda.cols[0]];
        const u0 = base, u1 = base + 2 * tipo.fondo;
        base = u1 + CALLE;
        const abajo = k === 0 ? nombreCalleAbajo(i) : celda.pasaje;
        const arriba = k === tipos.length - 1 ? nombreCalleArriba(i) : celda.pasaje;
        const id = LETRAS[letra++];
        const mz = { id, sector: banda.etapa, poly: ochavado(u0, u1, w0, w1), etiqueta: [(u0 + u1) / 2, (w0 + w1) / 2] };
        manzanas.push(mz);
        veredas.push(ochavado(u0 - VEREDA, u1 + VEREDA, w0 - VEREDA, w1 + VEREDA, OCHAVO + VEREDA * 0.8));
        const avenidaLado = Math.abs(w0) <= AV1 + 0.1 || Math.abs(w1) <= AV1 + 0.1;
        lotes.push(...lotizar({ mz, u0, u1, w0, w1, tipo, abajo, arriba, esVerde, avenidaLado }));
      }
    }
  }

  // Calles: perimetral, avenidas, longitudinales y transversales (ejes con su ancho).
  const P = U + PERIMETRAL / 2, Q = W + PERIMETRAL / 2;
  calles.push({ nombre: 'Av. Perimetral', eje: [[-P, -Q], [P, -Q], [P, Q], [-P, Q], [-P, -Q]], ancho_m: PERIMETRAL });
  calles.push({ nombre: 'Av. Verdal', eje: [[-LARGO / 2, 0], [finAvenida + CALLE / 2, 0]], ancho_m: 2 * AV1 });
  const inicioDunas = plazaBanda.u1 + CALLE / 2;
  const parqueDunas = BANDAS.find(b => b.celdas.some(c => c.parque === 'parque-las-jacarandas'));
  calles.push({ nombre: 'Av. Los Jardines', eje: [[inicioDunas, 0], [parqueDunas.u0 - CALLE / 2, 0]], ancho_m: 2 * AV2 });
  // Las longitudinales llegan hasta la primera banda que ocupa todo el ancho (la zona deportiva).
  const fondoBanda = BANDAS.find(b => b.celdas.some(c => c.cols.length === 4));
  const ls = (LS[0] + LS[1]) / 2;
  calles.push({ nombre: 'Calle Los Fresnos', eje: [[BANDAS[0].u1 + CALLE / 2, -ls], [fondoBanda.u0 - CALLE / 2, -ls]], ancho_m: CALLE });
  calles.push({ nombre: 'Calle Los Ceibos', eje: [[-P, ls], [fondoBanda.u0 - CALLE / 2, ls]], ancho_m: CALLE });
  for (const banda of BANDAS) {
    if (banda.mirador) continue;
    const uc = banda.u1 + CALLE / 2;
    calles.push({ nombre: banda.calle, eje: [[uc, -Q], [uc, Q]], ancho_m: CALLE });
  }
  for (const banda of BANDAS) {
    for (const celda of banda.celdas.filter(c => c.pasaje)) {
      const [w0, w1] = columnas(banda.etapa)[celda.cols[0]];
      const uc = banda.u0 + 2 * celda.mzs[0].fondo + CALLE / 2;
      const lado = w0 < 0 ? [[uc, -Q], [uc, -ls]] : [[uc, ls], [uc, Q]];
      calles.push({ nombre: celda.pasaje, eje: lado, ancho_m: CALLE });
    }
  }

  // Etapas: cortan el proyecto a la mitad de la calle que sigue a la plaza.
  corte = plazaBanda.u1 + CALLE / 2;
  const L = LARGO / 2, A = ANCHO / 2;
  const etapas = [
    { id: 'S1', nombre: 'Etapa 1', poly: rect(-L, corte, -A, A) },
    { id: 'S2', nombre: 'Etapa 2', poly: rect(corte, L, -A, A) },
  ];
  const limite = ochavado(-L, L, -A, A, 18);

  // Árboles [u, w, alto, tipo].
  const arbol = (pu, pw, alto, tipo) => arboles.push([pu, pw, r2(alto), tipo]);
  // Franja perimetral: dos hileras alternando huarango y molle.
  for (const d of [FRANJA * 0.3, FRANJA * 0.72]) {
    const paso = 15;
    const borde = [[-L + d, -A + d], [L - d, -A + d], [L - d, A - d], [-L + d, A - d]];
    for (let k = 0; k < 4; k++) {
      const a = borde[k], b = borde[(k + 1) % 4];
      const n = Math.floor(dist(a, b) / paso);
      for (let j = 0; j < n; j++) {
        const t = (j + (d > 10 ? 0.5 : 0)) / n;
        const pu = a[0] + (b[0] - a[0]) * t, pw = a[1] + (b[1] - a[1]) * t;
        if (Math.abs(pw) < AV1 + 4 && pu < 0) continue;   // el ingreso queda despejado
        arbol(pu + (rnd() - 0.5) * 2, pw + (rnd() - 0.5) * 2, 5 + rnd() * 3, rnd() < 0.55 ? 'huarango' : 'molle');
      }
    }
  }
  // Alameda: dos hileras de palmeras cada 10 m.
  for (let pu = -L + FRANJA + 4; pu < finAvenida - 2; pu += 10) {
    for (const pw of [-3.5, 3.5]) arbol(pu, pw, 9 + rnd() * 2.5, 'palmera');
  }
  // Plaza: palmeras alrededor del óvalo y molles en las esquinas.
  if (plaza) {
    const [cu, cw] = plaza.c;
    for (let k = 0; k < 20; k++) {
      const a = 2 * Math.PI * k / 20;
      arbol(cu + 34 * Math.sin(a), cw + 47 * Math.cos(a), 10 + rnd() * 2, 'palmera');
    }
    const [[u0, w1], , [u1, w0]] = plaza.poly;
    for (const [pu, pw] of [[u0, w0], [u0, w1], [u1, w0], [u1, w1]]) {
      for (let k = 0; k < 6; k++) {
        arbol(pu + Math.sign(cu - pu) * (5 + rnd() * 10), pw + Math.sign(cw - pw) * (5 + rnd() * 14), 5 + rnd() * 2, 'molle');
      }
    }
  }
  // Parques: rejilla con algo de desorden y un claro al centro (juegos, bancas).
  for (const p of parques.filter(p => p.id.startsWith('parque-'))) {
    const [[u0, w1], , [u1, w0]] = p.poly;
    const cu = (u0 + u1) / 2, cw = (w0 + w1) / 2;
    for (let pu = u0 + 4; pu < u1 - 3; pu += 8) {
      for (let pw = w0 + 4; pw < w1 - 3; pw += 9) {
        if (Math.abs(pu - cu) < 9 && Math.abs(pw - cw) < 14) continue;
        if (rnd() < 0.25) continue;
        arbol(pu + (rnd() - 0.5) * 4, pw + (rnd() - 0.5) * 4, 4 + rnd() * 3.5, rnd() < 0.5 ? 'molle' : 'huarango');
      }
    }
  }
  // Club y mirador: palmeras en el borde del club, huarangos sueltos en el mirador.
  for (const a of areas) {
    const [[u0, w1], , [u1, w0]] = a.poly;
    if (a.id === 'club') {
      for (let pw = w0 + 6; pw < w1 - 4; pw += 12) for (const pu of [u0 + 3, u1 - 3]) arbol(pu, pw, 8 + rnd() * 3, 'palmera');
    } else if (a.id === 'mirador') {
      for (let k = 0; k < 30; k++) {
        const pu = u0 + 6 + rnd() * (u1 - u0 - 12), pw = w0 + 6 + rnd() * (w1 - w0 - 12);
        if (Math.abs(pw) < 30 && pu > u1 - 30) continue;   // la terraza del mirador queda despejada
        arbol(pu, pw, 4 + rnd() * 4, rnd() < 0.7 ? 'huarango' : 'molle');
      }
    }
  }
  // Calles transversales: un molle cada 24 m en las veredas.
  for (const c of calles.filter(c => c.nombre.startsWith('Calle ') && c.eje[0][0] === c.eje[1][0])) {
    const [[uc, a], [, b]] = c.eje;
    for (let pw = a + 10; pw < b - 10; pw += 24) {
      if (Math.abs(pw) < AV1 + 3 || Math.abs(Math.abs(pw) - ls) < 9) continue;
      arbol(uc + (rnd() < 0.5 ? -1 : 1) * (CALLE / 2 - 0.8), pw, 3.5 + rnd() * 1.5, 'molle');
    }
  }

  const mirador = areas.find(a => a.id === 'mirador');
  const club = areas.find(a => a.id === 'club');
  const centroDe = poly => [poly.reduce((s, p) => s + p[0], 0) / poly.length, poly.reduce((s, p) => s + p[1], 0) / poly.length];
  const lugares = [
    { id: 'portico', nombre: 'Pórtico de ingreso', tipo: 'acceso', c: [-L + 4, 0],
      texto: 'Ingreso con control las 24 horas y una alameda de palmeras hasta la plaza.' },
    { id: 'plaza', nombre: 'Plaza central', tipo: 'plaza', c: plaza.c,
      texto: 'El corazón del condominio: óvalo con pileta seca, bancas y sombra.' },
    { id: 'parque-los-ficus', nombre: NOMBRES['parque-los-ficus'], tipo: 'parque',
      c: centroDe(parques.find(p => p.id === 'parque-los-ficus').poly),
      texto: 'Juegos para niños a la sombra de los ficus, a pasos de la Etapa 1.' },
    { id: 'parque-las-jacarandas', nombre: NOMBRES['parque-las-jacarandas'], tipo: 'parque',
      c: centroDe(parques.find(p => p.id === 'parque-las-jacarandas').poly),
      texto: 'Zona de picnic, biohuerto y senderos para caminar en la Etapa 2.' },
    { id: 'club', nombre: NOMBRES.club, tipo: 'club', c: centroDe(club.poly),
      texto: 'Piscina, cancha multiusos y salón de eventos para los vecinos.' },
    { id: 'mirador', nombre: NOMBRES.mirador, tipo: 'mirador', c: [mirador.poly[2][0] - 15, 0],
      texto: 'La terraza más alta del proyecto, frente a los cerros y al atardecer.' },
  ];

  return {
    limite, etapas, manzanas, lotes, calles, veredas, parques, areas, arboles, lugares,
    plaza: { poly: plaza.poly, ovalo: plaza.ovalo },
    portico: { c: [-L, 0], ancho_m: 2 * AV1 + 4 },
    corte,
    medidas: { LARGO, ANCHO, U, W, CALLE },
  };
}

/** Dos filas de lotes por manzana: la de abajo mira a la calle de abajo y la de arriba a la de arriba. */
function lotizar({ mz, u0, u1, w0, w1, tipo, abajo, arriba, esVerde, avenidaLado }) {
  const largo = w1 - w0;
  const interior = Math.round((largo - 2 * tipo.esquina) / tipo.frente);
  const frente = (largo - 2 * tipo.esquina) / interior;
  const cortes = [w0, w0 + tipo.esquina];
  for (let k = 1; k <= interior; k++) cortes.push(w0 + tipo.esquina + k * frente);
  cortes[cortes.length - 1] = w1 - tipo.esquina;
  cortes.push(w1);
  const n = cortes.length - 1;
  const fondo = (u1 - u0) / 2;
  const lotes = [];
  // Fila de abajo, de izquierda a derecha (lotes 1..n); fila de arriba, de derecha a izquierda (n+1..2n).
  for (let fila = 0; fila < 2; fila++) {
    for (let j = 0; j < n; j++) {
      const k = fila === 0 ? j : n - 1 - j;
      const a = cortes[k], b = cortes[k + 1];
      const izq = k === 0, der = k === n - 1;
      const esquina = izq || der;
      const c = OCHAVO;
      // Sentido horario sobre el mapa (x = w, y = u) y el primer lado siempre es el frente.
      let anillo;
      if (fila === 0) {
        // Frente en u = u0, recorrido de derecha a izquierda.
        if (izq) anillo = [[u0, b], [u0, a + c], [u0 + c, a], [u0 + fondo, a], [u0 + fondo, b]];
        else if (der) anillo = [[u0, b - c], [u0, a], [u0 + fondo, a], [u0 + fondo, b], [u0 + c, b]];
        else anillo = [[u0, b], [u0, a], [u0 + fondo, a], [u0 + fondo, b]];
      } else {
        // Frente en u = u1, recorrido de izquierda a derecha.
        if (der) anillo = [[u1, a], [u1, b - c], [u1 - c, b], [u1 - fondo, b], [u1 - fondo, a]];
        else if (izq) anillo = [[u1, a + c], [u1, b], [u1 - fondo, b], [u1 - fondo, a], [u1 - c, a]];
        else anillo = [[u1, a], [u1, b], [u1 - fondo, b], [u1 - fondo, a]];
      }
      const numero = fila === 0 ? j + 1 : n + j + 1;
      const frenteM = b - a;
      // Al otro lado de la calle (12 m) o de la avenida: ¿hay un parque, la plaza, la alameda o el mirador?
      const cruce = CALLE + 2;
      const uFrente = fila === 0 ? u0 - cruce : u1 + cruce;
      const centroU = fila === 0 ? u0 + fondo / 2 : u1 - fondo / 2;
      const mira = esVerde(uFrente, (a + b) / 2)
        || (izq && esVerde(centroU, a - cruce)) || (der && esVerde(centroU, b + cruce));
      const ladoAvenida = avenidaLado && ((izq && Math.abs(a) < 20) || (der && Math.abs(b) < 20));
      lotes.push({
        id: `${mz.sector}-${mz.id}-${numero}`, sector: mz.sector, mz: mz.id, lote: String(numero),
        anillo, area_m2: r2(Math.abs(areaFirmada(anillo))), frente_m: r2(frenteM), fondo_m: r2(fondo),
        lados_m: anillo.map((p, i) => r2(dist(p, anillo[(i + 1) % anillo.length]))),
        calle: fila === 0 ? abajo : arriba, esquina, frente_parque: mira, avenida: ladoAvenida,
      });
    }
  }
  return lotes;
}
