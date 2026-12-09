"""Lector de DXF ASCII sin bibliotecas: LWPOLYLINE, POLYLINE, LINE, ARC, CIRCLE, TEXT, MTEXT, INSERT con
ATTRIB del espacio modelo, con sus capas. En las otras capas se cuentan las entidades omitidas."""
import math
import re

from . import geometria as g
from .dibujo import CAPAS_GEOMETRIA, Dibujo, Etiqueta, Forma, PlanoIlegible, normalizar_capa

# $INSUNITS → metros por unidad (0 = sin unidad declarada)
UNIDADES = {1: ("pulgadas", 0.0254), 2: ("pies", 0.3048), 4: ("milímetros", 0.001), 5: ("centímetros", 0.01),
            6: ("metros", 1.0), 14: ("decímetros", 0.1)}


def _decodificar(datos):
    if datos.startswith(b"AutoCAD Binary DXF"):
        raise PlanoIlegible("El DXF es binario: pide al área de diseño que lo exporte como DXF ASCII "
                            "(en AutoCAD: Guardar como → DXF, sin la opción «binario»).")
    if datos[:4] == b"AC10" or datos[:4] == b"AC20":
        raise PlanoIlegible("El archivo es un DWG, no un DXF: pide la exportación a DXF ASCII.")
    if datos.startswith(b"%PDF"):
        raise PlanoIlegible("El archivo es un PDF: los PDF no se leen; pide el DXF o el SVG.")
    for codificacion in ("utf-8-sig", "cp1252"):
        try:
            return datos.decode(codificacion)
        except UnicodeDecodeError:
            continue
    raise PlanoIlegible("No se pudo leer el texto del DXF (ni UTF-8 ni ANSI 1252)")


def _pares(texto):
    lineas = texto.splitlines()
    if len(lineas) % 2:
        lineas = lineas[:-1] if not lineas[-1].strip() else lineas
    if len(lineas) % 2:
        raise PlanoIlegible("El DXF está cortado (número impar de líneas): ¿se copió completo?")
    pares = []
    for i in range(0, len(lineas), 2):
        try:
            codigo = int(lineas[i].strip())
        except ValueError:
            raise PlanoIlegible(f"El DXF no es válido en la línea {i + 1}: se esperaba un código de grupo "
                                f"y hay {lineas[i].strip()[:30]!r}") from None
        pares.append((codigo, lineas[i + 1].strip() if codigo != 1 else lineas[i + 1].rstrip("\r\n"), i + 1))
    return pares


_U = re.compile(r"\\U\+([0-9A-Fa-f]{4})")


def limpiar_texto(t, mtext=False):
    t = _U.sub(lambda m: chr(int(m.group(1), 16)), t)
    t = t.replace("%%c", "Ø").replace("%%C", "Ø").replace("%%d", "°").replace("%%D", "°")
    t = t.replace("%%p", "±").replace("%%P", "±").replace("%%%", "%")
    t = re.sub(r"%%[uUoO]", "", t)
    if mtext:
        t = t.replace("\\P", " ").replace("\\~", " ").replace("\\\\", "\x00")
        t = re.sub(r"\\[ACcFfHhQqTtWw][^;]*;", "", t)
        t = re.sub(r"\\[LlOoKk]", "", t)
        t = re.sub(r"\\S([^;]*)[\^/#]([^;]*);", r"\1/\2", t)
        t = t.replace("{", "").replace("}", "").replace("\x00", "\\")
    return " ".join(t.split())


def _entidades(pares):
    """Recorre la sección ENTITIES y agrupa cada entidad con sus códigos (POLYLINE/INSERT con sus hijos)."""
    seccion = None
    i = 0
    n = len(pares)
    cabecera = {}
    entidades = []
    while i < n:
        codigo, valor, linea = pares[i]
        if codigo == 0 and valor == "SECTION":
            seccion = pares[i + 1][1] if i + 1 < n else None
            i += 2
            continue
        if codigo == 0 and valor == "ENDSEC":
            seccion = None
            i += 1
            continue
        if seccion == "HEADER" and codigo == 9:
            variable = valor
            i += 1
            valores = []
            while i < n and pares[i][0] not in (0, 9):
                valores.append(pares[i][:2])
                i += 1
            cabecera[variable] = valores
            continue
        if seccion == "ENTITIES" and codigo == 0:
            tipo = valor
            datos = []
            i += 1
            while i < n and pares[i][0] != 0:
                datos.append(pares[i][:2])
                i += 1
            entidades.append([tipo, datos, linea, []])
            continue
        i += 1
    # Cuelga los vértices y atributos de la entidad que los contiene.
    agrupadas = []
    padre = None
    for e in entidades:
        if e[0] in ("VERTEX", "ATTRIB"):
            esperado = "POLYLINE" if e[0] == "VERTEX" else "INSERT"
            if padre is None or padre[0] != esperado:
                raise PlanoIlegible(f"{e[0]} sin {esperado} (línea {e[2]} del DXF)")
            padre[3].append(e)
        elif e[0] == "SEQEND":
            padre = None
        else:
            agrupadas.append(e)
            padre = e if e[0] in ("POLYLINE", "INSERT") else None
    if not any(p[0] == 0 and p[1] == "EOF" for p in pares[-3:]):
        raise PlanoIlegible("El DXF está cortado: falta el final (EOF). ¿Se copió completo?")
    return cabecera, agrupadas


