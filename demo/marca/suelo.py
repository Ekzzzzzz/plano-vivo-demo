"""Genera el fondo de la vista Mapa (una "foto aérea" sintética del desierto) como teselas XYZ:
web/public/suelo/{z}/{x}/{y}.webp y su descripción, web/public/suelo/suelo.json.

No hay foto satelital abierta nítida a escala de lote (Sentinel-2 es de 10 m/píxel) y la demo no usa Esri, así que
el fondo se pinta: el relieve real (Copernicus GLO-30) da los cerros con su sombra, las pendientes rocosas y las
quebradas; encima va arena con variaciones de tono a muchas escalas, mantos de grava, vetas de viento, surcos de
escorrentía y la plataforma del proyecto nivelada. Todo el ruido está anclado al terreno (metros locales), así que
las teselas encajan sin costuras y cada zoom muestra lo mismo que el anterior, con más detalle.

Las teselas son de 512 px y el mapa las declara de 256: a 2× de densidad se ven píxel a píxel. Se guardan hasta el
zoom 16 (1,16 m/px) en zonas que se achican al acercarse (ver PIRAMIDE). Desde el zoom 17 las pinta el navegador
(web/src/suelo-detalle.worker.ts): amplía una base de tierra limpia de 256 px, añade piedras, rizos y surcos, y pinta
el valle en metros a la resolución de salida. El campo de grava (dónde hay piedras) es el mismo aquí y en el navegador: mismo hash, misma interpolación.

Usa Pillow y el pintor compartido con el navegador (Node 24). Uso: python3 demo/marca/suelo.py"""
import json, math, random, shutil, subprocess, sys, time
from PIL import Image, ImageMath
from comun import LUGAR, RAIZ, Dem, aplanar, suavizado

SALIDA = RAIZ / "web" / "public" / "suelo"
clon, clat = LUGAR["centro"]
KX = 111320 * math.cos(math.radians(clat))   # m por grado de longitud (los mismos metros locales que comun.metros)
KY = 110574                                   # m por grado de latitud
PX = 512                                      # píxeles por tesela
BLOQUE = 4                                    # se pintan bloques de 4×4 teselas

# zoom XYZ, medio lado de la zona cubierta (m), paso de la grilla del relieve (m), calidad WebP
PIRAMIDE = [
    (10, 14000, 120, 72),
    (11, 14000, 60, 72),
    (12, 14000, 60, 72),
    (13, 11000, 30, 72),
    (14, 6000, 30, 72),
    (15, 3200, 15, 72),
    (16, 1700, 15, 72),
]

# Octavas del tono de la arena: escala (m), peso, semilla, giro (rad). Las de menos de 5 m las pone el navegador.
OCTAVAS = [(900, 0.34, 11, 0.0), (300, 0.22, 12, 0.7), (110, 0.16, 13, 1.9), (42, 0.12, 14, 0.4),
           (16, 0.08, 15, 2.6), (7, 0.06, 16, 1.2), (5.2, 0.05, 17, 2.2)]

# Vetas de viento (el viento de la costa sur viene del sur-suroeste): manchas estiradas 6:1 a lo largo de ~20°.
VETAS = [(150, 0.6, 21, math.radians(70), 6.0), (45, 0.4, 22, math.radians(70), 6.0)]
# Surcos de escorrentía: líneas finas (ruido "en cresta") estiradas hacia el suroeste, más marcadas en las laderas.
SURCOS = [(38, 0.5, 31, math.radians(45), 3.5), (14, 0.35, 32, math.radians(45), 3.5), (6, 0.25, 33, math.radians(45), 3.5)]
UMBRAL = 0.002

# El campo de grava y la plataforma se calculan igual aquí y en el navegador (web/src/suelo-detalle.worker.ts):
# mismo hash, misma interpolación bicúbica. No cambiar uno sin el otro.
GRAVA = {"octavas": [[230, 0.55, 5, 0.0], [70, 0.3, 6, 0.6], [22, 0.15, 7, 1.3]], "umbral": 0.5, "ganancia": 2.6}
PLAN = json.loads((RAIZ / "web" / "public" / "datos" / "plano.json").read_text(encoding="utf-8"))


