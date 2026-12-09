"""Convierte un sector SVG o DXF ASCII en GeoJSON WGS84 y emite un informe JSON."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile
from xml.etree import ElementTree

from conversor import lector_dxf, lector_svg
from conversor.sector import convertir
from verificar_plano import verificar

MAX_BYTES = 300_000


def ejecutar(entrada, ruta_hitos, ruta_catalogo, salida):
    hitos = json.loads(ruta_hitos.read_bytes())
    catalogo = json.loads(ruta_catalogo.read_bytes())
    formato = entrada.suffix.lower()
    if formato == ".dxf":
        dibujo = lector_dxf.leer(entrada.read_bytes())
    elif formato == ".svg":
        dibujo = lector_svg.leer(entrada.read_bytes(), hitos["proyecto"], hitos["sector"])
    else:
        raise ValueError("La entrada debe ser un SVG vectorial o DXF ASCII")
    plano, informe = convertir(dibujo, hitos, catalogo)
    datos = (json.dumps(plano, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n").encode("utf-8")
    if len(datos) >= MAX_BYTES:
        raise ValueError(f"El GeoJSON ocupa {len(datos)} bytes; el límite es menos de {MAX_BYTES}. "
                         "Pide una exportación con menos vértices y revisa qué capas se incluyeron.")

    sector = plano["sector"]
    nombre = f"{sector}.{sha256(datos).hexdigest()[:16]}.geojson"
    salida.mkdir(parents=True, exist_ok=True)
    tmp = NamedTemporaryFile(dir=salida, suffix=".geojson", delete=False)
    temporal = Path(tmp.name)
    try:
        with tmp:
            tmp.write(datos)
        cantidad = verificar(catalogo, temporal, sector)
        temporal.replace(salida / nombre)
    finally:
        temporal.unlink(missing_ok=True)

    informe.update({"proyecto": plano["proyecto"], "sector": sector, "archivo": nombre,
                    "bytes": len(datos), "cantidad_lotes": cantidad})
    return informe


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("plano", type=Path)
    parser.add_argument("hitos", type=Path)
    parser.add_argument("catalogo", type=Path)
    parser.add_argument("--salida", type=Path, required=True, help="directorio para el GeoJSON con hash")
    args = parser.parse_args()
    try:
        informe = ejecutar(args.plano, args.hitos, args.catalogo, args.salida)
    except KeyError as error:
        sys.exit(f"Conversión rechazada: falta el campo {error} en los hitos o el catálogo")
    except (ValueError, OSError, ElementTree.ParseError, TypeError, ArithmeticError) as error:
        sys.exit(f"Conversión rechazada: {error}")
    print(json.dumps(informe, ensure_ascii=False, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
