"""Lee valores y tipos de la hoja Lotes. Las reglas comerciales viven en reglas.ts."""

import io
import json
import posixpath
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path

with Path(__file__).with_name("formato.json").open(encoding="utf-8") as archivo:
    COLUMNAS = json.load(archivo)["columnas"]

MAX_FILAS = 20000
MAX_COLUMNAS = 64
MAX_XML = 16 * 1024 * 1024
REFERENCIA = re.compile(r"([A-Z]{1,3})([1-9][0-9]{0,6})")
REL_NS = (
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "http://purl.oclc.org/ooxml/officeDocument/relationships",
)


class ErrorLectura(ValueError):
    def __init__(self, codigo, mensaje, fila=None, columna=None):
        super().__init__(mensaje)
        self.diagnostico = dict(
            nivel="error", codigo=codigo, fila=fila, columna=columna, mensaje=mensaje
        )


def xml(zip_, nombre):
    parte = zip_.getinfo(nombre)
    if parte.file_size > MAX_XML:
        raise ErrorLectura("ARCHIVO_LIMITE", "El Excel tiene una hoja o tabla de textos demasiado grande. Divide la carga.")
    datos = zip_.read(parte)
    if re.search(rb"<!\s*(?:DOCTYPE|ENTITY)\b", datos.replace(b"\x00", b""), re.I):
        raise ValueError("Declaración XML no admitida")
    return ET.fromstring(datos)


def relaciones(zip_, parte):
    carpeta, nombre = posixpath.split(parte)
    ruta = posixpath.join(carpeta, "_rels", nombre + ".rels")
    raiz = xml(zip_, ruta)
    resultado = {}
    for relacion in raiz.findall("{*}Relationship"):
        if relacion.get("TargetMode") == "External":
            continue
        destino = relacion.attrib["Target"]
        ruta_absoluta = posixpath.normpath(posixpath.join("/", carpeta, destino)).lstrip("/")
        resultado[relacion.attrib["Id"]] = (relacion.attrib["Type"].rsplit("/", 1)[-1], ruta_absoluta)
    return resultado


def ruta_de_tipo(relaciones_, tipo):
    return next((ruta for clase, ruta in relaciones_.values() if clase == tipo), None)


def texto_enriquecido(elemento):
    if elemento is None:
        return ""
    return "".join(t.text or "" for t in elemento.findall("{*}t") + elemento.findall("{*}r/{*}t"))


def tipo_formato(id_formato, formato):
    if id_formato in (9, 10):
        return "porcentaje"
    if id_formato in (5, 6, 7, 8, 41, 42, 43, 44):
        return "moneda"
    if (14 <= id_formato <= 22 or 27 <= id_formato <= 36 or
            45 <= id_formato <= 47 or 50 <= id_formato <= 58 or 71 <= id_formato <= 81):
        return "fecha"
    if re.search(r'S\s*[\\]?/|[$€£¥₽₹](?!-)', formato, re.I):
        return "moneda"
    tokens = re.sub(r'"[^"]*"|[\\_*].', "", formato)
    if re.search(r"\[(?:h+|m+|s+)\]", tokens, re.I):
        return "fecha"
    tokens = re.sub(r"\[[^\]]*\]", "", tokens)
    if "%" in tokens:
        return "porcentaje"
    if tokens.lower() != "general" and re.search(r"[ymdhs]", tokens, re.I):
        return "fecha"
    return "numero"


def estilos(zip_, ruta):
    if ruta is None:
        return ["numero"]
    raiz = xml(zip_, ruta)
    formatos = {
        int(f.attrib["numFmtId"]): f.attrib["formatCode"]
        for f in raiz.findall("{*}numFmts/{*}numFmt")
    }
    ids = [
        int(f.get("numFmtId", "0"))
        for f in raiz.findall("{*}cellXfs/{*}xf")
    ]
    return [tipo_formato(i, formatos.get(i, "")) for i in ids] or ["numero"]


def decimal_excel(valor):
    # Excel conserva 15 cifras significativas aunque a veces serialice más por su representación binaria.
    if len(valor) > 64 or not re.fullmatch(r"-?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?", valor):
        return valor
    numero = Decimal(valor)
    if not -20 <= numero.adjusted() <= 20:
        return valor
    if numero.adjusted() <= 12:
        numero = Decimal(format(numero, ".15g"))
    representacion = format(numero, "f")
    if "." in representacion:
        representacion = representacion.rstrip("0").rstrip(".")
    return "0" if representacion == "-0" else representacion