def _num(valor, linea):
    try:
        n = float(valor)
        if math.isfinite(n):
            return n
    except (TypeError, ValueError):
        pass
    raise PlanoIlegible(f"Número inválido {valor!r} en el DXF (entidad de la línea {linea})")


def leer(datos):
    texto = _decodificar(datos)
    cabecera, entidades = _entidades(_pares(texto))
    if not entidades:
        raise PlanoIlegible("El DXF no tiene entidades en el espacio modelo (sección ENTITIES vacía)")
    codigo_unidades = None
    for c, v in cabecera.get("$INSUNITS", []):
        if c == 70:
            try:
                codigo_unidades = int(v)
            except ValueError:
                raise PlanoIlegible(f"$INSUNITS inválido en el DXF: {v!r}") from None
    if codigo_unidades not in (0, None) and codigo_unidades not in UNIDADES:
        raise PlanoIlegible(f"$INSUNITS del DXF ({codigo_unidades}) fuera de las unidades soportadas; exporta en metros")
    nombre, factor = UNIDADES.get(codigo_unidades, ("sin unidad declarada", None))
    dib = Dibujo(formato="dxf", eje_y_abajo=False, metros_por_unidad=factor, unidades=nombre)
    if codigo_unidades not in UNIDADES:
        dib.avisos.append("El DXF no declara sus unidades ($INSUNITS): se comprueba con la escala de los hitos.")

    for tipo, datos_e, linea, hijos in entidades:
        d = {}
        multiples = {}
        for c, v in datos_e:
            d.setdefault(c, v)
            multiples.setdefault(c, []).append(v)
        if d.get(67) == "1" or d.get(410, "Model").lower() != "model":
            dib.ignorar(f"{tipo} (espacio papel)")
            continue
        capa = d.get(8, "0")
        origen = f"{tipo} {d.get(5, '')} (línea {linea} del DXF)".replace("  ", " ")
        capa_geometrica = normalizar_capa(capa) in CAPAS_GEOMETRIA
        if capa_geometrica and tipo not in {"LWPOLYLINE", "POLYLINE", "LINE", "ARC", "CIRCLE"}:
            raise PlanoIlegible(f"{origen}: entidad sin contorno soportado en la capa {capa}")
        if capa_geometrica and (_num(d.get(210, "0"), linea) or _num(d.get(220, "0"), linea)):
            raise PlanoIlegible(f"{origen}: contorno inclinado en la capa {capa}; exporta el plano en 2D")
        espejo = d.get(230) is not None and _num(d[230], linea) < 0
        sx = -1.0 if espejo else 1.0

        def punto(codigo=10, campos=d, num_linea=linea):
            return _num(campos.get(codigo), num_linea), _num(campos.get(codigo + 10), num_linea)

        if tipo == "LWPOLYLINE":
            vertices = []
            for c, v in datos_e:
                if c == 10:
                    vertices.append([sx * _num(v, linea), None, 0.0])
                elif c == 20 and vertices:
                    vertices[-1][1] = _num(v, linea)
                elif c == 42 and vertices:
                    vertices[-1][2] = sx * _num(v, linea)
            if int(d.get(90, "-1")) != len(vertices):
                raise PlanoIlegible(f"{origen}: el número declarado de vértices no coincide")
            cerrada = bool(int(d.get(70, "0")) & 1)
            _agregar_polilinea(dib, capa, vertices, cerrada, origen)
        elif tipo == "POLYLINE":
            flags = int(d.get(70, "0"))
            if flags & (2 | 4 | 8 | 16 | 64):
                if capa_geometrica:
                    raise PlanoIlegible(f"{origen}: exporta la polilínea como contorno 2D sin spline ni malla")
                dib.ignorar("POLYLINE de malla 3D")
                continue
            vertices = []
            for _, dv, lv, _ in hijos:
                vd = dict(dv)
                if int(vd.get(70, "0")) & 16:  # punto de control de spline
                    continue
                x, y = punto(10, vd, lv)
                vertices.append([sx * x, y, sx * _num(vd.get(42, "0"), lv)])
            _agregar_polilinea(dib, capa, vertices, bool(flags & 1), origen)
        elif tipo == "LINE":
            p1, p2 = punto(), punto(11)
            dib.formas.append(Forma(capa, False, lambda tol, a=p1, b=p2: [[a, b]], origen))
        elif tipo == "CIRCLE":
            cx, cy = punto()
            cx, r = sx * cx, _num(d.get(40), linea)
            if r <= 0:
                raise PlanoIlegible(f"{origen}: radio no positivo")
            dib.formas.append(Forma(capa, True, lambda tol, cx=cx, cy=cy, r=r: [g.circulo(cx, cy, r, tol)], origen))
        elif tipo == "ARC":
            cx, cy = punto()
            cx, r = sx * cx, _num(d.get(40), linea)
            if r <= 0:
                raise PlanoIlegible(f"{origen}: radio no positivo")
            a0, a1 = math.radians(_num(d.get(50, "0"), linea)), math.radians(_num(d.get(51, "0"), linea))
            if espejo:
                a0, a1 = math.pi - a1, math.pi - a0
            if a1 <= a0:
                a1 += 2 * math.pi
            dib.formas.append(Forma(capa, False, lambda tol, cx=cx, cy=cy, r=r, a0=a0, a1=a1:
                                    [g.arco_centro(cx, cy, r, a0, a1, tol)], origen))
        elif tipo in ("TEXT", "MTEXT"):
            usar_11 = tipo == "TEXT" and (d.get(72, "0") != "0" or d.get(73, "0") != "0") and 11 in d
            x, y = punto(11 if usar_11 else 10)
            crudo = "".join(multiples.get(3, [])) + d.get(1, "") if tipo == "MTEXT" else d.get(1, "")
            dib.etiquetas.append(Etiqueta(capa, (sx * x, y), limpiar_texto(crudo, tipo == "MTEXT"), origen))
        elif tipo == "INSERT":
            x, y = punto()
            atributos = {}
            for _, dv, lv, _ in hijos:
                vd = dict(dv)
                if 2 in vd:
                    tag = vd[2].strip().upper()
                    if tag in atributos:
                        raise PlanoIlegible(f"{origen}: atributo repetido {tag}")
                    atributos[tag] = limpiar_texto(vd.get(1, ""))
            dib.etiquetas.append(Etiqueta(capa, (sx * x, y), d.get(2, ""), origen, atributos))
        elif tipo == "POINT" and normalizar_capa(capa) == "HITOS":
            x, y = punto()
            dib.hitos.append((None, (sx * x, y), origen))
        else:
            dib.ignorar(tipo)
    return dib


