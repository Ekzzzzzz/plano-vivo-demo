// ZIP mínimo para .xlsx, sin bibliotecas: leer (stored y deflate) y escribir (deflate).
// Usa DecompressionStream/CompressionStream('deflate-raw'), que tienen los navegadores actuales y Node 24.

export class ErrorZip extends Error {
  limite: boolean;
  constructor(mensaje: string, limite = false) {
    super(mensaje);
    this.name = 'ErrorZip';
    this.limite = limite;
  }
}

export type EntradaZip = { nombre: string; metodo: number; comprimido: number; tamano: number; desde: number };

const TABLA_CRC = (() => {
  const tabla = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    tabla[n] = c >>> 0;
  }
  return tabla;
})();

export function crc32(datos: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < datos.length; i++) c = TABLA_CRC[(c ^ datos[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Índice del ZIP (directorio central). No admite ZIP64 ni archivos cifrados (un .xlsx normal no los usa). */
export function leerIndice(bytes: Uint8Array): Map<string, EntradaZip> {
  const vista = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let fin = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
    if (vista.getUint32(i, true) === 0x06054b50) { fin = i; break; }
  }
  if (fin < 0) throw new ErrorZip('No es un archivo ZIP');
  const cantidad = vista.getUint16(fin + 10, true);
  let posicion = vista.getUint32(fin + 16, true);
  if (cantidad === 0xffff || posicion === 0xffffffff) throw new ErrorZip('ZIP64 no admitido');
  const entradas = new Map<string, EntradaZip>();
  const nombres = new TextDecoder('utf-8');
  for (let i = 0; i < cantidad; i++) {
    if (posicion + 46 > bytes.length || vista.getUint32(posicion, true) !== 0x02014b50) throw new ErrorZip('Directorio central dañado');
    const banderas = vista.getUint16(posicion + 8, true);
    const metodo = vista.getUint16(posicion + 10, true);
    const comprimido = vista.getUint32(posicion + 20, true);
    const tamano = vista.getUint32(posicion + 24, true);
    const largoNombre = vista.getUint16(posicion + 28, true);
    const largoExtra = vista.getUint16(posicion + 30, true);
    const largoComentario = vista.getUint16(posicion + 32, true);
    const local = vista.getUint32(posicion + 42, true);
    const nombre = nombres.decode(bytes.subarray(posicion + 46, posicion + 46 + largoNombre));
    if (banderas & 1) throw new ErrorZip('ZIP cifrado');
    if (local + 30 > bytes.length || vista.getUint32(local, true) !== 0x04034b50) throw new ErrorZip('Cabecera local dañada');
    const desde = local + 30 + vista.getUint16(local + 26, true) + vista.getUint16(local + 28, true);
    if (desde + comprimido > bytes.length) throw new ErrorZip('Entrada fuera del archivo');
    entradas.set(nombre, { nombre, metodo, comprimido, tamano, desde });
    posicion += 46 + largoNombre + largoExtra + largoComentario;
  }
  return entradas;
}

async function leerFlujo(flujo: ReadableStream<Uint8Array>, maximo: number): Promise<Uint8Array> {
  const lector = flujo.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.length;
    if (total > maximo) {
      await lector.cancel();
      throw new ErrorZip('Parte demasiado grande', true);
    }
    partes.push(value);
  }
  const salida = new Uint8Array(total);
  let i = 0;
  for (const parte of partes) { salida.set(parte, i); i += parte.length; }
  return salida;
}

/** Descomprime una entrada, cortando si pasa de `maximo` bytes (protege de una "bomba" ZIP). */
export async function extraer(bytes: Uint8Array, entrada: EntradaZip, maximo: number): Promise<Uint8Array> {
  if (entrada.tamano > maximo) throw new ErrorZip('Parte demasiado grande', true);
  const datos = bytes.slice(entrada.desde, entrada.desde + entrada.comprimido);
  if (entrada.metodo === 0) return datos;
  if (entrada.metodo !== 8) throw new ErrorZip(`Método de compresión ${entrada.metodo} no admitido`);
  const flujo = new Blob([datos]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return leerFlujo(flujo as ReadableStream<Uint8Array>, maximo);
}

async function comprimir(datos: Uint8Array): Promise<Uint8Array> {
  const flujo = new Blob([datos as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return leerFlujo(flujo as ReadableStream<Uint8Array>, Number.MAX_SAFE_INTEGER);
}

/** Arma un ZIP con deflate. Fecha fija (1-ene-2026) para que el mismo contenido dé los mismos bytes. */
export async function escribirZip(archivos: { nombre: string; datos: Uint8Array }[]): Promise<Uint8Array> {
  const codificador = new TextEncoder();
  const locales: Uint8Array[] = [];
  const centrales: Uint8Array[] = [];
  let desplazamiento = 0;
  const hora = 0;
  const fecha = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const { nombre, datos } of archivos) {
    const nombreBytes = codificador.encode(nombre);
    const comprimido = await comprimir(datos);
    const crc = crc32(datos);
    const local = new Uint8Array(30 + nombreBytes.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true);
    l.setUint16(4, 20, true);
    l.setUint16(6, 0x0800, true); // nombres en UTF-8
    l.setUint16(8, 8, true);
    l.setUint16(10, hora, true);
    l.setUint16(12, fecha, true);
    l.setUint32(14, crc, true);
    l.setUint32(18, comprimido.length, true);
    l.setUint32(22, datos.length, true);
    l.setUint16(26, nombreBytes.length, true);
    local.set(nombreBytes, 30);
    const central = new Uint8Array(46 + nombreBytes.length);
    const c = new DataView(central.buffer);
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 8, true);
    c.setUint16(12, hora, true);
    c.setUint16(14, fecha, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, comprimido.length, true);
    c.setUint32(24, datos.length, true);
    c.setUint16(28, nombreBytes.length, true);
    c.setUint32(42, desplazamiento, true);
    central.set(nombreBytes, 46);
    locales.push(local, comprimido);
    centrales.push(central);
    desplazamiento += local.length + comprimido.length;
  }
  const tamanoCentral = centrales.reduce((s, x) => s + x.length, 0);
  const fin = new Uint8Array(22);
  const f = new DataView(fin.buffer);
  f.setUint32(0, 0x06054b50, true);
  f.setUint16(8, archivos.length, true);
  f.setUint16(10, archivos.length, true);
  f.setUint32(12, tamanoCentral, true);
  f.setUint32(16, desplazamiento, true);
  const partes = [...locales, ...centrales, fin];
  const salida = new Uint8Array(partes.reduce((s, x) => s + x.length, 0));
  let i = 0;
  for (const parte of partes) { salida.set(parte, i); i += parte.length; }
  return salida;
}
