"""Ajuste 2D del dibujo a UTM y comprobación de los hitos reservados."""
from itertools import combinations
import math

from .geodesia import ZonaUTM, distancia_m, leer_crs
from .geometria import Semejanza

MAX_ERROR_M = 0.50
MAX_ERROR_ESCALA = 0.02
MIN_SEPARACION_M = 5.0
# El hito dibujado en la capa HITOS y el `plano` de hitos.json son el mismo punto: si difieren, el dibujo se
# corrió (o los hitos son de otra revisión). 5 cm absorben el redondeo de las coordenadas exportadas.
MAX_HITO_DIBUJO_M = 0.05
# Un hito de verificación pegado a uno de ajuste no detecta un error en los demás: debe quedar al menos a
# esta fracción de la mayor distancia entre los hitos de ajuste.
MIN_SEPARACION_VERIFICACION = 0.25
UNIDADES = {"m": 1.0, "cm": 0.01, "mm": 0.001, "ft": 0.3048, "in": 0.0254, "dm": 0.1}


def numero_finito(valor):
    return type(valor) in (int, float) and math.isfinite(valor)


def _par(valor, descripcion):
    if not isinstance(valor, list) or len(valor) != 2 or not all(map(numero_finito, valor)):
        raise ValueError(f"{descripcion}: se esperaban dos coordenadas numéricas finitas")
    return tuple(valor)


def _valida_lonlat(punto, zona, nombre):
    lon, lat = punto
    if (not -180 <= lon <= 180 or not -80 <= lat <= 84 or
            abs((lon - math.degrees(zona.lon0) + 180) % 360 - 180) > 6 or
            (lat != 0 and (lat < 0) != zona.sur)):
        raise ValueError(f"{nombre}: fuera del ámbito de {zona} (comprueba el CRS y el orden lon, lat)")


def _en_el_dibujo(nombre, plano, dibujo, factor):
    """El mismo hito dibujado en la capa HITOS: por id (SVG) o, sin id (POINT de DXF), el más cercano."""
    con_nombre = [p for n, p, _ in dibujo.hitos if n == nombre]
    if len(con_nombre) > 1:
        raise ValueError(f"Hito {nombre}: aparece {len(con_nombre)} veces en la capa HITOS del dibujo")
    candidatos = con_nombre or [p for n, p, _ in dibujo.hitos if n is None]
    if not candidatos:
        raise ValueError(f"Hito {nombre}: no está dibujado en la capa HITOS; marca cada hito en el plano "
                         "(un círculo con su id en SVG o un POINT en DXF)")
    distancia = min(math.dist(plano, p) for p in candidatos) * factor
    if distancia > MAX_HITO_DIBUJO_M:
        raise ValueError(f"Hito {nombre}: en el dibujo está a {distancia:.2f} m de su posición en hitos.json "
                         f"(máximo {MAX_HITO_DIBUJO_M:.2f} m). El plano está corrido o los hitos son de otra revisión")


