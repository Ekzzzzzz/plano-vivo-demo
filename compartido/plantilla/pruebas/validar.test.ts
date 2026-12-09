import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { leerCsv } from '../leer-csv.ts';
import { columnas, validarTabla, type Celda } from '../reglas.ts';

const raiz = fileURLToPath(new URL('..', import.meta.url));
// El catálogo de ejemplo es el del proyecto ficticio de la demo (lo escribe demo/generar/generar.mjs).
type LoteCatalogo = { codigo: string; area_m2: number; estado: string; precio_contado: number | null;
  planes: { meses: number; inicial: number | null; cuota: number | null }[] };
const catalogoEjemplo: { proyecto: string; lotes: LoteCatalogo[] } =
  JSON.parse(readFileSync(new URL('../catalogo.json', import.meta.url), 'utf8'));
const proyecto = 'brisas-de-arenisca';

function ejecutar(ruta: string, ...args: string[]) {
  const proceso = spawnSync(process.execPath, ['validar.ts', ruta, ...args], {
    cwd: raiz, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 20000,
  });
  assert.ifError(proceso.error);
  return proceso;
}

function archivo(nombre: string) {
  return ejecutar(`pruebas/ejemplos/${nombre}`);
}

function exitoso(proceso: ReturnType<typeof ejecutar>) {
  assert.equal(proceso.status, 0, proceso.stderr);
  assert.equal(proceso.stderr, '');
  return JSON.parse(proceso.stdout);
}

function rechazado(proceso: ReturnType<typeof ejecutar>, mensaje: string) {
  assert.equal(proceso.status, 1, proceso.stderr);
  assert.equal(proceso.stdout, '');
  assert.ok(proceso.stderr.includes(mensaje), proceso.stderr);
}

test('la plantilla CSV y la Excel entregan el mismo JSON para todos los lotes del catálogo', () => {
  const csv = exitoso(ejecutar('ejemplos/plantilla-ejemplo.csv', '--proyecto', proyecto));
  assert.deepEqual(exitoso(ejecutar('ejemplos/plantilla-ejemplo.xlsx')), csv);
  const total = catalogoEjemplo.lotes.length;
  assert.ok(total >= 300 && total <= 450, `${total} lotes`);
  assert.equal(catalogoEjemplo.proyecto, proyecto);
  assert.equal(csv.filas.length, total);
  assert.equal(new Set(csv.filas.map((fila: { codigo: string }) => fila.codigo)).size, total);
  assert.equal(csv.proyecto, proyecto);
  assert.equal(csv.exportado_en, null);
  const [primero] = catalogoEjemplo.lotes;
  assert.equal(primero.codigo, 'S1-A-1');
  assert.deepEqual(csv.filas[0], {
    fila: 2, codigo: 'S1-A-1', estado: primero.estado, area_m2: primero.area_m2,
    precio_contado: primero.precio_contado, planes: primero.planes, nota: '',
  });
});

test('los Excel de la demo: uno cambia 10 lotes y el otro muestra dos errores típicos', () => {
  const importacion = exitoso(ejecutar('ejemplos/demo-importacion-10-cambios.xlsx'));
  assert.equal(importacion.proyecto, proyecto);
  assert.equal(importacion.filas.length, 10);
  const porCodigo = new Map(catalogoEjemplo.lotes.map(lote => [lote.codigo, lote]));
  let cambios = 0;
  for (const fila of importacion.filas) {
    const actual = porCodigo.get(fila.codigo);
    assert.ok(actual, fila.codigo);
    assert.equal(fila.area_m2, actual.area_m2);
    if (fila.estado !== actual.estado || fila.precio_contado !== actual.precio_contado) cambios++;
  }
  assert.equal(cambios, 10);
  const conError = ejecutar('ejemplos/demo-importacion-con-error.xlsx');
  rechazado(conError, 'Error [NUMERO_FORMATO] (fila 5, Precio contado)');
  assert.ok(conError.stderr.includes('Error [ESTADO_INVALIDO] (fila 8, Estado)'), conError.stderr);
});

