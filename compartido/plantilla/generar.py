"""Genera la plantilla y las muestras de prueba con la biblioteca estándar."""

import argparse
import csv
import json
import zipfile
from dataclasses import dataclass
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

BASE = Path(__file__).resolve().parent
with (BASE / "formato.json").open(encoding="utf-8") as archivo:
    FORMATO = json.load(archivo)
TITULOS = FORMATO["columnas"]
ESTADOS = FORMATO["estados"]
PLAZOS = FORMATO["plazos"]
HOJA_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PAQUETE_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
TIPOS_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
BLOQUEADAS = {0, 5, 6}

ESTILOS = f"""<styleSheet xmlns="{HOJA_NS}">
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
<cellXfs count="8">
  <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
  <xf numFmtId="0" fontId="1" fillId="2" borderId="0" applyFont="1" applyFill="1" xfId="0"/>
  <xf numFmtId="0" fontId="1" fillId="3" borderId="0" applyFont="1" applyFill="1" xfId="0"/>
  <xf numFmtId="49" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" xfId="0"/>
  <xf numFmtId="49" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" applyAlignment="1" xfId="0">
    <alignment horizontal="right"/>
  </xf>
  <xf numFmtId="49" fontId="2" fillId="4" borderId="0" applyNumberFormat="1" applyFont="1" applyFill="1" xfId="0"/>
  <xf numFmtId="14" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" xfId="0"/>
  <xf numFmtId="7" fontId="0" fillId="0" borderId="0" applyNumberFormat="1" xfId="0"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>"""

INSTRUCCIONES = [
    "Cómo actualizar lotes",
    "1. Usa el archivo descargado del panel. Este ejemplo es de un proyecto ficticio y tiene precios inventados.",
    "2. En Lotes, elige el estado y actualiza área, precio y nota interna.",
    "3. Las columnas grises vienen del panel. Mantén sus valores y el orden de las columnas.",
    "4. Escribe 35000 o 35000,50. Conserva el formato Texto de las celdas y pega solo valores.",
    "5. Guarda en Excel (.xlsx). Para CSV, guarda la hoja Lotes como CSV UTF-8.",
    "Si tu proyecto usa cuotas, abre el grupo de columnas con el signo + a la derecha.",
    "Dejar el precio o un importe de cuota vacío lo deja sin importe. Revisa los cambios antes de confirmar.",
]


@dataclass(frozen=True)
class CeldaExcel:
    valor: str
    tipo: str = "n"
    estilo: int | None = None
    formula: str | None = None


def xml_celda(ref, contenido, estilo, compartidos):
    if isinstance(contenido, CeldaExcel):
        estilo = contenido.estilo if contenido.estilo is not None else estilo
        formula = f"<f>{escape(contenido.formula)}</f>" if contenido.formula else ""
        return f'<c r="{ref}" s="{estilo}" t="{contenido.tipo}">{formula}<v>{escape(contenido.valor)}</v></c>'
    if contenido is None or contenido == "":
        return f'<c r="{ref}" s="{estilo}"/>'
    if isinstance(contenido, (int, float)):
        return f'<c r="{ref}" s="{estilo}"><v>{contenido}</v></c>'
    if compartidos is not None:
        indice = compartidos.setdefault(contenido, len(compartidos))
        return f'<c r="{ref}" s="{estilo}" t="s"><v>{indice}</v></c>'
    return f'<c r="{ref}" s="{estilo}" t="inlineStr"><is><t xml:space="preserve">{escape(contenido)}</t></is></c>'


