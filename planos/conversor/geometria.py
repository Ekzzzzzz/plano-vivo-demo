"""Geometría plana: áreas, punto en polígono, curvas a segmentos y el ajuste de semejanza de los hitos."""
import math


def area_firmada(pts):
    """Área con signo (positiva si el anillo va en sentido antihorario). Acepta anillo abierto o cerrado."""
    s = 0.0
    n = len(pts)
    x0, y0 = pts[0]
    for i in range(n):
        x1, y1 = pts[i]
        x2, y2 = pts[(i + 1) % n]
        s += (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0)
    return s / 2


def caja(pts):
    xs = [p[0] for p in pts]
    ys = [p[1] for p in pts]
    return min(xs), min(ys), max(xs), max(ys)


def dentro(p, pts):
    """Punto en polígono (regla par-impar). Anillo abierto o cerrado."""
    x, y = p
    adentro = False
    n = len(pts)
    j = n - 1
    for i in range(n):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            adentro = not adentro
        j = i
    return adentro


def distancia_a_linea(p, linea):
    """Distancia mínima de un punto a una polilínea."""
    mejor = math.inf
    for (x1, y1), (x2, y2) in zip(linea, linea[1:]):
        dx, dy = x2 - x1, y2 - y1
        largo2 = dx * dx + dy * dy
        t = 0.0 if largo2 == 0 else max(0.0, min(1.0, ((p[0] - x1) * dx + (p[1] - y1) * dy) / largo2))
        mejor = min(mejor, math.hypot(p[0] - x1 - t * dx, p[1] - y1 - t * dy))
    return mejor


def _se_cruzan(a, b, c, d):
    def orient(p, q, r):
        v = (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
        return 0 if abs(v) < 1e-10 else (1 if v > 0 else -1)

    def entre(p, q, r):
        return all(min(p[i], q[i]) <= r[i] <= max(p[i], q[i]) for i in (0, 1))

    o1, o2, o3, o4 = orient(a, b, c), orient(a, b, d), orient(c, d, a), orient(c, d, b)
    return (o1 * o2 < 0 and o3 * o4 < 0 or o1 == 0 and entre(a, b, c)
            or o2 == 0 and entre(a, b, d) or o3 == 0 and entre(c, d, a)
            or o4 == 0 and entre(c, d, b))


def se_autointersecta(pts):
    """True si dos lados no contiguos del anillo (abierto) se cruzan."""
    n = len(pts)
    lados = [(pts[i], pts[(i + 1) % n]) for i in range(n)]
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if _se_cruzan(*lados[i], *lados[j]):
                return True
    return False


def sin_repetidos(pts, cerrado):
    """Quita vértices consecutivos iguales (y el último si repite al primero, en un anillo)."""
    salida = []
    for p in pts:
        if not salida or p != salida[-1]:
            salida.append(p)
    if cerrado and len(salida) > 1 and salida[0] == salida[-1]:
        salida.pop()
    return salida


# --- curvas a segmentos (tol = error máximo de la cuerda, en las unidades del dibujo) ---

def segmentos_arco(radio, angulo, tol):
    """Cuántos segmentos hacen falta para que la cuerda de un arco no se aparte más de tol."""
    paso = 4 * math.asin(math.sqrt(min(0.5, tol / (2 * radio))))
    n = max(1, math.ceil(abs(angulo) / paso))
    if n > 4096:
        raise ValueError("La curva requiere más de 4096 tramos; revisa sus unidades y radio")
    return n


def circulo(cx, cy, r, tol):
    n = max(8, segmentos_arco(r, 2 * math.pi, tol))
    return [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n)) for i in range(n)]


def arco_centro(cx, cy, r, a0, a1, tol):
    """Arco de a0 a a1 (radianes, antihorario si a1 > a0), con ambos extremos."""
    n = segmentos_arco(r, a1 - a0, tol)
    return [(cx + r * math.cos(a0 + (a1 - a0) * i / n), cy + r * math.sin(a0 + (a1 - a0) * i / n))
            for i in range(n + 1)]


def arco_bulge(p1, p2, bulge, tol):
    """Puntos intermedios (sin p1, con p2) del arco DXF de p1 a p2 con 'bulge' = tan(ángulo/4)."""
    if abs(bulge) < 1e-12:
        return [p2]
    (x1, y1), (x2, y2) = p1, p2
    cuerda = math.hypot(x2 - x1, y2 - y1)
    if cuerda == 0:
        return [p2]
    theta = 4 * math.atan(bulge)
    r = cuerda / (2 * math.sin(abs(theta) / 2))
    # centro: a distancia d de la mitad de la cuerda, del lado que indica el signo
    mx, my = (x1 + x2) / 2, (y1 + y2) / 2
    d = r * math.cos(theta / 2) * (1 if bulge > 0 else -1)
    ux, uy = (x2 - x1) / cuerda, (y2 - y1) / cuerda
    cx, cy = mx - uy * d, my + ux * d
    a0 = math.atan2(y1 - cy, x1 - cx)
    pts = arco_centro(cx, cy, r, a0, a0 + theta, tol)
    pts[-1] = p2
    return pts[1:]


