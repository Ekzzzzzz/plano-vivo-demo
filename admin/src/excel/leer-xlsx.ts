// Lector de la hoja Lotes de un .xlsx para el navegador: port de compartido/plantilla/leer_xlsx.py
// (mismas filas, mismos tipos de celda, mismos diagnósticos). Las reglas comerciales siguen en reglas.ts.
// Diferencia buscada: un libro con dos hojas "Lotes" se rechaza (lo pidió la segunda opinión del plan).
import formato from '../../../compartido/plantilla/formato.json' with { type: 'json' };
import type { Celda, Diagnostico, Fila } from '../../../compartido/plantilla/reglas.ts';
import { analizarXml, hijo, hijos, ruta, type Elemento } from './xml.ts';
import { ErrorZip, extraer, leerIndice, type EntradaZip } from './zip.ts';

const COLUMNAS: string[] = formato.columnas;
const MAX_FILAS = 20000;
const MAX_COLUMNAS = 64;
const MAX_XML = 16 * 1024 * 1024;
const REFERENCIA = /^([A-Z]{1,3})([1-9][0-9]{0,6})$/;
const REL_NS = [
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  'http://purl.oclc.org/ooxml/officeDocument/relationships',
];

class ErrorLectura extends Error {
  diagnostico: Diagnostico;
  constructor(codigo: string, mensaje: string, fila: number | null = null, columna: string | null = null) {
    super(mensaje);
    this.diagnostico = { nivel: 'error', codigo, fila, columna, mensaje };
  }
}

type Paquete = { bytes: Uint8Array; indice: Map<string, EntradaZip> };

async function xml(paquete: Paquete, nombre: string): Promise<Elemento> {
  const entrada = paquete.indice.get(nombre);
  if (!entrada) throw new Error(`Falta la parte ${nombre}`);
  if (entrada.tamano > MAX_XML) {
    throw new ErrorLectura('ARCHIVO_LIMITE', 'El Excel tiene una hoja o tabla de textos demasiado grande. Divide la carga.');
  }
  let datos: Uint8Array;
  try {
    datos = await extraer(paquete.bytes, entrada, MAX_XML);
  } catch (error) {
    if (error instanceof ErrorZip && error.limite) {
      throw new ErrorLectura('ARCHIVO_LIMITE', 'El Excel tiene una hoja o tabla de textos demasiado grande. Divide la carga.');
    }
    throw error;
  }
  return analizarXml(new TextDecoder('utf-8', { fatal: true }).decode(datos));
}

function normalizarRuta(ruta: string): string {
  const partes: string[] = [];
  for (const parte of ruta.split('/')) {
    if (parte === '' || parte === '.') continue;
    if (parte === '..') partes.pop(); else partes.push(parte);
  }
  return partes.join('/');
}

async function relaciones(paquete: Paquete, parte: string): Promise<Map<string, [string, string]>> {
  const corte = parte.lastIndexOf('/');
  const carpeta = corte === -1 ? '' : parte.slice(0, corte);
  const nombre = parte.slice(corte + 1);
  const raiz = await xml(paquete, normalizarRuta(`${carpeta}/_rels/${nombre}.rels`));
  const resultado = new Map<string, [string, string]>();
  for (const relacion of hijos(raiz, 'Relationship')) {
    if (relacion.atributos.get('TargetMode') === 'External') continue;
    const destino = relacion.atributos.get('Target');
    const id = relacion.atributos.get('Id');
    const tipo = relacion.atributos.get('Type');
    if (destino === undefined || id === undefined || tipo === undefined) throw new Error('Relación incompleta');
    const absoluta = destino.startsWith('/') ? destino : `${carpeta}/${destino}`;
    resultado.set(id, [tipo.slice(tipo.lastIndexOf('/') + 1), normalizarRuta(absoluta)]);
  }
  return resultado;
}

function rutaDeTipo(enlaces: Map<string, [string, string]>, tipo: string): string | null {
  for (const [clase, destino] of enlaces.values()) if (clase === tipo) return destino;
  return null;
}

function textoEnriquecido(elemento: Elemento | undefined): string {
  if (!elemento) return '';
  return [...hijos(elemento, 't'), ...ruta(elemento, 'r', 't')].map(t => t.texto).join('');
}

type TipoFormato = 'numero' | 'fecha' | 'moneda' | 'porcentaje';