def escribir_xlsx(ruta, filas, con_textos_compartidos=False):
    textos = {} if con_textos_compartidos else None
    filas_xml = []
    for numero, fila in enumerate(filas, 1):
        celdas = []
        for i, valor in enumerate(fila):
            if numero == 1:
                estilo = 2 if i in BLOQUEADAS else 1
            elif i in BLOQUEADAS:
                estilo = 5
            elif i in (1, 4):
                estilo = 3
            else:
                estilo = 4
                if isinstance(valor, (int, float)):
                    valor = str(valor).replace(".", ",")
            celdas.append(xml_celda(f"{chr(65 + i)}{numero}", valor, estilo, textos))
        filas_xml.append(f'<row r="{numero}">{"".join(celdas)}</row>')
    ultimo = len(filas)
    estados = ",".join(ESTADOS)
    hoja = f"""<worksheet xmlns="{HOJA_NS}">
<sheetPr><outlinePr summaryRight="1"/></sheetPr>
<dimension ref="A1:O{ultimo}"/>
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
  <col min="16" max="16" width="12" customWidth="1" collapsed="1"/>
</cols>
<sheetData>{"".join(filas_xml)}</sheetData>
<autoFilter ref="A1:O{ultimo}"/>
<dataValidations count="1">
 <dataValidation type="list" errorStyle="stop" allowBlank="0" showErrorMessage="1"
    errorTitle="Estado desconocido" error="Elige Disponible, Separado o Vendido." sqref="B2:B{max(2, ultimo)}">
  <formula1>"{estados}"</formula1>
 </dataValidation>
</dataValidations>
<ignoredErrors>
 <ignoredError sqref="C2:D{max(2, ultimo)} H2:O{max(2, ultimo)}" numberStoredAsText="1"/>
</ignoredErrors>
</worksheet>"""
    instrucciones = "".join(
        f'<row r="{i}">{xml_celda(f"A{i}", frase, 1 if i == 1 else 3, textos)}</row>'
        for i, frase in enumerate(INSTRUCCIONES, 1)
    )
    relaciones = [
        ("rId1", "worksheet", "worksheets/sheet1.xml"),
        ("rId2", "worksheet", "worksheets/sheet2.xml"),
        ("rId3", "styles", "styles.xml"),
    ]
    partes = {
        "xl/workbook.xml": ("sheet.main", f"""<workbook xmlns="{HOJA_NS}" xmlns:r="{REL_NS}">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets><sheet name="Lotes" sheetId="1" r:id="rId1"/><sheet name="Instrucciones" sheetId="2" r:id="rId2"/></sheets>
</workbook>"""),
        "xl/styles.xml": ("styles", ESTILOS),
        "xl/worksheets/sheet1.xml": ("worksheet", hoja),
        "xl/worksheets/sheet2.xml": ("worksheet", f"""<worksheet xmlns="{HOJA_NS}">
<cols><col min="1" max="1" width="117" customWidth="1"/></cols>
<sheetData>{instrucciones}</sheetData></worksheet>"""),
    }
    if textos is not None:
        relaciones.append(("rId4", "sharedStrings", "sharedStrings.xml"))
        elementos = "".join(f'<si><t xml:space="preserve">{escape(texto)}</t></si>' for texto in textos)
        partes["xl/sharedStrings.xml"] = ("sharedStrings", f'<sst xmlns="{HOJA_NS}">{elementos}</sst>')

    with zipfile.ZipFile(ruta, "w") as libro:
        def agregar(nombre, xml):
            info = zipfile.ZipInfo(nombre)
            info.compress_type = zipfile.ZIP_DEFLATED
            libro.writestr(info, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + xml)

        contenido = "".join(
            f'<Override PartName="/{nombre}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.{tipo}+xml"/>'
            for nombre, (tipo, _) in partes.items()
        )
        agregar("[Content_Types].xml", f"""<Types xmlns="{TIPOS_NS}">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
{contenido}</Types>""")
        agregar("_rels/.rels", f"""<Relationships xmlns="{PAQUETE_NS}">
<Relationship Id="rId1" Type="{REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>""")
        enlaces = "".join(
            f'<Relationship Id="{i}" Type="{REL_NS}/{tipo}" Target={quoteattr(destino)}/>'
            for i, tipo, destino in relaciones
        )
        agregar("xl/_rels/workbook.xml.rels", f'<Relationships xmlns="{PAQUETE_NS}">{enlaces}</Relationships>')
        for nombre, (_, contenido) in partes.items():
            agregar(nombre, contenido)


def escribir_csv(ruta, filas, codificacion="utf-8-sig", separador=";"):
    with ruta.open("w", newline="", encoding=codificacion) as archivo:
        salida = csv.writer(archivo, delimiter=separador)
        for fila in filas:
            salida.writerow(str(valor).replace(".", ",") if isinstance(valor, float) and separador != "," else valor
                             for valor in fila)


def columnas_planes(planes):
    """[{meses, inicial, cuota}] → las 8 celdas Inicial/Cuota de 12, 24, 36 y 48 meses (vacías si no hay plan)."""
    por_plazo = {plan["meses"]: plan for plan in planes or []}
    celdas = []
    for meses in PLAZOS:
        plan = por_plazo.get(meses, {})
        celdas += [plan.get("inicial"), plan.get("cuota")]
    return celdas


def fila_de(lote, proyecto, exportado_en=""):
    estado = lote.get("estado", "disponible")
    return [lote["codigo"], estado.capitalize(), lote["area_m2"], lote.get("precio_contado"),
            "", proyecto, exportado_en, *columnas_planes(lote.get("planes"))]


def planes_para(precio):
    # Igual que demo/generar/comercial.mjs: inicial del 20 % (redondeada a S/ 100) y cuotas sin intereses.
    inicial = round(precio * 0.2 / 100) * 100
    return [dict(meses=m, inicial=inicial, cuota=round((precio - inicial) / m, 2)) for m in PLAZOS]


