"""Une los contornos del plano con el catálogo y mide la geometría que se entregará."""
from collections import defaultdict
import math
import re

from . import geometria as g
from .dibujo import CAPAS_GEOMETRIA, normalizar_capa
from .geodesia import a_metros_locales, distancia_m
from .hitos import ajustar, numero_finito

CODIGO = re.compile(r"[A-Z0-9]+-[A-Z0-9]+-[A-Z0-9]+")
CODIGO_CORTO = re.compile(r"[A-Z0-9]+-[A-Z0-9]+")
SECTOR = re.compile(r"[A-Z0-9]+")
PROYECTO = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
DECIMALES = 6
CUERDA_M = 0.05
MAX_ERROR_AREA_M2 = 1
MAX_ERROR_AREA_REL = 0.03
CAPAS_PUBLICAS = tuple(CAPAS_GEOMETRIA.values())[1:]


def _catalogo(catalogo, proyecto, sector):
    if not isinstance(proyecto, str) or not PROYECTO.fullmatch(proyecto):
        raise ValueError("El proyecto debe ser un código en minúsculas, por ejemplo brisas-de-arenisca")
    if not isinstance(sector, str) or not SECTOR.fullmatch(sector):
        raise ValueError("El sector debe ser un código en mayúsculas, por ejemplo S1")
    if catalogo["proyecto"] != proyecto:
        raise ValueError("El proyecto del catálogo y el de los hitos son distintos")
    areas = {}
    for fila in catalogo["filas"]:
        codigo = fila["codigo"]
        if not isinstance(codigo, str) or not CODIGO.fullmatch(codigo) or not codigo.startswith(sector + "-"):
            raise ValueError(f"Código de catálogo inválido para {sector}: {codigo!r}")
        if codigo in areas:
            raise ValueError(f"Código repetido en el catálogo: {codigo}")
        area = fila.get("area_m2")
        if not numero_finito(area) or area <= 0:
            raise ValueError(f"Área de catálogo inválida para {codigo}: {area!r}")
        areas[codigo] = area
    if not areas:
        raise ValueError("El catálogo no tiene filas para el sector")
    return areas


def _codigo(texto, sector):
    if texto and CODIGO.fullmatch(texto):
        return texto
    if texto and CODIGO_CORTO.fullmatch(texto):
        return f"{sector}-{texto}"
    return None


def _etiquetas(dibujo, sector):
    for e in dibujo.etiquetas:
        if normalizar_capa(e.capa) != "TEXTOS":
            continue
        datos = e.atributos
        codigos = set()
        if "CODIGO" in datos:
            codigo = _codigo(datos["CODIGO"], sector)
            if not codigo:
                raise ValueError(f"{e.origen}: atributo CODIGO inválido: {datos['CODIGO']!r}")
            codigos.add(codigo)
        if "MANZANA" in datos or "LOTE" in datos:
            manzana, lote = datos.get("MANZANA", ""), datos.get("LOTE", "")
            if not SECTOR.fullmatch(manzana) or not SECTOR.fullmatch(lote):
                raise ValueError(f"{e.origen}: el bloque requiere atributos MANZANA y LOTE válidos")
            codigos.add(f"{sector}-{manzana}-{lote}")
        if datos:
            if len(codigos) > 1:
                raise ValueError(f"{e.origen}: los atributos del bloque identifican lotes distintos")
            codigo = next(iter(codigos), None)
        else:
            codigo = _codigo(e.texto, sector)
        if codigo:
            yield codigo, e


def _asignar_codigos(dibujo, lotes, sector, escala):
    # Se compara en las coordenadas del dibujo, antes de proyectar o redondear.
    cajas = [g.caja(pts) for _, pts in lotes]
    etiquetas = defaultdict(list)
    for codigo, e in _etiquetas(dibujo, sector):
        x, y = e.punto
        encontrados = [i for i, (x1, y1, x2, y2) in enumerate(cajas)
                       if x1 < x < x2 and y1 < y < y2 and g.dentro(e.punto, lotes[i][1])
                       and g.distancia_a_linea(e.punto, lotes[i][1] + lotes[i][1][:1]) * escala > 0.001]
        if len(encontrados) != 1:
            raise ValueError(f"{e.origen}: etiqueta {codigo} debe quedar dentro de un solo lote; "
                             f"se encontraron {len(encontrados)}")
        etiquetas[encontrados[0]].append(codigo)

    codigos = []
    vistos = set()
    for i, (forma, _) in enumerate(lotes):
        ids = etiquetas[i]
        explicito = _codigo(forma.codigo, sector)
        if len(ids) > 1 or (explicito and ids and explicito != ids[0]):
            raise ValueError(f"{forma.origen}: códigos de lote en conflicto ({', '.join(ids + ([explicito] if explicito else []))})")
        codigo = explicito or (ids[0] if ids else None)
        if not codigo:
            raise ValueError(f"{forma.origen}: polígono sin código de lote; coloca su rótulo dentro del contorno")
        if not codigo.startswith(sector + "-"):
            raise ValueError(f"{forma.origen}: el código {codigo} pertenece a otro sector")
        if codigo in vistos:
            raise ValueError(f"ID repetido: {codigo} ({forma.origen})")
        vistos.add(codigo)
        codigos.append(codigo)
    return codigos


