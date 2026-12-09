// Sustituto de datos para desarrollar y medir la web mientras las piezas "datos" y "marca" entregan los suyos.
// Escribe en web/.tmp/sustituto/ (ignorado por git, nunca se publica):
//   datos/plano.json, datos/mapa-publico.json, datos/medios.json  (formatos del plan y contrato v2)
//   relieve/relieve.json + relieve/{z}/{x}/{y}.png                (Terrarium sintético: cerros inventados)
// Todo es inventado: un masterplan regular de 384 lotes en un lugar ficticio de la costa desértica.
// Uso: node web/pruebas/sustituto/generar.mjs
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const aqui = dirname(fileURLToPath(import.meta.url));
const salida = join(aqui, "..", "..", ".tmp", "sustituto");
rmSync(salida, { recursive: true, force: true });

// --- el lugar (inventado; no es el de la pieza marca) ---
const CENTRO = [-75.912, -14.268];
const RUMBO = 20;
const COTA = 85;
const RADIO_PLATAFORMA = 520;

const rad = (g) => (g * Math.PI) / 180;
const cosLat = Math.cos(rad(CENTRO[1]));
const M_LAT = 110574;
const M_LNG = 111320 * cosLat;
/** (u, v) en metros del proyecto (u = eje largo, v = eje corto) → [lng, lat] */
function aGeo(u, v) {
  const r = rad(RUMBO);
  const e = u * Math.cos(r) + v * Math.sin(r);
  const n = -u * Math.sin(r) + v * Math.cos(r);
  return [+(CENTRO[0] + e / M_LNG).toFixed(7), +(CENTRO[1] + n / M_LAT).toFixed(7)];
}
const rect = (u0, v0, u1, v1) => [aGeo(u0, v1), aGeo(u1, v1), aGeo(u1, v0), aGeo(u0, v0)]; // horario visto en el mapa
const elipse = (cu, cv, ru, rv, n = 40) => Array.from({ length: n }, (_, k) => {
  const a = (-2 * Math.PI * k) / n;
  return aGeo(cu + ru * Math.cos(a), cv + rv * Math.sin(a));
});
let semilla = 7;
const azar = () => ((semilla = (semilla * 16807) % 2147483647) - 1) / 2147483646;

// --- el masterplan ---
const LARGO = 700, ANCHO = 480;
const FRENTE = 8, FONDO = 18, POR_FILA = 8, VEREDA = 2;
const COLUMNAS = [-205, -125, 125, 205];
const FILAS = [156, 104, 52, 0, -52, -104];
const anchoMz = POR_FILA * FRENTE, altoMz = 2 * FONDO;
const NOMBRES_FILA = ["Calle Los Médanos", "Calle Las Dunas", "Calle El Huarango", "Calle La Brisa", "Calle Arena Fina", "Calle El Molle", "Calle Las Conchas"];

