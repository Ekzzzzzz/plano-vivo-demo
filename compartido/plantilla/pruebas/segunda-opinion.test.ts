import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { leerCsv } from '../leer-csv.ts';
import { columnas, validarTabla, type Celda } from '../reglas.ts';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const proyecto = 'brisas-de-arenisca';
const codigo = 'S1-A-1';
const catalogo = new Set([codigo]);
const filaBase = [codigo, 'Disponible', '120,25', '35000', '', proyecto, '', '', '', '', '', '', '', '', ''];

function validar(cambios: Record<number, Celda>, encabezado: string[] = columnas) {
  const celdas: Celda[] = [...filaBase];
  for (const [indice, valor] of Object.entries(cambios)) celdas[Number(indice)] = valor;
  return validarTabla([{ fila: 1, celdas: encabezado }, { fila: 2, celdas }], proyecto, catalogo);
}

test('CSV UTF-8 con BOM y ; mantiene decimales y notas con comillas y saltos de línea', () => {
  const fila = [...filaBase];
  fila[4] = 'Primera; dijo "sí"\r\nSegunda';
  const csv = [columnas, fila].map(celdas =>
    celdas.map(celda => '"' + celda.replaceAll('"', '""') + '"').join(';'),
  ).join('\r\n');
  const lectura = leerCsv(Buffer.from('\uFEFF' + csv));
  assert.deepEqual(lectura.diagnosticos, []);
  const resultado = validarTabla(lectura.filas, proyecto, catalogo);
  assert.deepEqual(resultado.diagnosticos, []);
  assert.equal(resultado.datos?.filas[0].area_m2, 120.25);
  assert.equal(resultado.datos?.filas[0].nota, 'Primera; dijo "sí"\nSegunda');
});

test('acepta espacios externos del código, distingue mayúsculas y rechaza guiones parecidos', () => {
  assert.equal(validar({ 0: '\u00a0 S1-A-1\u202f' }).datos?.filas[0].codigo, codigo);
  for (const variante of ['s1-a-1', 'S1–A–1', 'S1‑A‑1', 'S1-A-\u00a01', 'S1-A-\u200b1']) {
    const resultado = validar({ 0: variante });
    assert.equal(resultado.datos, null, variante);
    assert.equal(resultado.diagnosticos[0].codigo, 'LOTE_NO_EXISTE', variante);
  }
});

test('en encabezados solo se quitan espacios externos', () => {
  const titulos = columnas.map(titulo => '\u00a0' + titulo + '\u202f');
  assert.ok(validar({}, titulos).datos);
  for (const variante of ['Código\u00a0de lote', '\u200bCódigo de lote']) {
    const resultado = validar({}, [variante, ...columnas.slice(1)]);
    assert.equal(resultado.datos, null);
    assert.equal(resultado.diagnosticos[0].codigo, 'ENCABEZADO_INCORRECTO');
  }
});

test('rechaza negativos disfrazados, notación científica como texto y 14 dígitos enteros', () => {
  for (const valor of ['−120', '(120)', '-0', '1e5', '3\u00a0500']) {
    const resultado = validar({ 3: valor });
    assert.equal(resultado.datos, null, valor);
    assert.equal(resultado.diagnosticos[0].codigo, 'NUMERO_FORMATO', valor);
  }
  assert.equal(validar({ 3: '10000000000000' }).diagnosticos[0].codigo, 'NUMERO_RANGO');
});

test('una fila de otro proyecto se rechaza aunque el código coincida', () => {
  const resultado = validar({ 5: 'proyecto-distinto' });
  assert.equal(resultado.datos, null);
  assert.equal(resultado.diagnosticos[0].codigo, 'PROYECTO_INCORRECTO');
});

function ejecutarXlsx(variante: string) {
  const directorio = mkdtempSync(join(raiz, '.segunda-opinion-'));
  try {
    const ruta = join(directorio, 'muestra.xlsx');
    const crear = spawnSync('python3.14', ['-B', '-c', String.raw`
import json
import sys
import zipfile
from pathlib import Path
from generar import CeldaExcel, escribir_xlsx

ruta, variante, filas_json = sys.argv[1:]
filas = json.loads(filas_json)
if variante == "fecha":
    filas[1][2] = CeldaExcel("46000", estilo=6)
escribir_xlsx(Path(ruta), filas)
if variante == "duplicada":
    with zipfile.ZipFile(ruta) as libro:
        partes = {nombre: libro.read(nombre) for nombre in libro.namelist()}
    partes["xl/workbook.xml"] = partes["xl/workbook.xml"].replace(
        b'name="Instrucciones"', b'name="Lotes"'
    )
    with zipfile.ZipFile(ruta, "w") as libro:
        for nombre, contenido in partes.items():
            libro.writestr(nombre, contenido)
elif variante == "grande":
    with zipfile.ZipFile(ruta, "a", compression=zipfile.ZIP_STORED) as libro:
        libro.writestr("datos-de-prueba.bin", bytes(10 * 1024 * 1024))
`, ruta, variante, JSON.stringify([columnas, filaBase])], {
      cwd: raiz, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 10000,
    });
    assert.ifError(crear.error);
    assert.equal(crear.status, 0, crear.stderr);
    const proceso = spawnSync(process.execPath, ['validar.ts', ruta], {
      cwd: raiz, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 20000,
    });
    assert.ifError(proceso.error);
    return proceso;
  } finally {
    rmSync(directorio, { recursive: true, force: true });
  }
}

test('XLSX con dos hojas llamadas Lotes debe rechazarse por ambigüedad', () => {
  const resultado = ejecutarXlsx('duplicada');
  assert.equal(resultado.status, 1, 'El validador aceptó un libro con dos hojas Lotes.');
  assert.equal(resultado.stdout, '');
  assert.match(resultado.stderr, /XLSX_HOJA|XLSX_LECTURA/);
});

test('XLSX: una fecha en el área recibe el diagnóstico de la fila y columna', () => {
  const resultado = ejecutarXlsx('fecha');
  assert.equal(resultado.status, 1);
  assert.equal(resultado.stdout, '');
  assert.match(resultado.stderr, /NUMERO_FECHA.*fila 2, Área \(m²\)/);
});

test('XLSX de más de 10 MiB se rechaza antes de procesar sus hojas', () => {
  const resultado = ejecutarXlsx('grande');
  assert.equal(resultado.status, 1);
  assert.equal(resultado.stdout, '');
  assert.match(resultado.stderr, /ARCHIVO_LIMITE/);
});

test('el lector XLSX corta una parte XML sobre el límite antes de descomprimirla', () => {
  const proceso = spawnSync('python3.14', ['-B', '-c', `
from types import SimpleNamespace
from leer_xlsx import ErrorLectura, MAX_XML, xml

class ArchivoDePrueba:
    def getinfo(self, nombre):
        return SimpleNamespace(file_size=MAX_XML + 1)

    def read(self, parte):
        raise AssertionError("La parte excede el límite y no debe leerse")

try:
    xml(ArchivoDePrueba(), "xl/worksheets/sheet1.xml")
except ErrorLectura as error:
    assert error.diagnostico["codigo"] == "ARCHIVO_LIMITE"
else:
    raise AssertionError("El lector debe rechazar la parte")
`], { cwd: raiz, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 10000 });
  assert.ifError(proceso.error);
  assert.equal(proceso.status, 0, proceso.stderr);
});
