"""SVG vectorial con capas y coordenadas en el sistema del viewBox."""
import math
import re
from xml.etree import ElementTree as ET

from . import geometria as g
from .dibujo import CAPAS_GEOMETRIA, Dibujo, Etiqueta, Forma, PlanoIlegible, normalizar_capa

SVG = "{http://www.w3.org/2000/svg}"
INKSCAPE = "{http://www.inkscape.org/namespaces/inkscape}"
NUMERO = r"[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?"
TOKEN = re.compile(rf"{NUMERO}|[A-Za-z]|[,\s]+")
TRANSFORMACION = re.compile(r"[,\s]*([A-Za-z]+)\s*\(([^()]*)\)")
GEOMETRIA_CSS = re.compile(r"(?:^|[{;])\s*(?:clip-path|mask|transform|d)\s*:", re.IGNORECASE)
IDENTIDAD = (1, 0, 0, 1, 0, 0)
ARGUMENTOS = {"M": 2, "L": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "T": 2, "A": 7}


def _tokens(texto):
    posicion = 0
    while posicion < len(texto):
        m = TOKEN.match(texto, posicion)
        if not m:
            raise PlanoIlegible(f"SVG: expresión inválida cerca de {texto[posicion:posicion + 25]!r}")
        token = m[0]
        posicion = m.end()
        if not token[0].isspace() and token[0] != ",":
            yield token


def _numero(token):
    try:
        n = float(token)
        if math.isfinite(n):
            return n
    except ValueError:
        pass
    raise PlanoIlegible(f"SVG: número inválido {token!r}")


def _numeros(texto):
    return [_numero(token) for token in _tokens(texto)]


def _componer(m, n):
    a, b, c, d, e, f = m
    x, y, u, v, p, q = n
    return (a * x + c * y, b * x + d * y, a * u + c * v, b * u + d * v,
            a * p + c * q + e, b * p + d * q + f)


def _aplicar(m, punto):
    a, b, c, d, e, f = m
    x, y = punto
    return a * x + c * y + e, b * x + d * y + f


def _matriz(nombre, v):
    if nombre == "matrix" and len(v) == 6:
        return v
    if nombre == "translate" and len(v) in (1, 2):
        return (1, 0, 0, 1, v[0], v[1] if len(v) == 2 else 0)
    if nombre == "scale" and len(v) in (1, 2):
        return (v[0], 0, 0, v[-1], 0, 0)
    if nombre == "rotate" and len(v) in (1, 3):
        r = math.radians(v[0])
        c, s = math.cos(r), math.sin(r)
        x, y = v[1:] if len(v) == 3 else (0, 0)
        return (c, s, -s, c, x - c * x + s * y, y - s * x - c * y)
    if nombre in {"skewX", "skewY"} and len(v) == 1:
        k = math.tan(math.radians(v[0]))
        return (1, 0, k, 1, 0, 0) if nombre == "skewX" else (1, k, 0, 1, 0, 0)
    raise PlanoIlegible(f"SVG: transformación inválida {nombre}({v})")


def _transformacion(texto):
    matriz = IDENTIDAD
    while texto.strip():
        m = TRANSFORMACION.match(texto)
        if not m:
            raise PlanoIlegible(f"SVG: transformación inválida cerca de {texto[:40]!r}")
        matriz = _componer(matriz, _matriz(m[1], _numeros(m[2])))
        texto = texto[m.end():]
    a, b, c, d, _, _ = matriz
    if not all(map(math.isfinite, matriz)) or a * d == b * c:
        raise PlanoIlegible("SVG: transformación singular o fuera de rango")
    return matriz