export function tipoFormato(id: number, formatoCelda: string): TipoFormato {
  if (id === 9 || id === 10) return 'porcentaje';
  if ([5, 6, 7, 8, 41, 42, 43, 44].includes(id)) return 'moneda';
  if ((id >= 14 && id <= 22) || (id >= 27 && id <= 36) || (id >= 45 && id <= 47) || (id >= 50 && id <= 58) || (id >= 71 && id <= 81)) {
    return 'fecha';
  }
  if (/S\s*\\?\/|[$€£¥₽₹](?!-)/i.test(formatoCelda)) return 'moneda';
  let tokens = formatoCelda.replace(/"[^"]*"|[\\_*]./g, '');
  if (/\[(?:h+|m+|s+)\]/i.test(tokens)) return 'fecha';
  tokens = tokens.replace(/\[[^\]]*\]/g, '');
  if (tokens.includes('%')) return 'porcentaje';
  if (tokens.toLowerCase() !== 'general' && /[ymdhs]/i.test(tokens)) return 'fecha';
  return 'numero';
}

function entero(texto: string | undefined, porDefecto?: number): number {
  if (texto === undefined && porDefecto !== undefined) return porDefecto;
  if (texto === undefined || !/^\s*[+-]?\d+\s*$/.test(texto)) throw new Error('Entero inválido');
  return Number(texto);
}

async function estilos(paquete: Paquete, rutaEstilos: string | null): Promise<TipoFormato[]> {
  if (rutaEstilos === null) return ['numero'];
  const raiz = await xml(paquete, rutaEstilos);
  const formatos = new Map<number, string>();
  for (const f of ruta(raiz, 'numFmts', 'numFmt')) {
    formatos.set(entero(f.atributos.get('numFmtId')), f.atributos.get('formatCode') ?? '');
  }
  const ids = ruta(raiz, 'cellXfs', 'xf').map(xf => entero(xf.atributos.get('numFmtId'), 0));
  const tipos = ids.map(id => tipoFormato(id, formatos.get(id) ?? ''));
  return tipos.length ? tipos : ['numero'];
}

/**
 * Como `decimal_excel` de leer_xlsx.py: Excel guarda 15 cifras significativas, aunque serialice más por la
 * representación binaria (120.50000000000001 → 120.5). Trabaja con el texto, sin pasar por coma flotante.
 */
export function decimalExcel(valor: string): string {
  const partes = /^(-?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[Ee]([+-]?\d+))?$/.exec(valor);
  if (valor.length > 64 || !partes) return valor;
  const [, signo, enteros = '', fraccion = '', soloFraccion = '', exponenteTexto = '0'] = partes;
  const decimales = soloFraccion || fraccion;
  let coeficiente = (enteros + decimales).replace(/^0+/, '') || '0';
  let exponente = Number(exponenteTexto) - decimales.length;
  const ajustado = exponente + coeficiente.length - 1;
  if (ajustado < -20 || ajustado > 20) return valor;
  if (ajustado <= 12 && coeficiente.length > 15) {
    // Redondeo a 15 cifras, mitad al par (el de Decimal por defecto).
    const quitar = coeficiente.length - 15;
    const resto = coeficiente.slice(15);
    let cabeza = BigInt(coeficiente.slice(0, 15));
    const mitad = '5' + '0'.repeat(quitar - 1);
    if (resto > mitad || (resto === mitad && cabeza % 2n === 1n)) cabeza += 1n;
    coeficiente = cabeza.toString();
    exponente += quitar;
  }
  let fijo: string;
  if (exponente >= 0) {
    fijo = coeficiente === '0' ? '0' : coeficiente + '0'.repeat(exponente);
  } else {
    const relleno = coeficiente.padStart(-exponente + 1, '0');
    fijo = `${relleno.slice(0, exponente)}.${relleno.slice(exponente)}`;
  }
  if (fijo.includes('.')) fijo = fijo.replace(/0+$/, '').replace(/\.$/, '');
  const resultado = signo + fijo;
  return resultado === '-0' ? '0' : resultado;
}

function celda(elemento: Elemento, textos: string[], formatos: TipoFormato[]): Celda {
  if (hijo(elemento, 'f')) return { tipo: 'formula' };
  const tipo = elemento.atributos.get('t') ?? 'n';
  const valor = hijo(elemento, 'v')?.texto ?? '';
  if (tipo === 'inlineStr') return textoEnriquecido(hijo(elemento, 'is'));
  if (tipo === 's') {
    const indice = entero(valor);
    if (indice < 0 || indice >= textos.length) throw new Error('Índice fuera de la tabla de textos');
    return textos[indice];
  }
  if (tipo === 'str') return valor;
  if (tipo === 'd') return { tipo: 'fecha' };
  if (tipo !== 'n') return { tipo: 'invalida' };
  if (!valor) return '';
  const estilo = formatos[entero(elemento.atributos.get('s'), 0)];
  if (estilo === undefined) throw new Error('Estilo fuera de la tabla');
  if (estilo !== 'numero') return { tipo: estilo };
  return { tipo: 'numero', valor: decimalExcel(valor) };
}