def _agregar_polilinea(dib, capa, vertices, cerrada, origen):
    if any(v[1] is None for v in vertices):
        raise PlanoIlegible(f"{origen}: vértice sin coordenada Y")
    if len(vertices) < 2:
        if normalizar_capa(capa) in CAPAS_GEOMETRIA:
            raise PlanoIlegible(f"{origen}: polilínea de menos de dos vértices")
        dib.ignorar("polilínea de menos de dos vértices")
        return
    if not cerrada and len(vertices) > 3 and vertices[0][:2] == vertices[-1][:2]:
        cerrada = True  # cerrada a mano: el último vértice repite el primero
        vertices = vertices[:-1]

    def aplanar(tol, vertices=vertices, cerrada=cerrada):
        pts = [(vertices[0][0], vertices[0][1])]
        tramos = len(vertices) if cerrada else len(vertices) - 1
        for i in range(tramos):
            p1 = (vertices[i][0], vertices[i][1])
            siguiente = vertices[(i + 1) % len(vertices)]
            pts.extend(g.arco_bulge(p1, (siguiente[0], siguiente[1]), vertices[i][2], tol))
        if cerrada:
            pts.pop()  # el último es el primero
        return [pts]

    dib.formas.append(Forma(capa, cerrada, aplanar, origen))