def _plataforma():
    """La plataforma nivelada: un rectángulo redondeado alineado con el proyecto, 40 m más grande que su límite."""
    r = math.radians(PLAN["rumbo"])
    c, s = math.cos(r), math.sin(r)
    us, vs = [], []
    for lng, lat in PLAN["limite"]:
        x, y = (lng - clon) * KX, (lat - clat) * KY
        us.append(x * c - y * s)
        vs.append(x * s + y * c)
    return {"rumbo": PLAN["rumbo"], "medio_u": round(max(map(abs, us)) + 40, 1), "medio_v": round(max(map(abs, vs)) + 40, 1),
            "esquina": 45, "borde": 30, "ondula": [120, 16, 41]}


PLATAFORMA = _plataforma()

PALETA = {
    "arena": (233, 219, 196), "arena_rosada": (222, 202, 175), "grava": (178, 153, 126), "roca": (162, 137, 111),
    "quebrada": (241, 234, 220), "plataforma": (236, 228, 211),
}


def ev(expr, **imgs):
    return ImageMath.unsafe_eval(expr, **imgs)


def hsh(ix, iy, s):
    n = (ix * 374761393 + iy * 668265263 + s * 1442695041) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def _cubica(v1, v2, v3, v4, d):
    """El núcleo bicúbico de Pillow (a = −1), el mismo que usa el navegador."""
    return v2 + d * ((v3 - v1) + d * ((2 * (v1 - v2) + v3 - v4) + d * (-v1 + v2 - v3 + v4)))


def vruido(x, y, escala, semilla, giro=0.0):
    """Ruido de valores en un punto (m), idéntico a Bloque.campo(grilla_hash(...)) y al del navegador."""
    c, s = math.cos(giro), math.sin(giro)
    u, v = (c * x + s * y) / escala, (-s * x + c * y) / escala
    u0, v0 = math.floor(u), math.floor(v)
    du, dv = u - u0, v - v0
    filas = [_cubica(*(hsh(u0 + i, v0 + j, semilla) for i in (-1, 0, 1, 2)), du) for j in (-1, 0, 1, 2)]
    return _cubica(*filas, dv)


def plataforma(x, y):
    """1 dentro de la plataforma nivelada, 0 afuera, con un borde suave y ondulado (m locales)."""
    P = PLATAFORMA
    r = math.radians(P["rumbo"])
    c, s = math.cos(r), math.sin(r)
    u, v = x * c - y * s, x * s + y * c
    e = P["esquina"]
    du, dv = abs(u) - (P["medio_u"] - e), abs(v) - (P["medio_v"] - e)
    d = math.hypot(max(du, 0.0), max(dv, 0.0)) + min(max(du, dv), 0.0) - e
    esc, amp, sem = P["ondula"]
    d += (vruido(x, y, esc, sem) - 0.5) * amp
    return 1.0 - suavizado((d + P["borde"] / 2) / P["borde"])


# --- geometría de las teselas ---
def lon_tx(lon, z):
    return (lon + 180) / 360 * 2 ** z


def lat_ty(lat, z):
    s = math.sin(math.radians(lat))
    return (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * 2 ** z


def ty_lat(y, z):
    return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 2 ** z))))


def rango(z, medio):
    """Teselas [x0, y0, x1, y1] (inclusive) que cubren el cuadrado de ±medio m alrededor del centro."""
    dlon, dlat = medio / KX, medio / KY
    x0, x1 = int(lon_tx(clon - dlon, z)), int(lon_tx(clon + dlon, z))
    y0, y1 = int(lat_ty(clat + dlat, z)), int(lat_ty(clat - dlat, z))
    return [x0, y0, x1, y1]


