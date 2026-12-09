// El lector de .xlsx del navegador (port de leer_xlsx.py) lee igual que el de Python, y la plantilla que
// descarga el panel vuelve a entrar sin errores ni cambios.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decimalExcel, leerXlsx } from '../src/excel/leer-xlsx.ts';
import { escribirXlsx, filasDePlantilla, plantillaDeExportacion } from '../src/excel/escribir-xlsx.ts';
import { escribirZip, extraer, leerIndice } from '../src/excel/zip.ts';
import { analizarXml } from '../src/excel/xml.ts';
import { validarArchivo } from '../src/excel/importar.ts';
import { validarTabla } from '../../compartido/plantilla/reglas.ts';

const PLANTILLA = fileURLToPath(new URL('../../compartido/plantilla/', import.meta.url));
const LECTOR_PY = join(PLANTILLA, 'leer_xlsx.py');

function leerConPython(bytes) {
  const r = spawnSync('python3', [LECTOR_PY], { input: bytes, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

function ejemplosXlsx() {
  const carpetas = [join(PLANTILLA, 'ejemplos'), join(PLANTILLA, 'pruebas', 'ejemplos')];
  return carpetas.flatMap(c => readdirSync(c).filter(n => n.endsWith('.xlsx')).map(n => join(c, n)));
}

test('lee los .xlsx de ejemplo igual que leer_xlsx.py (filas, tipos y diagnósticos)', async () => {
  const archivos = ejemplosXlsx();
  assert.ok(archivos.length >= 5, 'faltan ejemplos');
  for (const archivo of archivos) {
    const bytes = new Uint8Array(readFileSync(archivo));
    assert.deepEqual(await leerXlsx(bytes), leerConPython(bytes), archivo);
  }
});

test('decimalExcel reduce el ruido de serialización como Decimal de Python', () => {
  const casos = {
    '120.50000000000001': '120.5', '3.450075E4': '34500.75', '35000': '35000', '0.1': '0.1', '1E+5': '100000',
    '-0': '0', '0.0': '0', '12345678901234567': '12345678901234567', '1e-30': '1e-30', '0.30000000000000004': '0.3',
    '2.5E-3': '0.0025', 'abc': 'abc', '99999999999999.995': '99999999999999.995',
  };
  for (const [entrada, esperado] of Object.entries(casos)) assert.equal(decimalExcel(entrada), esperado, entrada);
});

const exportacion = {
  proyecto: 'brisas-de-arenisca',
  exportado_en: '2026-12-09T15:00:00.123+00:00',
  filas: [
    { codigo: 'S1-A-1', estado: 'disponible', area_m2: 128.5, precio_contado: 48800, nota: null, revision_vista: 0,
      planes: [{ meses: 12, inicial: 9760, cuota: 3253.33 }, { meses: 24, inicial: 9760, cuota: null }] },
    { codigo: 'S1-A-2', estado: 'separado', area_m2: 120, precio_contado: null, nota: 'Llamar el lunes; dijo "sí"\n<ok> & listo', revision_vista: 7, planes: [] },
    { codigo: 'S1-A-3', estado: 'vendido', area_m2: 137, precio_contado: 0, nota: null, revision_vista: 3, planes: [] },
  ],
};

test('la plantilla descargada vuelve a entrar idéntica: lector propio, lector de Python y reglas.ts', async () => {
  const bytes = await plantillaDeExportacion(exportacion);
  const propio = await leerXlsx(bytes);
  assert.deepEqual(propio, leerConPython(bytes));
  assert.deepEqual(propio.diagnosticos, []);
  const catalogo = new Set(exportacion.filas.map(f => f.codigo));
  const { datos, diagnosticos } = validarTabla(propio.filas, exportacion.proyecto, catalogo);
  assert.deepEqual(diagnosticos.filter(d => d.nivel === 'error'), []);
  assert.deepEqual(diagnosticos.map(d => d.codigo), ['PRECIO_CERO']);
  assert.equal(datos.exportado_en, exportacion.exportado_en);
  assert.deepEqual(datos.filas.map(({ fila, ...resto }) => resto), [
    { codigo: 'S1-A-1', estado: 'disponible', area_m2: 128.5, precio_contado: 48800, nota: '', revision_vista: 0,
      planes: [{ meses: 12, inicial: 9760, cuota: 3253.33 }, { meses: 24, inicial: 9760, cuota: null }] },
    { codigo: 'S1-A-2', estado: 'separado', area_m2: 120, precio_contado: null, nota: 'Llamar el lunes; dijo "sí"\n<ok> & listo', revision_vista: 7, planes: [] },
    { codigo: 'S1-A-3', estado: 'vendido', area_m2: 137, precio_contado: 0, nota: '', revision_vista: 3, planes: [] },
  ]);
});

test('el mismo contenido da los mismos bytes (descargas comparables)', async () => {
  const a = await plantillaDeExportacion(exportacion);
  const b = await plantillaDeExportacion(exportacion);
  assert.deepEqual(a, b);
});

async function partes(bytes) {
  const indice = leerIndice(bytes);
  const salida = [];
  for (const [nombre, entrada] of indice) salida.push({ nombre, datos: await extraer(bytes, entrada, 1 << 26) });
  return salida;
}

test('un libro con dos hojas «Lotes» se rechaza (XLSX_HOJA)', async () => {
  const lista = await partes(await plantillaDeExportacion(exportacion));
  const libro = lista.find(p => p.nombre === 'xl/workbook.xml');
  libro.datos = new TextEncoder().encode(new TextDecoder().decode(libro.datos).replace('name="Instrucciones"', 'name="Lotes"'));
  const resultado = await leerXlsx(await escribirZip(lista));
  assert.equal(resultado.diagnosticos[0].codigo, 'XLSX_HOJA');
});

test('una parte que se infla más allá de 16 MiB da ARCHIVO_LIMITE, y un ZIP roto da XLSX_LECTURA', async () => {
  const lista = await partes(await plantillaDeExportacion(exportacion));
  const hoja = lista.find(p => p.nombre === 'xl/worksheets/sheet1.xml');
  const relleno = new Uint8Array(17 * 1024 * 1024).fill(32);
  const original = hoja.datos;
  hoja.datos = new Uint8Array(original.length + relleno.length);
  hoja.datos.set(original);
  hoja.datos.set(relleno, original.length);
  const grande = await escribirZip(lista);
  assert.ok(grande.length < 200_000, 'el ZIP de prueba debería ser chico');
  assert.equal((await leerXlsx(grande)).diagnosticos[0].codigo, 'ARCHIVO_LIMITE');
  assert.equal((await leerXlsx(new Uint8Array([1, 2, 3, 4]))).diagnosticos[0].codigo, 'XLSX_LECTURA');
});

test('XML: entidades, CDATA y espacios de nombres; rechaza DOCTYPE', () => {
  const raiz = analizarXml('<?xml version="1.0"?><a xmlns="urn:x" xmlns:r="urn:r"><t xml:space="preserve">x &amp; &lt;y&gt; &#233;&#x41;<![CDATA[<z>]]></t><b r:id="rId1" id="2"/></a>');
  assert.equal(raiz.nombre, 'a');
  assert.equal(raiz.ns, 'urn:x');
  assert.equal(raiz.hijos[0].texto, 'x & <y> éA<z>');
  assert.equal(raiz.hijos[1].atributosNs.get('{urn:r}id'), 'rId1');
  assert.equal(raiz.hijos[1].atributos.get('id'), '2');
  assert.throws(() => analizarXml('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>'));
  assert.throws(() => analizarXml('<a>&desconocida;</a>'));
  assert.throws(() => analizarXml('<a><b></a>'));
});

test('validarArchivo: CSV de ejemplo con error y extensión desconocida', async () => {
  const csv = new TextEncoder().encode(filasDePlantilla(exportacion).map(f => f.map(c => `"${c.replace(/"/g, '""')}"`).join(';')).join('\n')
    .replace('"Separado"', '"Vendio"'));
  const catalogo = new Set(exportacion.filas.map(f => f.codigo));
  const conError = await validarArchivo('lotes.csv', csv, exportacion.proyecto, catalogo);
  assert.equal(conError.datos, null);
  // La nota de S1-A-2 ocupa dos líneas: S1-A-3 empieza en la línea física 5 (regla del CSV en reglas.md).
  assert.deepEqual(conError.diagnosticos.map(d => [d.codigo, d.fila, d.columna]),
    [['ESTADO_INVALIDO', 3, 'Estado'], ['PRECIO_CERO', 5, 'Precio contado']]);
  const otro = await validarArchivo('lotes.pdf', csv, exportacion.proyecto, catalogo);
  assert.equal(otro.diagnosticos[0].codigo, 'TIPO_ARCHIVO');
  const vacio = await escribirXlsx([['nada']]);
  const sinEncabezado = await validarArchivo('x.xlsx', vacio, exportacion.proyecto, catalogo);
  assert.equal(sinEncabezado.diagnosticos[0].codigo, 'ENCABEZADO_INCORRECTO');
});