function posicion(referencia: string): [number, number] {
  const partes = REFERENCIA.exec(referencia);
  if (!partes) throw new Error('Referencia de celda inválida');
  let columna = 0;
  for (const letra of partes[1]) columna = columna * 26 + letra.charCodeAt(0) - 64;
  return [Number(partes[2]), columna];
}

function nombreColumna(columna: number): string {
  return columna <= COLUMNAS.length ? COLUMNAS[columna - 1] : `Columna ${columna}`;
}

async function leer(bytes: Uint8Array): Promise<Fila[]> {
  const paquete: Paquete = { bytes, indice: leerIndice(bytes) };
  const rutaLibro = rutaDeTipo(await relaciones(paquete, ''), 'officeDocument');
  if (rutaLibro === null) throw new Error('Falta el libro');
  const libro = await xml(paquete, rutaLibro);
  const enlaces = await relaciones(paquete, rutaLibro);
  const hojasLotes = ruta(libro, 'sheets', 'sheet').filter(h => h.atributos.get('name') === 'Lotes');
  if (hojasLotes.length === 0) {
    throw new ErrorLectura('XLSX_HOJA', 'Falta la hoja «Lotes». Usa la plantilla descargada y conserva el nombre de esa hoja.');
  }
  if (hojasLotes.length > 1) {
    throw new ErrorLectura('XLSX_HOJA', 'Hay más de una hoja llamada «Lotes». Deja una sola, la de la plantilla descargada.');
  }
  const relacion = REL_NS.map(ns => hojasLotes[0].atributosNs.get(`{${ns}}id`)).find(Boolean);
  const destino = relacion ? enlaces.get(relacion) : undefined;
  if (!destino) throw new Error('Hoja sin relación');
  const [clase, rutaHoja] = destino;
  if (clase !== 'worksheet') throw new Error('Lotes no es una hoja de cálculo');
  const hoja = await xml(paquete, rutaHoja);
  const combinada = ruta(hoja, 'mergeCells', 'mergeCell')[0];
  if (combinada) {
    const [fila, columna] = posicion((combinada.atributos.get('ref') ?? '').split(':')[0]);
    throw new ErrorLectura('CELDAS_COMBINADAS', 'Separa las celdas combinadas en la hoja Lotes.', fila, nombreColumna(columna));
  }
  const rutaTextos = rutaDeTipo(enlaces, 'sharedStrings');
  const textos = rutaTextos === null ? [] : hijos(await xml(paquete, rutaTextos), 'si').map(textoEnriquecido);
  const formatos = await estilos(paquete, rutaDeTipo(enlaces, 'styles'));

  const filas: Fila[] = [];
  let filaPrevia = 0;
  for (const elemento of ruta(hoja, 'sheetData', 'row')) {
    const numeroFila = entero(elemento.atributos.get('r'), filaPrevia + 1);
    if (numeroFila <= filaPrevia) throw new Error('Filas repetidas o desordenadas');
    filaPrevia = numeroFila;
    const celdas: Celda[] = [];
    let columnaPrevia = 0;
    for (const entrada of hijos(elemento, 'c')) {
      const referencia = entrada.atributos.get('r');
      const [fila, columna] = referencia ? posicion(referencia) : [numeroFila, columnaPrevia + 1];
      if (fila !== numeroFila || columna <= columnaPrevia) throw new Error('Celdas repetidas o desordenadas');
      columnaPrevia = columna;
      const valor = celda(entrada, textos, formatos);
      if (valor === '') continue;
      if (fila > MAX_FILAS || columna > MAX_COLUMNAS) {
        throw new ErrorLectura('ARCHIVO_LIMITE', 'Hay datos fuera de las primeras 20 000 filas o 64 columnas. Usa la plantilla original.');
      }
      while (celdas.length < columna - 1) celdas.push('');
      celdas.push(valor);
    }
    filas.push({ fila: numeroFila, celdas });
    if (filas.length > MAX_FILAS) throw new ErrorLectura('ARCHIVO_LIMITE', 'El Excel tiene más de 20 000 filas guardadas. Divide la carga.');
  }
  return filas;
}

/** Lee la hoja Lotes. Nunca lanza: los problemas vuelven como diagnósticos, como el CLI de Python. */
export async function leerXlsx(bytes: Uint8Array): Promise<{ filas: Fila[]; diagnosticos: Diagnostico[] }> {
  try {
    return { filas: await leer(bytes), diagnosticos: [] };
  } catch (error) {
    if (error instanceof ErrorLectura) return { filas: [], diagnosticos: [error.diagnostico] };
    // Cualquier otro problema (ZIP dañado, XML inválido, referencias rotas) es un archivo que no se puede leer.
    return { filas: [], diagnosticos: [{
      nivel: 'error', codigo: 'XLSX_LECTURA', fila: null, columna: null,
      mensaje: 'No se pudo leer el Excel. Abre el archivo original y vuelve a guardarlo como .xlsx.',
    }] };
  }
}