def bezier(puntos, tol):
    """Bezier cuadrática o cúbica (lista de 3 o 4 puntos) → puntos sin el primero."""
    salida = []

    def subdividir(curva, nivel):
        cuerda = (curva[0], curva[-1])
        if all(distancia_a_linea(p, cuerda) <= tol for p in curva[1:-1]):
            salida.append(curva[-1])
            return
        if nivel == 12:
            raise ValueError("La curva requiere más subdivisiones; revisa sus unidades")
        izquierda, derecha = [curva[0]], [curva[-1]]
        while len(curva) > 1:
            curva = [((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) for a, b in zip(curva, curva[1:])]
            izquierda.append(curva[0])
            derecha.append(curva[-1])
        subdividir(izquierda, nivel + 1)
        subdividir(derecha[::-1], nivel + 1)

    subdividir(puntos, 0)
    return salida


def arco_svg(p1, rx, ry, rot, grande, horario, p2, tol):
    """Arco elíptico de SVG (parametrización por extremos, SVG 1.1 F.6.5) → puntos sin p1, con p2."""
    (x1, y1), (x2, y2) = p1, p2
    if p1 == p2:
        return []
    rx, ry = abs(rx), abs(ry)
    if rx == 0 or ry == 0:
        return [p2]
    fi = math.radians(rot)
    cf, sf = math.cos(fi), math.sin(fi)
    dx, dy = (x1 - x2) / 2, (y1 - y2) / 2
    x1p, y1p = cf * dx + sf * dy, -sf * dx + cf * dy
    lam = x1p ** 2 / rx ** 2 + y1p ** 2 / ry ** 2
    if lam > 1:
        rx, ry = rx * math.sqrt(lam), ry * math.sqrt(lam)
    num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p
    den = rx * rx * y1p * y1p + ry * ry * x1p * x1p
    coef = math.sqrt(max(0.0, num / den)) * (-1 if grande == horario else 1)
    cxp, cyp = coef * rx * y1p / ry, -coef * ry * x1p / rx
    cx = cf * cxp - sf * cyp + (x1 + x2) / 2
    cy = sf * cxp + cf * cyp + (y1 + y2) / 2

    def ang(ux, uy, vx, vy):
        a = math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
        return a

    t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry)
    dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry)
    if not horario and dt > 0:
        dt -= 2 * math.pi
    elif horario and dt < 0:
        dt += 2 * math.pi
    n = segmentos_arco(max(rx, ry), dt, tol)
    salida = []
    for i in range(1, n + 1):
        t = t1 + dt * i / n
        x, y = rx * math.cos(t), ry * math.sin(t)
        salida.append((cf * x - sf * y + cx, sf * x + cf * y + cy))
    salida[-1] = p2
    return salida


# --- ajuste de semejanza (Helmert 2D) ---

class Semejanza:
    """E = a·x − b·y + tx ; N = b·x + a·y + ty (escala s = √(a²+b²), giro atan2(b, a))."""

    def __init__(self, a, b, tx, ty):
        self.a, self.b, self.tx, self.ty = a, b, tx, ty

    @property
    def escala(self):
        return math.hypot(self.a, self.b)

    @property
    def giro_grados(self):
        return math.degrees(math.atan2(self.b, self.a))

    def __call__(self, p):
        x, y = p
        return self.a * x - self.b * y + self.tx, self.b * x + self.a * y + self.ty

    @classmethod
    def ajustar(cls, origen, destino):
        """Mínimos cuadrados con 2 o más pares de puntos."""
        n = len(origen)
        if n < 2:
            raise ValueError("Hacen falta al menos 2 puntos para ajustar")
        mx = sum(p[0] for p in origen) / n
        my = sum(p[1] for p in origen) / n
        me = sum(p[0] for p in destino) / n
        mn = sum(p[1] for p in destino) / n
        sxx = num_a = num_b = 0.0
        for (x, y), (e, nn) in zip(origen, destino):
            x, y, e, nn = x - mx, y - my, e - me, nn - mn
            sxx += x * x + y * y
            num_a += x * e + y * nn
            num_b += x * nn - y * e
        if sxx == 0:
            raise ValueError("Los hitos del plano coinciden en un solo punto")
        a, b = num_a / sxx, num_b / sxx
        return cls(a, b, me - (a * mx - b * my), mn - (b * mx + a * my))