for (const extension of ['csv', 'xlsx']) {
  const ejemplos = [
    ['lote-inexistente', 'Error [LOTE_NO_EXISTE] (fila 3, Código de lote): El código no existe en este proyecto.'],
    ['estado-mal-escrito', 'Error [ESTADO_INVALIDO] (fila 3, Estado): Elige Disponible, Separado o Vendido.'],
    ['precio-con-coma', 'Error [NUMERO_FORMATO] (fila 3, Precio contado): Escribe un número sin S/, signos ni separador de miles, con hasta 2 decimales.'],
    ['precio-con-soles', 'Error [NUMERO_FORMATO] (fila 3, Precio contado): Escribe un número sin S/, signos ni separador de miles, con hasta 2 decimales.'],
    ['duplicado', 'Error [LOTE_DUPLICADO] (fila 5, Código de lote): El lote ya aparece en la fila 2.'],
    ['columnas-reordenadas', 'Error [ENCABEZADO_ORDEN] (fila 1, Código de lote): Aquí debe ir «Código de lote». Mantén el orden de la plantilla.'],
  ];
  for (const [nombre, mensaje] of ejemplos) {
    test(`${extension.toUpperCase()} rechaza ${nombre} e indica dónde corregirlo`, () => {
      rechazado(archivo(`${nombre}.${extension}`), mensaje);
    });
  }
}

test('Excel rechaza una fórmula aunque tenga valor guardado, una fecha, moneda y un código convertido a número', () => {
  rechazado(archivo('excel-formula.xlsx'), 'Error [FORMULA] (fila 3, Precio contado): Borra la fórmula');
  rechazado(archivo('excel-fecha.xlsx'), 'Error [NUMERO_FECHA] (fila 3, Área (m²)): Excel guardó una fecha.');
  rechazado(archivo('excel-moneda.xlsx'), 'Error [NUMERO_MONEDA] (fila 3, Precio contado): Quita el formato de moneda');
  rechazado(archivo('excel-numero-en-codigo.xlsx'), 'Error [TEXTO_REQUERIDO] (fila 3, Código de lote): Usa formato Texto');
});

test('CSV de Excel acepta Windows-1252, UTF-16/tabulaciones y comas; XLSX acepta textos compartidos', () => {
  const excel = exitoso(archivo('excel-textos-compartidos.xlsx'));
  for (const variante of ['excel-windows.csv', 'excel-unicode.csv', 'excel-con-comas.csv']) {
    const csv = exitoso(archivo(variante));
    assert.deepEqual(csv, { ...excel, filas: excel.filas.map((fila: { fila: number }) =>
      fila.fila === 4 ? { ...fila, fila: 5 } : fila) });
  }
  assert.equal(excel.exportado_en, '2026-12-09T10:00:00-05:00');
  assert.equal(excel.filas.length, 3);
  assert.deepEqual(excel.filas[1], {
    fila: 3, codigo: 'S1-A-2', estado: 'separado', area_m2: 120.5, precio_contado: 34500.75,
    planes: [{ meses: 12, inicial: 10000, cuota: 2200.5 }, { meses: 24, inicial: null, cuota: 0 }],
    nota: 'Revisión; dijo "sí"\nsegunda línea',
  });
});

test('el CSV da la línea física para comillas incorrectas después de una nota de dos líneas', () => {
  const contenido = 'a;b\r\nx;"primera\r\nsegunda"\r\n"sin cierre';
  const resultado = leerCsv(new TextEncoder().encode(contenido));
  assert.deepEqual(resultado.diagnosticos, [{
    nivel: 'error', codigo: 'CSV_COMILLAS', fila: 4, columna: 'Columna 1',
    mensaje: 'Falta cerrar las comillas de este valor.',
  }]);
});

test('el CSV señala codificaciones dañadas y bytes nulos', () => {
  for (const bytes of [Uint8Array.of(0xef, 0xbb, 0xbf, 0xff), Uint8Array.of(65, 0, 66)]) {
    assert.equal(leerCsv(bytes).diagnosticos[0].codigo, 'CSV_CODIFICACION');
  }
});

const catalogo = new Set(['S1-A-1', 'S1-A-2']);
const base = ['S1-A-1', 'Disponible', '120', '35000', '', proyecto, ''];
function filaCon(cambios: Record<number, Celda>): Celda[] {
  const celdas: Celda[] = [...base, ...Array<string>(columnas.length - base.length).fill('')];
  for (const [indice, valor] of Object.entries(cambios)) celdas[Number(indice)] = valor;
  return celdas;
}
function validar(...celdas: Celda[][]) {
  return validarTabla([{ fila: 1, celdas: columnas }, ...celdas.map((fila, i) => ({ fila: i + 2, celdas: fila }))],
    proyecto, catalogo);
}