def celda(elemento, textos, formatos):
    if elemento.find("{*}f") is not None:
        return {"tipo": "formula"}
    tipo = elemento.get("t", "n")
    valor = elemento.findtext("{*}v", default="")
    if tipo == "inlineStr":
        return texto_enriquecido(elemento.find("{*}is"))
    if tipo == "s":
        indice = int(valor)
        if not 0 <= indice < len(textos):
            raise ValueError("Índice fuera de la tabla de textos")
        return textos[indice]
    if tipo == "str":
        return valor
    if tipo == "d":
        return {"tipo": "fecha"}
    if tipo != "n":
        return {"tipo": "invalida"}
    if not valor:
        return ""
    estilo = formatos[int(elemento.get("s", "0"))]
    if estilo != "numero":
        return {"tipo": estilo}
    return {"tipo": "numero", "valor": decimal_excel(valor)}


def posicion(referencia):
    partes = REFERENCIA.fullmatch(referencia)
    if not partes:
        raise ValueError("Referencia de celda inválida")
    letras, fila = partes.groups()
    columna = 0
    for letra in letras:
        columna = columna * 26 + ord(letra) - ord("A") + 1
    return int(fila), columna


def nombre_columna(columna):
    return COLUMNAS[columna - 1] if columna <= len(COLUMNAS) else f"Columna {columna}"


def leer(contenido):
    with zipfile.ZipFile(io.BytesIO(contenido)) as zip_:
        ruta_libro = ruta_de_tipo(relaciones(zip_, ""), "officeDocument")
        if ruta_libro is None:
            raise ValueError("Falta el libro")
        libro = xml(zip_, ruta_libro)
        enlaces = relaciones(zip_, ruta_libro)
        hoja_lotes = next((h for h in libro.findall("{*}sheets/{*}sheet") if h.get("name") == "Lotes"), None)
        if hoja_lotes is None:
            raise ErrorLectura("XLSX_HOJA", "Falta la hoja «Lotes». Usa la plantilla descargada y conserva el nombre de esa hoja.")
        relacion = next((hoja_lotes.get(f"{{{ns}}}id") for ns in REL_NS if hoja_lotes.get(f"{{{ns}}}id")), None)
        clase, ruta_hoja = enlaces[relacion]
        if clase != "worksheet":
            raise ValueError("Lotes no es una hoja de cálculo")
        hoja = xml(zip_, ruta_hoja)
        combinada = hoja.find("{*}mergeCells/{*}mergeCell")
        if combinada is not None:
            fila, columna = posicion(combinada.attrib["ref"].split(":")[0])
            raise ErrorLectura("CELDAS_COMBINADAS", "Separa las celdas combinadas en la hoja Lotes.", fila, nombre_columna(columna))

        ruta_textos = ruta_de_tipo(enlaces, "sharedStrings")
        textos = [] if ruta_textos is None else [
            texto_enriquecido(si) for si in xml(zip_, ruta_textos).findall("{*}si")
        ]
        formatos = estilos(zip_, ruta_de_tipo(enlaces, "styles"))
        filas = []
        fila_previa = 0
        for elemento in hoja.findall("{*}sheetData/{*}row"):
            numero_fila = int(elemento.get("r", str(fila_previa + 1)))
            if numero_fila <= fila_previa:
                raise ValueError("Filas repetidas o desordenadas")
            fila_previa = numero_fila
            celdas = []
            columna_previa = 0
            for entrada in elemento.findall("{*}c"):
                referencia = entrada.get("r")
                fila, columna = posicion(referencia) if referencia else (numero_fila, columna_previa + 1)
                if fila != numero_fila or columna <= columna_previa:
                    raise ValueError("Celdas repetidas o desordenadas")
                columna_previa = columna
                valor = celda(entrada, textos, formatos)
                if valor == "":
                    continue
                if fila > MAX_FILAS or columna > MAX_COLUMNAS:
                    raise ErrorLectura("ARCHIVO_LIMITE", "Hay datos fuera de las primeras 20 000 filas o 64 columnas. Usa la plantilla original.")
                celdas.extend([""] * (columna - 1 - len(celdas)))
                celdas.append(valor)
            filas.append({"fila": numero_fila, "celdas": celdas})
            if len(filas) > MAX_FILAS:
                raise ErrorLectura("ARCHIVO_LIMITE", "El Excel tiene más de 20 000 filas guardadas. Divide la carga.")
    return filas


if __name__ == "__main__":
    try:
        resultado = dict(filas=leer(sys.stdin.buffer.read()), diagnosticos=[])
    except ErrorLectura as error:
        resultado = dict(filas=[], diagnosticos=[error.diagnostico])
    except (ValueError, KeyError, IndexError, InvalidOperation, ET.ParseError, RuntimeError,
            NotImplementedError, OSError, EOFError, UnicodeError, zipfile.BadZipFile):
        error = ErrorLectura("XLSX_LECTURA", "No se pudo leer el Excel. Abre el archivo original y vuelve a guardarlo como .xlsx.")
        resultado = dict(filas=[], diagnosticos=[error.diagnostico])
    json.dump(resultado, sys.stdout)