def _centro(pts):
    """Centroide de área de un anillo (en coordenadas del dibujo)."""
    a = cx = cy = 0.0
    for (x1, y1), (x2, y2) in zip(pts, pts[1:] + pts[:1]):
        f = x1 * y2 - x2 * y1
        a, cx, cy = a + f, cx + (x1 + x2) * f, cy + (y1 + y2) * f
    return (cx / (3 * a), cy / (3 * a)) if a else pts[0]


def _topologia(codigos, lotes, manzanas):
    """El área cuadra aunque un lote esté encima de otro o fuera de su manzana: eso lo mira la topología.
    Se usa el centroide de cada lote (si cae dentro de su propio contorno, que es lo normal en un lote)."""
    cajas = [g.caja(pts) for _, pts in lotes]
    cajas_mz = [(g.caja(pts), pts) for forma, pts in manzanas if forma.cerrada]
    errores = []
    for i, (codigo, (_, pts)) in enumerate(zip(codigos, lotes)):
        c = _centro(pts)
        if not g.dentro(c, pts):
            continue
        x, y = c
        encima = [codigos[j] for j, (x1, y1, x2, y2) in enumerate(cajas)
                  if j != i and x1 < x < x2 and y1 < y < y2 and g.dentro(c, lotes[j][1])]
        if encima:
            errores.append(f"{codigo}: se superpone con {', '.join(encima)}")
        if cajas_mz and not any(x1 < x < x2 and y1 < y < y2 and g.dentro(c, mz)
                                for (x1, y1, x2, y2), mz in cajas_mz):
            errores.append(f"{codigo}: queda fuera de toda manzana")
    if errores:
        raise ValueError(f"{len(errores)} problema(s) de topología (¿un lote corrido?):\n" + "\n".join(errores[:20]))


def _puntos(forma, capa, escala):
    if capa != "calles" and not forma.cerrada:
        raise ValueError(f"{forma.origen}: contorno abierto en {capa}; cierra la polilínea o el path")
    try:
        [pts] = forma.aplanar(CUERDA_M / escala)
    except (ValueError, ArithmeticError) as error:
        raise ValueError(f"{forma.origen}: {error}") from error
    pts = g.sin_repetidos(pts, forma.cerrada)
    if not all(math.isfinite(x) and math.isfinite(y) for x, y in pts):
        raise ValueError(f"{forma.origen}: coordenadas fuera de rango")
    if len(pts) < (3 if forma.cerrada else 2):
        raise ValueError(f"{forma.origen}: geometría sin suficientes vértices distintos")
    return pts


def _anillo_m(puntos, origen):
    if len(puntos) < 3:
        raise ValueError(f"{origen}: polígono colapsado al redondear a {DECIMALES} decimales")
    metros = a_metros_locales(puntos)
    area = g.area_firmada(metros)
    if abs(area) < 1e-6 or g.se_autointersecta(metros):
        raise ValueError(f"{origen}: polígono de área cero, con lados cruzados o con lados que se tocan")
    return area


def _geometria(forma, pts, proyectar, origen):
    lonlat = [proyectar(p) for p in pts]
    if not all(-180 <= lon <= 180 and -80 <= lat <= 84 for lon, lat in lonlat):
        raise ValueError(f"{origen}: la transformación sacó coordenadas del ámbito UTM")
    redondeados = [(round(lon, DECIMALES) or 0, round(lat, DECIMALES) or 0) for lon, lat in lonlat]
    max_error = max(distancia_m(p, q) for p, q in zip(lonlat, redondeados))
    coords = g.sin_repetidos(redondeados, forma.cerrada)
    if not forma.cerrada:
        if len(coords) < 2:
            raise ValueError(f"{origen}: línea colapsada al redondear a {DECIMALES} decimales")
        return {"type": "LineString", "coordinates": coords}, None, None, max_error

    area_original = _anillo_m(lonlat, origen)
    area_publicada = _anillo_m(coords, f"{origen} al redondear a {DECIMALES} decimales")
    if area_publicada < 0:
        coords.reverse()
    coords.append(coords[0])
    return {"type": "Polygon", "coordinates": [coords]}, abs(area_original), abs(area_publicada), max_error