class Bloque:
    """Un rectángulo de teselas pintado como una sola imagen. Píxel continuo (I, J) → metros locales (x este, y norte),
    afín: exacto en x, linealizado en el centro del bloque en y (el error es menor a un píxel)."""

    def __init__(self, z, tx, ty, nx, ny):
        self.z, self.tx, self.ty, self.nx, self.ny = z, tx, ty, nx, ny
        self.W, self.H = nx * PX, ny * PX
        N = PX * 2 ** z
        self.ax = 360 * KX / N
        self.ex = (tx * PX / N * 360 - 180 - clon) * KX
        yc = ty * PX + self.H / 2
        latc = ty_lat(yc / PX, z)
        self.ay = -360 * math.cos(math.radians(latc)) * KY / N
        self.ey = (latc - clat) * KY - self.ay * (self.H / 2)
        self.px = abs(self.ax)            # m por píxel (en x; en y casi igual)

    def esquinas(self):
        for I in (0, self.W):
            for J in (0, self.H):
                yield self.ax * I + self.ex, self.ay * J + self.ey

    def campo(self, valores, escala, giro=0.0, estira=1.0):
        """Lleva una grilla (imagen F con su origen de índices) al bloque con interpolación bicúbica.
        La grilla está en coordenadas giradas: u = (x cos + y sin) / (escala·estira), v = (−x sin + y cos) / escala."""
        img, iu0, iv0 = valores
        c, s = math.cos(giro), math.sin(giro)
        su, sv = escala * estira, escala
        # u = (c·(ax I + ex) + s·(ay J + ey)) / su ; U = u − iu0 + 0.5
        a = c * self.ax / su; b = s * self.ay / su; cc = (c * self.ex + s * self.ey) / su - iu0 + 0.5
        d = -s * self.ax / sv; e = c * self.ay / sv; f = (-s * self.ex + c * self.ey) / sv - iv0 + 0.5
        return img.transform((self.W, self.H), Image.Transform.AFFINE, (a, b, cc, d, e, f), resample=Image.Resampling.BICUBIC)

    def ventana(self, escala, giro=0.0, estira=1.0, margen=3):
        c, s = math.cos(giro), math.sin(giro)
        us, vs = [], []
        for x, y in self.esquinas():
            us.append((c * x + s * y) / (escala * estira))
            vs.append((-s * x + c * y) / escala)
        return (math.floor(min(us)) - margen, math.floor(min(vs)) - margen, math.ceil(max(us)) + margen, math.ceil(max(vs)) + margen)


def grilla_hash(semilla, iu0, iv0, iu1, iv1):
    """Valores del hash en los nudos [iu0, iu1] × [iv0, iv1] (fila = v, columna = u). Lo replica el navegador."""
    w, h = iu1 - iu0 + 1, iv1 - iv0 + 1
    im = Image.new("F", (w, h))
    im.putdata([hsh(iu0 + i, iv0 + j, semilla) for j in range(h) for i in range(w)])
    return im, iu0, iv0


class Azar:
    """Ruido de valores con nudos al azar (rápido; no se comparte con el navegador). Cada octava tiene UNA grilla
    global que cubre todo lo que se pinta (se calcula antes de pintar), así un nudo vale lo mismo en todos los
    bloques y en todos los zooms."""

    def __init__(self):
        self.ventanas, self.grillas = {}, {}

    def reservar(self, semilla, v):
        a = self.ventanas.get(semilla)
        self.ventanas[semilla] = v if a is None else (min(a[0], v[0]), min(a[1], v[1]), max(a[2], v[2]), max(a[3], v[3]))

    def grilla(self, semilla, iu0, iv0, iu1, iv1):
        if semilla not in self.grillas:
            u0, v0, u1, v1 = self.ventanas[semilla]
            w, h = u1 - u0 + 1, v1 - v0 + 1
            self.grillas[semilla] = (Image.frombytes("L", (w, h), random.Random(semilla).randbytes(w * h)), u0, v0)
        im, gu, gv = self.grillas[semilla]
        assert gu <= iu0 and gv <= iv0 and iu1 < gu + im.width and iv1 < gv + im.height, "grilla sin reservar"
        return ev("float(a) / 255.0", a=im.crop((iu0 - gu, iv0 - gv, iu1 - gu + 1, iv1 - gv + 1))), iu0, iv0


AZAR = Azar()


def peso_lod(escala, px):
    """Una octava entra suave entre 1,6 y 3,2 píxeles por nudo (sin parpadeo ni muaré)."""
    return suavizado((escala / px - 1.6) / 1.6)


def usos(z, px):
    """Las octavas al azar que se usan en este zoom: (semilla, escala, giro, estira, peso con LOD)."""
    for escala, peso, semilla, giro in OCTAVAS:
        yield semilla, escala, giro, 1.0, peso * peso_lod(escala, px)
    for escala, peso, semilla, giro, estira in VETAS + SURCOS:
        yield semilla, escala, giro, estira, peso * peso_lod(escala, px)
    # el grano de la foto (un nudo cada ~1,3 px) y las motas de grava (cada ~2 px): propios de cada zoom
    yield 100 + z, 1.3 * px, 0.3, 1.0, 1.0
    yield 200 + z, 2.1 * px, 1.1, 1.0, 1.0


def ruido(bl, escala, semilla, giro=0.0, estira=1.0, compartido=False):
    v = bl.ventana(escala, giro, estira)
    g = grilla_hash(semilla, *v) if compartido else AZAR.grilla(semilla, *v)
    return bl.campo(g, escala, giro, estira)


