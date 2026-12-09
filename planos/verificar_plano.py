"""Compara un archivo de sector con un catálogo obtenido mediante exportar_lotes."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sys
from xml.etree import ElementTree as ET


def exigir(condicion, mensaje):
    if not condicion:
        raise ValueError(mensaje)


def ids_geometria(archivo, proyecto, sector):
    if archivo.suffix.lower() in {".geojson", ".json"}:
        plano = json.loads(archivo.read_bytes())
        exigir(plano["type"] == "FeatureCollection", "Se esperaba FeatureCollection")
        exigir((plano["proyecto"], plano["sector"]) == (proyecto, sector), "Proyecto o sector distinto")
        for feature in plano["features"]:
            exigir(feature["type"] == "Feature" and feature["geometry"]["type"] in {"Polygon", "MultiPolygon"},
                   "Cada lote debe ser una geometría poligonal")
            yield feature.get("id")
    else:
        exigir(archivo.suffix.lower() == ".svg", "Se esperaba GeoJSON o SVG")
        raiz = ET.parse(archivo).getroot()
        ns = "{http://www.w3.org/2000/svg}"
        exigir(raiz.tag == ns + "svg", "Se esperaba un SVG")
        exigir((raiz.get("data-proyecto"), raiz.get("data-sector")) == (proyecto, sector),
               "Proyecto o sector distinto")
        todos = [e.get("id") for e in raiz.iter() if e.get("id") is not None]
        exigir(len(todos) == len(set(todos)), "ID repetido en el SVG")
        grupo = raiz.find(".//" + ns + "g[@id='lotes']")
        exigir(grupo is not None, "Falta el grupo de lotes")
        for e in grupo.iter():
            if e.tag != ns + "g":
                exigir(e.tag in {ns + "polygon", ns + "path"}, "Elemento inesperado en el grupo de lotes")
                yield e.get("id")


def verificar(catalogo, archivo, sector):
    proyecto = catalogo["proyecto"]
    filas = [f["codigo"] for f in catalogo["filas"] if f["codigo"].split("-")[0] == sector]
    exigir(filas and len(filas) == len(set(filas)), "Sector sin filas o con códigos repetidos en el catálogo")
    ids = list(ids_geometria(archivo, proyecto, sector))
    exigir(all(isinstance(c, str) and c for c in ids), "Polígono sin id")
    repetidos = sorted(c for c, n in Counter(ids).items() if n > 1)
    sin_fila = sorted(set(ids) - set(filas))
    sin_poligono = sorted(set(filas) - set(ids))
    errores = [f"{titulo}: {', '.join(lista)}" for titulo, lista in (
        ("ID repetido", repetidos), ("Polígono sin fila", sin_fila), ("Fila sin polígono", sin_poligono)
    ) if lista]
    exigir(not errores, "\n".join(errores))
    return len(ids)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("catalogo", type=Path)
    parser.add_argument("sector")
    parser.add_argument("plano", type=Path)
    args = parser.parse_args()
    try:
        cantidad = verificar(json.loads(args.catalogo.read_bytes()), args.plano, args.sector)
        print(f"{args.sector}: {cantidad} polígonos coinciden con el catálogo")
    except (ValueError, KeyError, OSError, ET.ParseError, TypeError) as error:
        sys.exit(str(error))