const manzanas = [], lotes = [], veredas = [], calles = [], arboles = [];
const letras = "ABCDEFGHIJKLMNOPQRSTUVWX";
let n = 0;
for (const sector of ["S1", "S2"]) {
  const cols = sector === "S1" ? COLUMNAS.slice(0, 2) : COLUMNAS.slice(2);
  for (const cv of FILAS) {
    for (const cu of cols) {
      const mz = letras[n++];
      const u0 = cu - anchoMz / 2, u1 = cu + anchoMz / 2, v0 = cv - altoMz / 2, v1 = cv + altoMz / 2;
      manzanas.push({ id: mz, sector, poly: rect(u0, v0, u1, v1), etiqueta: aGeo(cu, cv) });
      veredas.push(rect(u0 - VEREDA, v0 - VEREDA, u1 + VEREDA, v1 + VEREDA));
      for (let k = 0; k < POR_FILA * 2; k++) {
        const arriba = k < POR_FILA;
        const i = arriba ? k : 2 * POR_FILA - 1 - k;
        const a = u0 + i * FRENTE, b = a + FRENTE;
        const [va, vb] = arriba ? [cv, v1] : [v0, cv];
        const esquina = i === 0 || i === POR_FILA - 1;
        const exterior = Math.abs(cu) === 205;
        const frenteParque = exterior && (arriba ? cv === 156 : cv === -104) || (Math.abs(cu) === 125 && Math.abs(cv) <= 52 && (i === 0 || i === POR_FILA - 1) && Math.sign(cu) === (i === 0 ? 1 : -1));
        const poly = rect(a, va, b, vb);
        const area = FRENTE * FONDO;
        lotes.push({
          id: `${sector}-${mz}-${k + 1}`, sector, mz, lote: String(k + 1), poly, c: aGeo((a + b) / 2, (va + vb) / 2),
          area_m2: area, frente_m: FRENTE, fondo_m: FONDO, lados_m: [FRENTE, FONDO, FRENTE, FONDO],
          calle: NOMBRES_FILA[FILAS.indexOf(cv) + (arriba ? 0 : 1)], esquina, frente_parque: frenteParque,
        });
      }
    }
  }
}
// calles horizontales (entre filas) y verticales (entre columnas); la avenida al centro
for (let f = 0; f <= FILAS.length; f++) {
  const v = f === 0 ? FILAS[0] + 26 : f === FILAS.length ? FILAS.at(-1) - 26 : (FILAS[f - 1] + FILAS[f]) / 2;
  calles.push({ nombre: NOMBRES_FILA[f], eje: [aGeo(-245, v), aGeo(-91, v)], ancho_m: 12 });
  calles.push({ nombre: NOMBRES_FILA[f], eje: [aGeo(91, v), aGeo(245, v)], ancho_m: 12 });
}
for (const [u, nombre] of [[-245, "Jr. Los Cactus"], [-165, "Jr. La Garúa"], [-85, "Jr. El Faro"], [85, "Jr. Las Gaviotas"], [165, "Jr. El Sol"], [245, "Jr. Las Lomas"]]) {
  calles.push({ nombre, eje: [aGeo(u, -182), aGeo(u, 182)], ancho_m: 12 });
}
calles.push({ nombre: "Av. Arenisca", eje: [aGeo(0, -240), aGeo(0, -60)], ancho_m: 18 });
calles.push({ nombre: "Av. Arenisca", eje: [aGeo(0, 60), aGeo(0, 182)], ancho_m: 14 });
calles.push({ nombre: "Av. del Mirador", eje: [aGeo(-245, 182), aGeo(245, 182)], ancho_m: 12 });
calles.push({ nombre: "Av. Costanera", eje: [aGeo(-245, -182), aGeo(245, -182)], ancho_m: 12 });

const parques = [
  { id: "parque-los-medanos", nombre: "Parque Los Médanos", poly: rect(-340, -176, -251, 176) },
  { id: "parque-las-dunas", nombre: "Parque Las Dunas", poly: rect(251, -176, 340, 176) },
  { id: "bermas-avenida", nombre: "Bermas de la avenida", poly: rect(-30, -232, -11, -66) },
  { id: "bermas-avenida-2", nombre: "Bermas de la avenida", poly: rect(11, -232, 30, -66) },
];
const plaza = { poly: rect(-79, -60, 79, 60), ovalo: elipse(0, 0, 44, 30) };
const portico = { c: aGeo(0, -232), rumbo: RUMBO, ancho_m: 22 };

// árboles: palmeras en las bermas y la plaza, molles y huarangos en los parques
for (let v = -226; v <= -72; v += 11) for (const u of [-20.5, 20.5]) arboles.push([...aGeo(u, v), 9 + azar() * 2, "palmera"]);
for (let k = 0; k < 18; k++) { const a = (2 * Math.PI * k) / 18; arboles.push([...aGeo(56 * Math.cos(a), 42 * Math.sin(a)), 8 + azar() * 2, "palmera"]); }
for (const [u0, u1] of [[-336, -255], [255, 336]]) {
  for (let i = 0; i < 70; i++) {
    const u = u0 + azar() * (u1 - u0), v = -170 + azar() * 340;
    arboles.push([...aGeo(u, v), 5 + azar() * 4, azar() < 0.55 ? "molle" : "huarango"]);
  }
}
for (let u = -70; u <= 70; u += 14) for (const v of [-55, 55]) arboles.push([...aGeo(u, v), 5 + azar() * 2, "molle"]);
for (let u = -330; u <= 330; u += 16) arboles.push([...aGeo(u, -236), 5 + azar() * 2, "huarango"]);
for (let k = 0; k < 40; k++) arboles.push([...aGeo(-70 + azar() * 140, 100 + azar() * 70), 4 + azar() * 3, azar() < 0.5 ? "molle" : "palmera"]);