test('las reglas puras reúnen problemas por fila y columna y descartan la carga entera', () => {
  const resultado = validar(filaCon({ 2: '0', 3: '1.234,50', 6: '2026-02-29T00:00:00-05:00', 8: '-1' }),
    filaCon({ 0: 'S1-A-2', 2: '  ', 3: '90071992547409.93', 5: 'otro-proyecto' }));
  assert.equal(resultado.datos, null);
  assert.deepEqual(resultado.diagnosticos.map(({ codigo, fila, columna }) => [codigo, fila, columna]), [
    ['AREA_POSITIVA', 2, 'Área (m²)'], ['NUMERO_FORMATO', 2, 'Precio contado'],
    ['FECHA_EXPORTACION_INVALIDA', 2, 'Exportado en'], ['NUMERO_FORMATO', 2, 'Cuota 12 meses'],
    ['AREA_FALTANTE', 3, 'Área (m²)'], ['NUMERO_RANGO', 3, 'Precio contado'],
    ['PROYECTO_INCORRECTO', 3, 'Proyecto'],
  ]);
});

test('blanco, cero y espacios tienen el significado esperado', () => {
  const resultado = validar(filaCon({ 0: ' S1-A-1 ', 1: 'vendido', 2: ' 120,25 ', 3: '', 4: ' ' }),
    ['  '], filaCon({ 0: 'S1-A-2', 3: '0', 14: ' 25 ' }));
  assert.deepEqual(resultado.datos?.filas, [
    { fila: 2, codigo: 'S1-A-1', estado: 'vendido', area_m2: 120.25, precio_contado: null, planes: [], nota: '' },
    { fila: 4, codigo: 'S1-A-2', estado: 'disponible', area_m2: 120, precio_contado: 0,
      planes: [{ meses: 48, inicial: null, cuota: 25 }], nota: '' },
  ]);
  assert.deepEqual(resultado.diagnosticos.map(({ codigo, nivel }) => [codigo, nivel]), [['PRECIO_CERO', 'aviso']]);
});

test('todas las fechas de exportación deben coincidir, incluso si alguna está en blanco', () => {
  const fecha = '2024-02-29T00:00:00.123456Z';
  assert.equal(validar(filaCon({ 6: fecha })).datos?.exportado_en, fecha);
  const resultado = validar(filaCon({ 6: fecha }), filaCon({ 0: 'S1-A-2' }));
  assert.equal(resultado.datos, null);
  assert.equal(resultado.diagnosticos[0].codigo, 'FECHA_EXPORTACION_DISTINTA');
  assert.equal(resultado.diagnosticos[0].fila, 3);
});

test('los importes se mantienen exactos al emitir JSON, incluidos los límites de Excel', () => {
  const aceptado = validar(filaCon({ 3: '9999999999999.99' }));
  assert.match(JSON.stringify(aceptado.datos), /"precio_contado":9999999999999\.99/);
  const rechazado = validar(filaCon({ 3: '80000000000000.09' }));
  assert.equal(rechazado.diagnosticos[0].codigo, 'NUMERO_RANGO');
});

test('cambiar de proyecto bloquea el ejemplo antes de leer un lote', () => {
  rechazado(ejecutar('ejemplos/plantilla-ejemplo.xlsx', '--proyecto', 'otro-proyecto'), '[PROYECTO_SIN_CATALOGO]');
});

test('no se confunde un archivo inválido con una carga vacía', () => {
  assert.equal(validar().diagnosticos[0].codigo, 'SIN_LOTES');
  assert.equal(validarTabla([], proyecto, catalogo).diagnosticos[0].codigo, 'ENCABEZADO_FALTANTE');
  const bytes = readFileSync(new URL('./ejemplos/excel-windows.csv', import.meta.url));
  assert.equal(leerCsv(bytes).filas[0].celdas[2], 'Área (m²)');
  rechazado(ejecutar('formato.json'), '[TIPO_ARCHIVO]');
});