def _ordenes_path(texto):
    tokens = list(_tokens(texto))
    if not tokens or tokens[0] not in ("M", "m"):
        raise PlanoIlegible("SVG: el path debe comenzar con M o m")
    i, orden = 0, None
    while i < len(tokens):
        if tokens[i].isalpha():
            orden = tokens[i]
            i += 1
        mayuscula = orden.upper() if orden else ""
        if mayuscula == "Z":
            if i != len(tokens):
                raise PlanoIlegible("SVG: exporta cada contorno en un path separado, sin huecos ni subtramos")
            yield orden, []
            return
        n = ARGUMENTOS.get(mayuscula)
        if n is None or i + n > len(tokens):
            raise PlanoIlegible(f"SVG: comando de path inválido o incompleto {orden!r}")
        args = tokens[i:i + n]
        if mayuscula == "A" and any(args[j] not in ("0", "1") for j in (3, 4)):
            raise PlanoIlegible("SVG: el arco requiere indicadores de 0 o 1 separados por espacios")
        yield orden, list(map(_numero, args))
        i += n
        if mayuscula == "M":
            orden = "l" if orden.islower() else "L"


def _aplanar_path(ordenes, tol):
    pts = []
    actual = (0, 0)
    control_cubico = control_cuadratico = None
    for orden, v in ordenes:
        op = orden.upper()
        if op == "Z":
            break
        x, y = actual
        ox, oy = actual if orden.islower() else (0, 0)

        def punto(i):
            return v[i] + ox, v[i + 1] + oy

        def reflejar(control):
            return (2 * x - control[0], 2 * y - control[1]) if control is not None else actual

        cubico = cuadratico = None
        if op == "M" and pts:
            raise PlanoIlegible("SVG: exporta cada contorno en un path separado, sin huecos ni subtramos")
        if op == "H":
            nuevos = [(v[0] + ox, y)]
        elif op == "V":
            nuevos = [(x, v[0] + oy)]
        elif op in {"C", "S"}:
            primero = punto(0) if op == "C" else reflejar(control_cubico)
            cubico = punto(len(v) - 4)
            nuevos = g.bezier([actual, primero, cubico, punto(len(v) - 2)], tol)
        elif op in {"Q", "T"}:
            cuadratico = punto(0) if op == "Q" else reflejar(control_cuadratico)
            nuevos = g.bezier([actual, cuadratico, punto(len(v) - 2)], tol)
        elif op == "A":
            nuevos = g.arco_svg(actual, *v[:5], punto(5), tol) or [actual]
        else:
            nuevos = [punto(0)]
        control_cubico, control_cuadratico = cubico, cuadratico
        pts.extend(nuevos)
        actual = nuevos[-1]
    return pts


def _forma(e, tipo, capa, matriz, origen):
    if tipo == "path":
        ordenes = list(_ordenes_path(e.get("d", "")))
        cerrada = ordenes[-1][0].upper() == "Z"

        def original(tol):
            return _aplanar_path(ordenes, tol)
    elif tipo == "circle":
        x, y, r = (_numero(e.get(k, "0")) for k in ("cx", "cy", "r"))
        if r <= 0:
            raise PlanoIlegible(f"{origen}: radio no positivo")
        cerrada = True

        def original(tol):
            return g.circulo(x, y, r, tol)
    else:
        claves = {"line": ("x1", "y1", "x2", "y2"), "rect": ("x", "y", "width", "height")}
        if tipo in claves:
            x, y, u, v = (_numero(e.get(k, "0")) for k in claves[tipo])
            puntos = [(x, y), (u, v)]
            if tipo == "rect":
                if u <= 0 or v <= 0 or any(_numero(e.get(k, "0")) for k in ("rx", "ry")):
                    raise PlanoIlegible(f"{origen}: exporta el rectángulo como contorno poligonal")
                puntos = [(x, y), (x + u, y), (x + u, y + v), (x, y + v)]
        elif tipo in {"polygon", "polyline"}:
            coords = _numeros(e.get("points", ""))
            if len(coords) % 2:
                raise PlanoIlegible(f"{origen}: coordenada sin pareja")
            puntos = list(zip(coords[::2], coords[1::2]))
        else:
            raise PlanoIlegible(f"{origen}: exporta el elemento como contorno o línea vectorial")
        cerrada = tipo in {"polygon", "rect"}

        def original(tol):
            return puntos

    a, b, c, d, _, _ = matriz
    escala_maxima = math.sqrt(max(a * a + b * b + abs(a * c + b * d),
                                 c * c + d * d + abs(a * c + b * d)))
    if escala_maxima <= 0 or not math.isfinite(escala_maxima):
        raise PlanoIlegible(f"{origen}: escala de transformación fuera de rango")

    def aplanar(tol):
        return [[_aplicar(matriz, pt) for pt in original(tol / escala_maxima)]]

    return Forma(capa, cerrada, aplanar, origen, codigo=e.get("id"),
                 nombre=e.get("data-nombre"))