const plano = {
  v: 1, proyecto: "brisas-de-arenisca", nombre: "Brisas de Arenisca",
  centro: CENTRO, rumbo: RUMBO,
  caja: (() => {
    const pts = rect(-LARGO / 2, -ANCHO / 2, LARGO / 2, ANCHO / 2);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]];
  })(),
  limite: rect(-LARGO / 2, -ANCHO / 2, LARGO / 2, ANCHO / 2),
  etapas: [
    { id: "S1", nombre: "Etapa 1", poly: rect(-245, -182, -85, 182) },
    { id: "S2", nombre: "Etapa 2", poly: rect(85, -182, 245, 182) },
  ],
  manzanas, lotes, calles, veredas, parques, plaza, portico, arboles,
  lugares: [
    { id: "portico", nombre: "Pórtico de ingreso", tipo: "acceso", c: aGeo(0, -232), texto: "La entrada por la Av. Arenisca, con control de acceso." },
    { id: "plaza", nombre: "Plaza central", tipo: "plaza", c: aGeo(0, 0), texto: "El óvalo con palmeras al centro del proyecto." },
    { id: "parque-los-medanos", nombre: "Parque Los Médanos", tipo: "parque", c: aGeo(-296, 0), texto: "Juegos para niños y senderos entre molles." },
    { id: "parque-las-dunas", nombre: "Parque Las Dunas", tipo: "parque", c: aGeo(296, 0), texto: "Área verde con huarangos y zona de picnic." },
    { id: "club", nombre: "Club house", tipo: "club", c: aGeo(0, 140), texto: "Piscina, parrillas y salón de usos múltiples." },
    { id: "mirador", nombre: "Mirador", tipo: "mirador", c: aGeo(300, 215), texto: "Vista a los cerros y al mar al atardecer." },
  ],
  camaras: {
    general: { centro: CENTRO, zoom: 16.2, pitch: 55, rumbo: RUMBO },
    lejos: { centro: aGeo(-1800, -2600), zoom: 13, pitch: 70, rumbo: -30 },
  },
  financiamiento: { moneda: "PEN", separacion: 1000, inicial_min_pct: 10, inicial_max_pct: 60, plazos_meses: [12, 24, 36, 48, 60], tea: 0 },
};

// --- estado y precios (contrato v2): la etapa 1 más vendida, agrupado ---
const lotesV2 = {};
for (const l of lotes) {
  const fila = Math.floor((letras.indexOf(l.mz) % 12) / 2);
  const pVendido = l.sector === "S1" ? 0.62 - fila * 0.06 : 0.12 + (fila < 2 ? 0.1 : 0);
  const r = azar();
  const estado = r < pVendido ? "vendido" : r < pVendido + 0.15 ? "separado" : "disponible";
  if (estado === "vendido") { lotesV2[l.id] = ["vendido", null, null, null]; continue; }
  if (estado === "separado") { lotesV2[l.id] = ["separado", l.area_m2, null, null]; continue; }
  const m2 = 420 * (l.esquina ? 1.12 : 1) * (l.frente_parque ? 1.1 : 1) * (l.calle?.startsWith("Av.") ? 1.06 : 1) * (l.sector === "S2" ? 1.05 : 1);
  const precio = Math.round((m2 * l.area_m2) / 100) * 100;
  const planes = [12, 24, 36].map((m) => { const ini = Math.round(precio * 0.2); return [m, ini, Math.round((precio - ini) / m)]; });
  lotesV2[l.id] = ["disponible", l.area_m2, precio, planes];
}
const mapaPublico = {
  v: 2, proyecto: "brisas-de-arenisca", revision: 1, publicado_en: "2026-12-09T18:00:00.000Z", sectores: ["S1", "S2"],
  campos: { disponible: ["estado", "area_m2", "precio_contado", "planes"], separado: ["estado", "area_m2"], vendido: ["estado"] },
  lotes: lotesV2,
};
const medios = {
  v: 1, revision: 1,
  proyecto: [1, 2, 3, 4, 5].map((i) => ({ url: `/media/galeria/${i}.webp`, titulo: ["Vista general de la maqueta", "La plaza central", "La avenida de ingreso", "Los parques", "La etapa 1"][i - 1], ancho: 1600, alto: 1000 })),
  lotes: {},
  lugares: Object.fromEntries(plano.lugares.map((l) => [l.id, { url: `/media/lugares/${l.id}.webp`, titulo: l.nombre }])),
};

function escribir(ruta, contenido) {
  const archivo = join(salida, ruta);
  mkdirSync(dirname(archivo), { recursive: true });
  writeFileSync(archivo, contenido);
}
escribir("datos/plano.json", JSON.stringify(plano));
escribir("datos/mapa-publico.json", JSON.stringify(mapaPublico));
escribir("datos/medios.json", JSON.stringify(medios, null, 1));