def ajustar(documento, dibujo):
    unidad = documento["unidades"]
    if unidad not in UNIDADES:
        raise ValueError(f"Unidad {unidad!r} no soportada. Usa {', '.join(UNIDADES)}")
    factor = UNIDADES[unidad]
    if dibujo.metros_por_unidad is not None and factor != dibujo.metros_por_unidad:
        raise ValueError(f"Las unidades de los hitos ({unidad}) no coinciden con el DXF ({dibujo.unidades})")

    referencias = documento["hitos"]
    if not isinstance(referencias, list):
        raise ValueError("Se esperaba una lista de hitos")
    zona_declarada = leer_crs(documento["crs"])
    zona = zona_declarada
    hitos = {}
    puntos_ajuste = []
    for ref in referencias:
        nombre = ref["id"]
        if not isinstance(nombre, str) or not nombre.strip() or nombre in hitos:
            raise ValueError(f"Nombre de hito vacío o repetido: {nombre!r}")
        x, y = _par(ref["plano"], f"Hito {nombre} en el plano")
        _en_el_dibujo(nombre, (x, y), dibujo, factor)
        punto = (x, -y if dibujo.eje_y_abajo else y)
        destino = _par(ref["destino"], f"Hito {nombre} en el terreno")
        if zona_declarada is None:
            lon, lat = destino
            if not -180 <= lon <= 180 or not -80 <= lat <= 84:
                raise ValueError(f"Hito {nombre}: longitud/latitud fuera de rango UTM (usa [lon, lat])")
            zona = zona or ZonaUTM.para(lon, lat)
            _valida_lonlat(destino, zona, nombre)
            utm = zona.a_utm(*destino)
        else:
            e, n = destino
            if not (100000 <= e <= 900000 and 0 <= n <= 10000000):
                raise ValueError(f"Hito {nombre}: coordenadas fuera de rango de {zona}")
            utm = destino
            destino = zona.a_lonlat(*utm)
            _valida_lonlat(destino, zona, nombre)
        uso = ref["uso"]
        if uso == "ajuste":
            puntos_ajuste.append((punto, utm))
        elif uso != "verificacion":
            raise ValueError(f"Hito {nombre}: usa 'ajuste' o 'verificacion'")
        hitos[nombre] = (uso, punto, utm, destino)

    if len(puntos_ajuste) < 2 or len(hitos) == len(puntos_ajuste):
        raise ValueError("Se exigen dos hitos para ajuste y al menos un hito independiente para verificación")
    for (id1, (_, p1, u1, _)), (id2, (_, p2, u2, _)) in combinations(hitos.items(), 2):
        if min(math.dist(p1, p2) * factor, math.dist(u1, u2)) < MIN_SEPARACION_M:
            raise ValueError(f"Los hitos {id1} y {id2} deben estar separados al menos {MIN_SEPARACION_M:g} m")
    extension = max(math.dist(p1, p2) for (p1, _), (p2, _) in combinations(puntos_ajuste, 2))
    for nombre, (uso, punto, _, _) in hitos.items():
        if uso == "verificacion" and min(math.dist(punto, p) for p, _ in puntos_ajuste) < MIN_SEPARACION_VERIFICACION * extension:
            raise ValueError(f"Hito {nombre} (verificación): está demasiado cerca de un hito de ajuste para detectar "
                             f"un error en los otros; debe quedar al menos a {MIN_SEPARACION_VERIFICACION:.0%} "
                             f"de la distancia entre los hitos de ajuste ({extension * factor:.0f} m)")
    origen, destino = zip(*puntos_ajuste)
    ajuste = Semejanza.ajustar(origen, destino)
    if not math.isfinite(ajuste.escala) or abs(ajuste.escala / factor - 1) > MAX_ERROR_ESCALA:
        raise ValueError(f"La escala del ajuste ({ajuste.escala:.6g} m por unidad) difiere más de "
                         f"{MAX_ERROR_ESCALA:.0%} de la unidad {unidad}; revisa unidades e hitos")

    errores = []
    mediciones = []
    for nombre, (uso, punto, _, referencia) in hitos.items():
        estimado = zona.a_lonlat(*ajuste(punto))
        error = distancia_m(estimado, referencia)
        if error > MAX_ERROR_M:
            errores.append(f"Hito {nombre} ({uso}): desplazamiento {error:.3f} m, máximo {MAX_ERROR_M:.2f} m")
        mediciones.append({"id": nombre, "uso": uso, "desplazamiento_m": round(error, 4)})
    if errores:
        raise ValueError("\n".join(errores))

    def proyectar(p):
        x, y = p
        return zona.a_lonlat(*ajuste((x, -y if dibujo.eje_y_abajo else y)))

    informe = {"crs_ajuste": zona.epsg, "metros_por_unidad": round(ajuste.escala, 9),
               "giro_grados": round(ajuste.giro_grados, 6), "hitos": mediciones}
    return proyectar, ajuste.escala, informe