def leer(datos, proyecto, sector):
    raiz = ET.fromstring(datos)
    if raiz.tag != SVG + "svg":
        raise PlanoIlegible("Se esperaba un SVG vectorial")
    for clave, esperado in (("data-proyecto", proyecto), ("data-sector", sector)):
        if clave in raiz.attrib and raiz.get(clave) != esperado:
            raise PlanoIlegible(f"SVG: {clave} no coincide con {esperado}")
    dibujo = Dibujo("svg", True, None, "unidades del viewBox")
    ids = set()
    for e in raiz.iter(SVG + "style"):
        if GEOMETRIA_CSS.search(e.text or ""):
            raise PlanoIlegible("SVG: materializa los recortes, máscaras o transformaciones CSS en los contornos")

    def visitar(e, capa, padre, geometria_modificada=False):
        if not e.tag.startswith(SVG):
            return
        tipo = e.tag.removeprefix(SVG)
        if tipo in {"defs", "metadata", "title", "desc"}:
            return
        identificador = e.get("id")
        if identificador:
            if identificador in ids:
                raise PlanoIlegible(f"SVG: ID repetido {identificador}")
            ids.add(identificador)
        capa_nueva = normalizar_capa(e.get("data-capa") or e.get(INKSCAPE + "label") or identificador)
        if capa_nueva in CAPAS_GEOMETRIA or capa_nueva in {"TEXTOS", "HITOS"}:
            capa = capa_nueva
        if tipo not in {"svg", "g"} and capa not in CAPAS_GEOMETRIA and capa not in {"TEXTOS", "HITOS"}:
            dibujo.ignorar(tipo)
            return
        matriz = _componer(padre, _transformacion(e.get("transform", "")))
        origen = f"SVG <{tipo}>" + (f" {identificador}" if identificador else f" en capa {capa}")
        if capa == "HITOS" and tipo not in {"svg", "g"}:
            if tipo != "circle":
                dibujo.ignorar(tipo)
                return
            centro = tuple(_numero(e.get(k, "0")) for k in ("cx", "cy"))
            dibujo.hitos.append((identificador, _aplicar(matriz, centro), origen))
            return
        geometria_modificada = (geometria_modificada or bool(GEOMETRIA_CSS.search(e.get("style", "")))
                                or any(e.get(a, "none") != "none" for a in ("clip-path", "mask")))
        if tipo == "g" or e is raiz:
            for hijo in e:
                visitar(hijo, capa, matriz, geometria_modificada)
        elif capa in CAPAS_GEOMETRIA:
            if geometria_modificada:
                raise PlanoIlegible(f"{origen}: materializa los recortes, máscaras o transformaciones CSS")
            dibujo.formas.append(_forma(e, tipo, capa, matriz, origen))
        elif tipo == "text":
            punto = tuple(_numero(e.get(k, "0")) for k in ("x", "y"))
            dibujo.etiquetas.append(Etiqueta(capa, _aplicar(matriz, punto), "".join(e.itertext()).strip(), origen))

    visitar(raiz, "", IDENTIDAD)
    return dibujo