// --- relieve sintético (Terrarium) ---
const CRC = new Int32Array(256).map((_, k) => { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = (b) => { let c = -1; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function trozo(tipo, datos) {
  const largo = Buffer.alloc(4); largo.writeUInt32BE(datos.length);
  const td = Buffer.concat([Buffer.from(tipo), datos]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td));
  return Buffer.concat([largo, td, c]);
}
function png(ancho, alto, rgb) {
  const filas = Buffer.alloc((ancho * 3 + 1) * alto);
  for (let y = 0; y < alto; y++) {
    filas[y * (ancho * 3 + 1)] = 1; // filtro "Sub"
    for (let x = 0; x < ancho * 3; x++) {
      const i = y * ancho * 3 + x;
      filas[y * (ancho * 3 + 1) + 1 + x] = (rgb[i] - (x >= 3 ? rgb[i - 3] : 0)) & 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(ancho, 0); ihdr.writeUInt32BE(alto, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), trozo("IHDR", ihdr), trozo("IDAT", deflateSync(filas, { level: 9 })), trozo("IEND", Buffer.alloc(0))]);
}
const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
const suave = (t) => t * t * (3 - 2 * t);
function ruido(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = suave(x - xi), yf = suave(y - yi);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}
function fbm(x, y) { let s = 0, amp = 1, tot = 0; for (let o = 0; o < 6; o++) { s += amp * ruido(x, y); tot += amp; x *= 2.03; y *= 2.03; amp *= 0.5; } return s / tot; }
/** Altura (m) a e metros al este y n al norte del centro */
function altura(e, n) {
  const d = Math.hypot(e, n);
  const costa = -2600 + 500 * Math.sin(n / 1700);
  if (e < costa) return Math.max(0, 6 + (e - costa) / 40);
  const tierraAdentro = Math.min(1, Math.max(0, (e - costa) / 9000));
  const cresta = Math.pow(fbm(e / 2400 + 40, n / 2400 + 10), 1.6);
  const quebradas = Math.abs(fbm(e / 900, n / 900) - 0.5) * 2;
  let h = 30 + tierraAdentro * 70 + Math.pow(tierraAdentro, 0.7) * (cresta * 1500 + quebradas * 180);
  h = Math.max(h, 6 + (e - costa) / 30 * 0.4);
  // la plataforma del proyecto: plana dentro del radio y una transición suave hasta los cerros
  const t = Math.min(1, Math.max(0, (d - RADIO_PLATAFORMA) / 700));
  return COTA + (h - COTA) * suave(t);
}
const tile2lng = (x, z) => (x / 2 ** z) * 360 - 180;
const tile2lat = (y, z) => { const k = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(k) - Math.exp(-k))); };
const lng2tile = (lng, z) => Math.floor(((lng + 180) / 360) * 2 ** z);
const lat2tile = (lat, z) => Math.floor(((1 - Math.log(Math.tan(rad(lat)) + 1 / Math.cos(rad(lat))) / Math.PI) / 2) * 2 ** z);
const RADIO_KM = 9;
const caja = [CENTRO[0] - (RADIO_KM * 1000) / M_LNG, CENTRO[1] - (RADIO_KM * 1000) / M_LAT, CENTRO[0] + (RADIO_KM * 1000) / M_LNG, CENTRO[1] + (RADIO_KM * 1000) / M_LAT];
let teselas = 0, bytes = 0;
for (let z = 8; z <= 12; z++) {
  for (let x = lng2tile(caja[0], z); x <= lng2tile(caja[2], z); x++) {
    for (let y = lat2tile(caja[3], z); y <= lat2tile(caja[1], z); y++) {
      const T = 256, rgb = new Uint8Array(T * T * 3);
      for (let py = 0; py < T; py++) {
        const lat = tile2lat(y + (py + 0.5) / T, z);
        for (let px = 0; px < T; px++) {
          const lng = tile2lng(x + (px + 0.5) / T, z);
          const h = Math.round(altura((lng - CENTRO[0]) * M_LNG, (lat - CENTRO[1]) * M_LAT)) + 32768;
          const i = (py * T + px) * 3;
          rgb[i] = h >> 8; rgb[i + 1] = h & 255; rgb[i + 2] = 0;
        }
      }
      const b = png(T, T, rgb);
      escribir(`relieve/${z}/${x}/${y}.png`, b);
      teselas++; bytes += b.length;
    }
  }
}
escribir("relieve/relieve.json", JSON.stringify({
  tiles: ["/relieve/{z}/{x}/{y}.png"], encoding: "terrarium", tileSize: 256, minzoom: 8, maxzoom: 12,
  bounds: caja.map((v) => +v.toFixed(5)), cota_plataforma_m: COTA, nota: "Sustituto sintético de la pieza web (cerros inventados).",
}, null, 1));
console.log(`Sustituto en ${salida}: ${lotes.length} lotes, ${arboles.length} árboles, ${teselas} teselas de relieve (${Math.round(bytes / 1024)} KiB).`);