def convertir(dibujo, controles, catalogo):
    proyecto, sector = controles["proyecto"], controles["sector"]
    areas = _catalogo(catalogo, proyecto, sector)
    proyectar, escala, informe = ajustar(controles, dibujo)
    capas = defaultdict(list)
    for forma in dibujo.formas:
        capa = CAPAS_GEOMETRIA.get(normalizar_capa(forma.capa))
        if capa:
            capas[capa].append((forma, _puntos(forma, capa, escala)))
    faltan = [c for c in (*CAPAS_PUBLICAS, "lotes") if c not in capas]
    if faltan:
        raise ValueError(f"Faltan contornos o líneas en las capas: {', '.join(faltan)}")

    lotes = capas["lotes"]
    codigos = _asignar_codigos(dibujo, lotes, sector, escala)
    sin_fila = sorted(set(codigos) - areas.keys())
    sin_poligono = sorted(areas.keys() - set(codigos))
    if sin_fila or sin_poligono:
        errores = []
        for descripcion, codigos_faltantes in (("Polígono sin fila", sin_fila), ("Fila sin polígono", sin_poligono)):
            if codigos_faltantes:
                errores.append(f"{descripcion} ({len(codigos_faltantes)}): {', '.join(codigos_faltantes[:20])}")
        raise ValueError("\n".join(errores))

    plano = {"type": "FeatureCollection", "proyecto": proyecto, "sector": sector, "features": [],
             "contexto": {"type": "FeatureCollection", "features": []}}
    mediciones, errores_area = [], []
    max_error_v = 0.0
    for codigo, (forma, pts) in zip(codigos, lotes):
        geometria, area_original, area_publicada, error_v = _geometria(forma, pts, proyectar, codigo)
        plano["features"].append({"type": "Feature", "id": codigo, "properties": {"id": codigo}, "geometry": geometria})
        max_error_v = max(max_error_v, error_v)
        esperada = areas[codigo]
        umbral = max(MAX_ERROR_AREA_M2, MAX_ERROR_AREA_REL * esperada)
        delta = area_publicada - esperada
        delta_original = area_original - esperada
        if max(abs(delta), abs(delta_original)) > umbral:
            errores_area.append(f"{codigo}: área de catálogo {esperada:.2f} m², dibujo {area_original:.2f} m², "
                                f"GeoJSON {area_publicada:.2f} m², diferencia permitida {umbral:.2f} m²")
        mediciones.append({"id": codigo, "catalogo_m2": esperada, "dibujo_m2": round(area_original, 4),
                           "geojson_m2": round(area_publicada, 4), "diferencia_m2": round(delta, 4),
                           "diferencia_pct": round(delta / esperada * 100, 4),
                           "redondeo_m2": round(area_publicada - area_original, 4)})

    # Después de validar cada contorno (lados cruzados, área cero): su mensaje es más preciso.
    _topologia(codigos, lotes, capas["manzanas"])
    if errores_area:
        raise ValueError(f"{len(errores_area)} lote(s) superan el umbral de área:\n" + "\n".join(errores_area[:20]))

    for capa in CAPAS_PUBLICAS:
        for forma, pts in capas[capa]:
            geometria, _, _, error_v = _geometria(forma, pts, proyectar, forma.origen)
            propiedades = {"capa": capa}
            if forma.nombre:
                propiedades["nombre"] = forma.nombre
            plano["contexto"]["features"].append({"type": "Feature", "properties": propiedades, "geometry": geometria})
            max_error_v = max(max_error_v, error_v)

    plano["features"].sort(key=lambda f: f["id"])
    informe.update({"formato": dibujo.formato, "unidades_dibujo": dibujo.unidades,
                    "lotes": sorted(mediciones, key=lambda f: f["id"]),
                    "contexto": {c: len(capas[c]) for c in CAPAS_PUBLICAS},
                    "max_redondeo_vertice_m": round(max_error_v, 4),
                    "avisos": dibujo.avisos, "entidades_omitidas": dibujo.ignorados})
    return plano, informe
