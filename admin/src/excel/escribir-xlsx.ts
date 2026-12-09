// La plantilla que descarga el panel: el mismo formato que compartido/plantilla/generar.py (hoja Lotes con
// columnas grises bloqueadas, estado con lista, importes como texto, cuotas agrupadas, hoja Instrucciones),
// con los datos vigentes de `exportar_lotes` y la columna "Revisión del lote" al final (T09 en reglas.md).
import formato from '../../../compartido/plantilla/formato.json' with { type: 'json' };
import { escribirZip } from './zip.ts';

const TITULOS: string[] = [...formato.columnas, 'Revisión del lote'];
const ESTADOS: string[] = formato.estados;
const PLAZOS: number[] = formato.plazos;
const HOJA_NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PAQUETE_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const TIPOS_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const BLOQUEADAS = new Set([0, 5, 6, 15]);

export type FilaExportada = {
  codigo: string;
  estado: string;
  area_m2: number;
  precio_contado: number | null;
  planes: { meses: number; inicial: number | null; cuota: number | null }[];
  nota: string | null;
  revision_vista: number;
};
export type Exportacion = { proyecto: string; exportado_en: string; filas: FilaExportada[] };

const ESTILOS = `<styleSheet xmlns="${HOJA_NS}">
<fonts count="3">
  <font><sz val="11"/><name val="Calibri"/></font>
  <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  <font><sz val="11"/><color rgb="FF263747"/><name val="Calibri"/></font>
</fonts>
<fills count="5">
  <fill><patternFill patternType="none"/></fill>
  <fill><patternFill patternType="gray125"/></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF185A49"/><bgColor indexed="64"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF425362"/><bgColor indexed="64"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FFE9EDF1"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
  <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  <xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" xfId="0"/>
  <xf numFmtId="0" fontId="1" fillId="3" borderId="0" applyFont="1" applyFill="1" xfId="0"/>
  <xf numFmtId="49" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" xfId="0"/>
  <xf numFmtId="49" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" applyAlignment="1" xfId="0"><alignment horizontal="right"/></xf>
  <xf numFmtId="49" fontId="2" fillId="4" borderId="0" applyNumberFormat="1" applyFont="1" applyFill="1" xfId="0"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const INSTRUCCIONES = [
  'Cómo actualizar lotes',
  '1. Este archivo trae los lotes tal como estaban al descargarlo del panel.',
  '2. En Lotes, elige el estado y actualiza área, precio y nota interna. Puedes borrar las filas que no cambies.',
  '3. Las columnas grises vienen del panel. Mantén sus valores y el orden de las columnas.',
  '4. Escribe 35000 o 35000,50. Conserva el formato Texto de las celdas y pega solo valores.',
  '5. Guarda en Excel (.xlsx) y súbelo en el panel: verás los cambios antes de confirmarlos.',
  'Si tu proyecto usa cuotas, abre el grupo de columnas con el signo + a la derecha.',
  'Si alguien cambia un lote después de tu descarga, el panel te avisará: descarga de nuevo y repite el cambio.',
];

const escapar = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function letra(indice: number): string {
  return String.fromCharCode(65 + indice);
}

/** Un importe como texto, con coma decimal, como lo escribe la plantilla ("35000", "128,5"). */
export function importeTexto(valor: number | null): string {
  if (valor === null) return '';
  return String(valor).replace('.', ',');
}

function celda(referencia: string, valor: string, estilo: number): string {
  if (valor === '') return `<c r="${referencia}" s="${estilo}"/>`;
  return `<c r="${referencia}" s="${estilo}" t="inlineStr"><is><t xml:space="preserve">${escapar(valor)}</t></is></c>`;
}

export function filasDePlantilla(exportacion: Exportacion): string[][] {
  const filas: string[][] = [TITULOS];
  for (const lote of exportacion.filas) {
    const cuotas: string[] = [];
    for (const meses of PLAZOS) {
      const plan = lote.planes.find(p => p.meses === meses);
      cuotas.push(importeTexto(plan?.inicial ?? null), importeTexto(plan?.cuota ?? null));
    }
    const estado = ESTADOS.find(e => e.toLowerCase() === lote.estado) ?? lote.estado;
    filas.push([
      lote.codigo, estado, importeTexto(lote.area_m2), importeTexto(lote.precio_contado), lote.nota ?? '',
      exportacion.proyecto, exportacion.exportado_en, ...cuotas, String(lote.revision_vista),
    ]);
  }
  return filas;
}

/** Arma el .xlsx (bytes) a partir de filas de texto; la primera es el encabezado. */
export async function escribirXlsx(filas: string[][]): Promise<Uint8Array> {
  const ultimo = filas.length;
  const ultimaColumna = letra(TITULOS.length - 1);
  const filasXml = filas.map((fila, i) => {
    const numero = i + 1;
    const celdas = fila.map((valor, j) => {
      const estilo = numero === 1 ? (BLOQUEADAS.has(j) ? 2 : 1) : BLOQUEADAS.has(j) ? 5 : j === 1 || j === 4 ? 3 : 4;
      return celda(`${letra(j)}${numero}`, valor, estilo);
    });
    return `<row r="${numero}">${celdas.join('')}</row>`;
  }).join('');
  const hasta = Math.max(2, ultimo);
  const hoja = `<worksheet xmlns="${HOJA_NS}">