def grava(bl):
    """Dónde hay grava (0–1). Lejos, las octavas que no se resuelven se cambian por su promedio (sin manchitas);
    desde el zoom 16 entran todas, igual que en el navegador."""
    total = Image.new("F", (bl.W, bl.H), 0.0)
    for escala, peso, semilla, giro in GRAVA["octavas"]:
        w = peso_lod(escala, bl.px * 4)
        total = ev(f"t + 0.5 * {peso * (1 - w)}", t=total)
        if w > 0:
            n = ruido(bl, escala, semilla, giro, compartido=True)
            total = ev(f"t + n * {peso * w}", t=total, n=n)
    return ev(f"min(max((t - {GRAVA['umbral']}) * {GRAVA['ganancia']}, 0.0), 1.0)", t=total)


def suavizar_lista(m, pasadas):
    """Promedio 3×3 de una grilla (lista de filas), con el borde repetido."""
    h, w = len(m), len(m[0])
    for _ in range(pasadas):
        sal = []
        for j in range(h):
            a, b, c = m[max(j - 1, 0)], m[j], m[min(j + 1, h - 1)]
            fila = []
            for i in range(w):
                i0, i1 = max(i - 1, 0), min(i + 1, w - 1)
                fila.append((a[i0] + a[i] + a[i1] + b[i0] + b[i] + b[i1] + c[i0] + c[i] + c[i1]) / 9.0)
            sal.append(fila)
        m = sal
    return m