def ejemplos_demo(catalogo):
    """Dos Excel para mostrar la importación en la demo: uno que cambia 10 lotes de la etapa 2 y el mismo con
    dos errores típicos (precio escrito con S/ y separador de miles, y un estado mal escrito)."""
    proyecto = catalogo["proyecto"]
    s2 = [lote for lote in catalogo["lotes"] if lote["codigo"].startswith("S2-")]
    separados = [lote for lote in s2 if lote["estado"] == "separado"]
    disponibles = [lote for lote in s2 if lote["estado"] == "disponible"]
    cambios = []
    for lote in separados[:2]:   # dos separaciones que se concretan
        cambios.append(dict(lote, estado="vendido"))
    for lote in disponibles[:2]:   # dos lotes nuevos separados
        cambios.append(dict(lote, estado="separado"))
    for lote in disponibles[2:8]:   # seis lotes con la lista de precios nueva (+4 %)
        precio = round(lote["precio_contado"] * 1.04 / 100) * 100
        cambios.append(dict(lote, precio_contado=precio, planes=planes_para(precio)))
    filas = [TITULOS, *(fila_de(lote, proyecto) for lote in cambios)]
    escribir_xlsx(BASE / "ejemplos" / "demo-importacion-10-cambios.xlsx", filas)
    con_error = [fila.copy() for fila in filas]
    con_error[4][3] = "S/ " + f"{cambios[3]['precio_contado']:,.0f}"
    con_error[7][1] = "Vendio"
    escribir_xlsx(BASE / "ejemplos" / "demo-importacion-con-error.xlsx", con_error)


def muestras(filas):
    destino = BASE / "pruebas" / "ejemplos"
    destino.mkdir(parents=True, exist_ok=True)
    # Las muestras de prueba no traen planes: cada prueba pone los que necesita.
    primeras = [filas[0], *(fila[:7] + [None] * (len(TITULOS) - 7) for fila in filas[1:4])]
    def con_cambio(indice, valor):
        copia = [fila.copy() for fila in primeras]
        copia[2][indice] = valor
        return copia
    formato_cambiado = [[fila[1], fila[0], *fila[2:]] for fila in primeras]
    for nombre, datos in {
        "lote-inexistente": con_cambio(0, "S1-ZZ-999"),
        "estado-mal-escrito": con_cambio(1, "Vendio"),
        "precio-con-coma": con_cambio(3, "35,000"),
        "precio-con-soles": con_cambio(3, "S/ 35000"),
        "duplicado": [*primeras, primeras[1]],
        "columnas-reordenadas": formato_cambiado,
    }.items():
        escribir_csv(destino / (nombre + ".csv"), datos)
        escribir_xlsx(destino / (nombre + ".xlsx"), datos)

    escribir_xlsx(destino / "excel-formula.xlsx", con_cambio(3, CeldaExcel("35000", formula="30000+5000")))
    escribir_xlsx(destino / "excel-fecha.xlsx", con_cambio(2, CeldaExcel("46000", estilo=6)))
    escribir_xlsx(destino / "excel-moneda.xlsx", con_cambio(3, CeldaExcel("35000", estilo=7)))
    escribir_xlsx(destino / "excel-numero-en-codigo.xlsx", con_cambio(0, 123))
    compartido = con_cambio(4, 'Revisión; dijo "sí"\nsegunda línea')
    compartido[2][0] = f" {compartido[2][0]} "
    compartido[2][1] = " sEpArAdO "
    compartido[2][2] = 120.5
    compartido[2][3] = 34500.75
    compartido[2][7:11] = [10000, 2200.5, None, 0]
    for fila in compartido[1:]:
        fila[6] = "2026-12-09T10:00:00-05:00"
    compartido.extend([[" "], [], [""] * len(TITULOS)])
    escribir_csv(destino / "excel-windows.csv", compartido, "cp1252")
    escribir_csv(destino / "excel-unicode.csv", compartido, "utf-16", "\t")
    escribir_csv(destino / "excel-con-comas.csv", compartido, "utf-8-sig", ",")
    compartido[2][2] = CeldaExcel("120.50000000000001")
    compartido[2][3] = CeldaExcel("3.450075E4")
    escribir_xlsx(destino / "excel-textos-compartidos.xlsx", compartido, con_textos_compartidos=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.parse_args()
    # catalogo.json lo escribe demo/generar/generar.mjs con los lotes ficticios de la demo.
    catalogo = json.loads((BASE / "catalogo.json").read_text(encoding="utf-8"))
    filas = [TITULOS, *(fila_de(lote, catalogo["proyecto"]) for lote in catalogo["lotes"])]
    (BASE / "ejemplos").mkdir(exist_ok=True)
    escribir_csv(BASE / "ejemplos" / "plantilla-ejemplo.csv", filas)
    escribir_xlsx(BASE / "ejemplos" / "plantilla-ejemplo.xlsx", filas)
    ejemplos_demo(catalogo)
    muestras(filas)


if __name__ == "__main__":
    main()