<sheetPr><outlinePr summaryRight="1"/></sheetPr>
<dimension ref="A1:${ultimaColumna}${ultimo}"/>
<sheetViews><sheetView tabSelected="1" workbookViewId="0">
  <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
  <selection pane="bottomLeft" activeCell="B2" sqref="B2"/>
</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="16" outlineLevelCol="1"/>
<cols>
  <col min="1" max="2" width="18" customWidth="1"/>
  <col min="3" max="4" width="17" customWidth="1"/>
  <col min="5" max="5" width="27" customWidth="1"/>
  <col min="6" max="7" width="25" customWidth="1"/>
  <col min="8" max="15" width="19" customWidth="1" outlineLevel="1" hidden="1"/>
  <col min="16" max="16" width="18" customWidth="1" collapsed="1"/>
</cols>
<sheetData>${filasXml}</sheetData>
<autoFilter ref="A1:${ultimaColumna}${ultimo}"/>
<dataValidations count="1">
 <dataValidation type="list" errorStyle="stop" allowBlank="0" showErrorMessage="1"
    errorTitle="Estado desconocido" error="Elige Disponible, Separado o Vendido." sqref="B2:B${hasta}">
  <formula1>"${ESTADOS.join(',')}"</formula1>
 </dataValidation>
</dataValidations>
<ignoredErrors>
 <ignoredError sqref="C2:D${hasta} H2:P${hasta}" numberStoredAsText="1"/>
</ignoredErrors>
</worksheet>`;
  const instrucciones = INSTRUCCIONES.map((frase, i) =>
    `<row r="${i + 1}">${celda(`A${i + 1}`, frase, i === 0 ? 1 : 3)}</row>`).join('');
  const partes: [string, string, string][] = [
    ['xl/workbook.xml', 'sheet.main', `<workbook xmlns="${HOJA_NS}" xmlns:r="${REL_NS}">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets><sheet name="Lotes" sheetId="1" r:id="rId1"/><sheet name="Instrucciones" sheetId="2" r:id="rId2"/></sheets>
</workbook>`],
    ['xl/styles.xml', 'styles', ESTILOS],
    ['xl/worksheets/sheet1.xml', 'worksheet', hoja],
    ['xl/worksheets/sheet2.xml', 'worksheet', `<worksheet xmlns="${HOJA_NS}">
<cols><col min="1" max="1" width="117" customWidth="1"/></cols>
<sheetData>${instrucciones}</sheetData></worksheet>`],
  ];
  const cabecera = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const codificar = (t: string) => new TextEncoder().encode(cabecera + t);
  const tipos = partes.map(([nombre, tipo]) =>
    `<Override PartName="/${nombre}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.${tipo}+xml"/>`).join('');
  const enlaces = [['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml'], ['rId3', 'styles', 'styles.xml']]
    .map(([id, tipo, destino]) => `<Relationship Id="${id}" Type="${REL_NS}/${tipo}" Target="${destino}"/>`).join('');
  return escribirZip([
    { nombre: '[Content_Types].xml', datos: codificar(`<Types xmlns="${TIPOS_NS}">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
${tipos}</Types>`) },
    { nombre: '_rels/.rels', datos: codificar(`<Relationships xmlns="${PAQUETE_NS}">
<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { nombre: 'xl/_rels/workbook.xml.rels', datos: codificar(`<Relationships xmlns="${PAQUETE_NS}">${enlaces}</Relationships>`) },
    ...partes.map(([nombre, , xml]) => ({ nombre, datos: codificar(xml) })),
  ]);
}

/** La plantilla del proyecto con sus datos vigentes. */
export function plantillaDeExportacion(exportacion: Exportacion): Promise<Uint8Array> {
  return escribirXlsx(filasDePlantilla(exportacion));
}