def terreno(bl, paso):
    """Sombreado, pendiente, curvatura y máscara de la plataforma desde el relieve, en una grilla de `paso` m."""
    iu0, iv0, iu1, iv1 = bl.ventana(paso, margen=5)
    gw, gh = iu1 - iu0 + 1, iv1 - iv0 + 1
    lon0, lon1 = clon + iu0 * paso / KX, clon + iu1 * paso / KX
    lat0, lat1 = clat + iv0 * paso / KY, clat + iv1 * paso / KY
    k = max(1, int(paso // 30))
    dem = Dem(lon0 - 0.01, lat0 - 0.01, lon1 + 0.01, lat1 + 0.01, k=k)
    zg = [[aplanar(dem(clon + (iu0 + i) * paso / KX, clat + (iv0 + j) * paso / KY),
                   clon + (iu0 + i) * paso / KX, clat + (iv0 + j) * paso / KY) for i in range(gw)] for j in range(gh)]
    # un promedio 3×3 antes de derivar: el relieve muestreado en bilineal tiene quiebres en la grilla del DEM que
    # en la pendiente y la curvatura se ven como cuadros
    zg = suavizar_lista(zg, 1)
    exag = 1.25
    az, alt = math.radians(315), math.radians(42)   # luz del noroeste, como en los mapas
    lx, ly, lz = math.sin(az) * math.cos(alt), math.cos(az) * math.cos(alt), math.sin(alt)
    sombra, pend, curva, plat = (Image.new("F", (gw, gh)) for _ in range(4))
    ps, pd, pc, pp = sombra.load(), pend.load(), curva.load(), plat.load()
    lejos = PLATAFORMA["medio_v"] + PLATAFORMA["medio_u"] + 200
    for j in range(gh):
        for i in range(gw):
            x, y = (iu0 + i) * paso, (iv0 + j) * paso
            pp[i, j] = plataforma(x, y) if abs(x) < lejos and abs(y) < lejos else 0.0
            if 0 < i < gw - 1 and 0 < j < gh - 1:
                zc = zg[j][i]
                gx = (zg[j][i + 1] - zg[j][i - 1]) / (2 * paso) * exag
                gy = (zg[j + 1][i] - zg[j - 1][i]) / (2 * paso) * exag     # la fila crece hacia el norte
                n = math.sqrt(gx * gx + gy * gy + 1)
                ps[i, j] = max(0.0, (-gx * lx - gy * ly + lz) / n) / lz
                pd[i, j] = math.hypot(gx, gy) / exag
                pc[i, j] = (zg[j][i + 1] + zg[j][i - 1] + zg[j + 1][i] + zg[j - 1][i] - 4 * zc) / (paso * paso)
            else:
                ps[i, j] = 1.0
    v = (iu0, iv0)
    lleva = lambda im: bl.campo((im, *v), paso)
    return lleva(sombra), lleva(pend), lleva(curva), lleva(plat)


def pintar(bl, paso):
    px = bl.px
    sombra, pend, curva, plat = terreno(bl, paso)
    # tono de la arena: muchas octavas, cada una solo si se ve a esta escala
    t = Image.new("F", (bl.W, bl.H), 0.5)
    for escala, peso, semilla, giro in OCTAVAS:
        w = peso * peso_lod(escala, px)
        if w > UMBRAL:
            n = ruido(bl, escala, semilla, giro)
            t = ev(f"t + (n - 0.5) * {w * 1.6}", t=t, n=n)
    g = grava(bl)
    veta = Image.new("F", (bl.W, bl.H), 0.0)
    for escala, peso, semilla, giro, estira in VETAS:
        w = peso * peso_lod(escala, px)
        if w > UMBRAL:
            n = ruido(bl, escala, semilla, giro, estira)
            veta = ev(f"v + (n - 0.5) * {w * 2}", v=veta, n=n)
    surco = Image.new("F", (bl.W, bl.H), 0.0)
    for escala, peso, semilla, giro, estira in SURCOS:
        w = peso * peso_lod(escala, px)
        if w > UMBRAL:
            n = ruido(bl, escala, semilla, giro, estira)
            surco = ev(f"s + max(1.0 - abs(n - 0.5) * 9.0, 0.0) * {w}", s=surco, n=n)
    # grano de la foto y motas de grava (piedras sueltas que a esta escala son un punto)
    grano = ruido(bl, 1.3 * px, 100 + bl.z, 0.3)
    motas = ruido(bl, 2.1 * px, 200 + bl.z, 1.1)
    roca = ev("min(max((p - 0.10) * 2.0, 0.0), 1.0)", p=pend)
    ladera = ev("min(max((p - 0.02) * 12.0, 0.0), 1.0)", p=pend)
    claro = ev("min(max(c * 450.0, 0.0), 1.0) * 0.42", c=curva)
    luz = ev("min(max(1.0 + 0.8 * (s - 1.0), 0.55), 1.2)", s=sombra)
    # motas oscuras donde hay grava (y algunas en la arena), claras sueltas en todas partes
    fm = min(1.0, 2.5 / px)    # lejos, una piedra no se ve: las motas se apagan
    oscuras = ev(f"min(max((n - 0.58) * 4.0, 0.0), 1.0) * (0.25 + 0.75 * g) * {fm}", n=motas, g=g)
    claras = ev("min(max((0.3 - n) * 4.0, 0.0), 1.0) * 0.5", n=motas)
    canales = []
    P = PALETA
    for k in range(3):
        a, b, gr, ro, qu, pl = P["arena"][k], P["arena_rosada"][k], P["grava"][k], P["roca"][k], P["quebrada"][k], P["plataforma"][k]
        c = ev(f"{a} + ({b} - {a}) * min(max(t, 0.0), 1.0)", t=t)
        c = ev(f"c + ({gr} * (0.94 + 0.12 * t) - c) * g * 0.75", c=c, g=g, t=t)
        c = ev("c + v * 14.0", c=c, v=veta)
        c = ev(f"c + ({ro} * (0.9 + 0.2 * t) - c) * r", c=c, r=roca, t=t)
        c = ev(f"c + ({qu} - c) * q", c=c, q=claro)
        c = ev("c - s * (6.0 + 16.0 * l)", c=c, s=surco, l=ladera)
        c = ev("c * l", c=c, l=luz)
        # la plataforma: tierra nivelada y compactada, más lisa y clara, con un poco del tono de abajo
        c = ev(f"c + ({pl} + (t - 0.5) * 14.0 - c) * m * 0.62", c=c, m=plat, t=t)
        c = ev(f"c * (1.0 - o * {0.22 if k < 2 else 0.26} * (1.0 - m * 0.7)) + (255.0 - c) * cl * 0.18", c=c, o=oscuras, cl=claras, m=plat)
        c = ev("c + (n - 0.5) * 9.0", c=c, n=grano)
        canales.append(ev("convert(min(max(c, 0.0), 255.0), 'L')", c=c))
    return Image.merge("RGB", canales)


def main():
    inicio = time.time()
    solo = {int(a) for a in sys.argv[1:]}
    if not solo:
        for p in SALIDA.iterdir() if SALIDA.exists() else []:
            if p.is_dir():
                shutil.rmtree(p)
            elif p.suffix in (".webp", ".json"):
                p.unlink()
    SALIDA.mkdir(parents=True, exist_ok=True)
    rangos, pesos, cuantas = {}, {}, {}
    # Para el detalle guardamos una base pequeña y limpia. Así no queda un borde borroso
    # debajo de una carretera, un cultivo o una copa cuando el worker los vuelve a pintar.
    base_url = "/suelo/base/{z}/{x}/{y}.webp"
    lng, lat = PLAN["portico"]["c"]
    valle = {"portico": [(lng - clon) * KX, (lat - clat) * KY], "rumbo": PLAN["rumbo"]}
    peso_bases = 0

    def bloques(z, medio):
        x0, y0, x1, y1 = rango(z, medio)
        for bx in range(x0, x1 + 1, BLOQUE):
            for by in range(y0, y1 + 1, BLOQUE):
                yield Bloque(z, bx, by, min(BLOQUE, x1 + 1 - bx), min(BLOQUE, y1 + 1 - by))

    # primero se reserva la grilla global de cada octava (todo lo que se va a pintar, aunque se pinte un solo zoom)
    for z, medio, paso, calidad in PIRAMIDE:
        for bl in bloques(z, medio):
            for semilla, escala, giro, estira, w in usos(z, bl.px):
                if w > UMBRAL:
                    AZAR.reservar(semilla, bl.ventana(escala, giro, estira))
    for z, medio, paso, calidad in PIRAMIDE:
        rangos[str(z)] = rango(z, medio)
        if solo and z not in solo:
            continue
        total = n = 0
        for bl in bloques(z, medio):
            bx, by, nx, ny = bl.tx, bl.ty, bl.nx, bl.ny
            im = pintar(bl, paso)
            ventana = {"w": bl.W, "h": bl.H, "oeste": bl.ex, "norte": bl.ey, "dx": bl.ax, "dy": -bl.ay}
            pintado = subprocess.run(
                ["node", str(RAIZ / "demo/generar/pintar-valle.mjs"), json.dumps(ventana), json.dumps(valle)],
                input=im.convert("RGBA").tobytes(), stdout=subprocess.PIPE, check=True)
            valle_im = Image.frombytes("RGBA", im.size, pintado.stdout).convert("RGB")
            for i in range(nx):
                for j in range(ny):
                    ruta = SALIDA / str(z) / str(bx + i) / f"{by + j}.webp"
                    ruta.parent.mkdir(parents=True, exist_ok=True)
                    caja = (i * PX, j * PX, (i + 1) * PX, (j + 1) * PX)
                    valle_im.crop(caja).save(ruta, "WEBP", quality=calidad, method=6)
                    base = SALIDA / "base" / ruta.relative_to(SALIDA)
                    base.parent.mkdir(parents=True, exist_ok=True)
                    im.crop(caja).resize((256, 256), Image.Resampling.LANCZOS).save(base, "WEBP", quality=62, method=6)
                    peso_bases += base.stat().st_size
                    total += ruta.stat().st_size
                    n += 1
        pesos[str(z)], cuantas[str(z)] = total, n
        print(f"z{z}: {n} teselas, {total / 1024:.0f} KB ({total / max(n, 1) / 1024:.1f} KB c/u), {time.time() - inicio:.0f} s", flush=True)
    if solo:
        return
    z0, m0 = PIRAMIDE[0][0], PIRAMIDE[0][1]
    dlon, dlat = m0 / KX, m0 / KY
    datos = {
        "v": 3,
        "tipo": "teselas",
        "url": "/suelo/{z}/{x}/{y}.webp?v=3",
        "pixeles": PX,
        "tileSize": 256,
        "minzoom": z0,
        "zoom_archivos": PIRAMIDE[-1][0],
        "maxzoom": 21,
        "rangos": rangos,
        "bounds": [round(clon - dlon, 6), round(clat - dlat, 6), round(clon + dlon, 6), round(clat + dlat, 6)],
        "detalle": {
            "centro": [clon, clat], "kx": KX, "ky": KY, "grava": GRAVA, "plataforma": PLATAFORMA,
            "valle": valle, "base": base_url,
        },
        "fondo": "#ddcdb0",
        # corta, para que no tape el mapa; el texto completo de la licencia está en CREDITOS.md
        "atribucion": "Fondo propio sobre relieve Copernicus WorldDEM-30 © DLR e.V. 2010-2014 y © Airbus 2014-2018 (UE y ESA)",
        "teselas": cuantas,
        "peso_bytes": pesos,
        "peso_bases_bytes": peso_bases,
        "peso_total_bytes": sum(pesos.values()) + peso_bases,
    }
    (SALIDA / "suelo.json").write_text(json.dumps(datos, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"total {sum(cuantas.values())} teselas, {datos['peso_total_bytes'] / 1024 / 1024:.2f} MB, {time.time() - inicio:.0f} s")


if __name__ == "__main__":
    main()
