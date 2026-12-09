"""Genera el fondo del mapa 2D ("foto aérea" sintética) en web/public/suelo/ y suelo.json.

No hay foto satelital abierta nítida a escala de lote para esta zona (Sentinel-2 es 10 m/píxel) y la demo no usa
Esri, así que el fondo se pinta: arena con variaciones de color a varias escalas (ruido anclado al terreno, igual en
las tres capas), sombreado y pendientes del relieve real (Copernicus GLO-30), quebradas más claras y la plataforma
del proyecto nivelada. Tres capas encajadas, de lejos a cerca, para que se vea nítido sin pesar mucho:

  lejos  ±12 km a ~12 m/px  (el entorno y los cerros, vista "lejos")
  medio  ±3 km  a ~3 m/px
  cerca  ±800 m a ~0,8 m/px  (la vista general del proyecto; nítido en DPR 3)

Uso: python3 demo/marca/suelo.py"""
import json, math, random
from PIL import Image, ImageFilter, ImageMath
from comun import (LUGAR, RAIZ, Dem, aplanar, lon_a_x, lat_a_y, x_a_lon, y_a_lat, metros, suavizado)

SALIDA = RAIZ / "web" / "public" / "suelo"
clon, clat = LUGAR["centro"]
KX = 111320 * math.cos(math.radians(clat))   # m por grado de longitud
KY = 110574                                   # m por grado de latitud
Z = 20                                        # zoom de referencia para la grilla Mercator (solo para cuentas)

CAPAS = [
    # nombre, medio lado (m), px de lado, paso de la grilla del relieve (m), calidad WebP, grano
    ("lejos", 12000, 2048, 30, 72, 0.0),
    ("medio", 3000, 2048, 10, 70, 0.0),
    ("cerca", 800, 2048, 8, 74, 3.0),
]


def ev(expr, **imgs):
    return ImageMath.unsafe_eval(expr, **imgs)


def hsh(ix, iy, s):
    n = (ix * 374761393 + iy * 668265263 + s * 1442695041) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF) / 65535.0


def ruido(caja_m, tam, escala, semilla):
    """Ruido de valores anclado a coordenadas del terreno (m), interpolado bicúbico: imagen F en [0, 1]."""
    x0, y0, x1, y1 = caja_m        # oeste, sur, este, norte en metros locales
    W, H = tam
    ix0, ix1 = math.floor(x0 / escala) - 2, math.ceil(x1 / escala) + 2
    iy0, iy1 = math.floor(y0 / escala) - 2, math.ceil(y1 / escala) + 2
    red = Image.new("L", (ix1 - ix0 + 1, iy1 - iy0 + 1))
    px = red.load()
    for r in range(iy1 - iy0 + 1):
        iy = iy1 - r
        for c in range(ix1 - ix0 + 1):
            px[c, r] = int(hsh(ix0 + c, iy, semilla) * 255)
    sx, sy = (x1 - x0) / W, (y1 - y0) / H
    datos = (sx / escala, 0, x0 / escala - ix0 + 0.5, 0, sy / escala, iy1 - y1 / escala + 0.5)
    im = red.transform((W, H), Image.Transform.AFFINE, datos, resample=Image.Resampling.BICUBIC)
    return ev("float(a) / 255.0", a=im)


def suavizar(im, pasadas):
    """Promedio 3×3 (Pillow no difumina imágenes F)."""
    w, h = im.size
    for _ in range(pasadas):
        src = list(im.getdata())
        out = [0.0] * (w * h)
        for j in range(h):
            j0, j1 = max(0, j - 1), min(h - 1, j + 1)
            for i in range(w):
                i0, i1 = max(0, i - 1), min(w - 1, i + 1)
                s = 0.0
                for jj in (j0, j, j1):
                    b = jj * w
                    s += src[b + i0] + src[b + i] + src[b + i1]
                out[j * w + i] = s / 9.0
        im = Image.new("F", (w, h))
        im.putdata(out)
    return im


def terreno(caja_ll, paso_m, tam):
    """Cota (aplanada), sombreado, pendiente, curvatura y máscara de la plataforma en una grilla gruesa,
    llevadas al tamaño de la capa (bicúbico)."""
    oeste, sur, este, norte = caja_ll
    gw = max(8, int(round((este - oeste) * KX / paso_m)))
    gh = max(8, int(round((norte - sur) * KY / paso_m)))
    k = max(1, int(paso_m // 30))
    dem = Dem(oeste - 0.02, sur - 0.02, este + 0.02, norte + 0.02, k=k)
    X0, X1 = lon_a_x(oeste, Z), lon_a_x(este, Z)
    Y0, Y1 = lat_a_y(norte, Z), lat_a_y(sur, Z)
    # grilla con un borde de 1 celda para las derivadas
    zg = [[0.0] * (gw + 2) for _ in range(gh + 2)]
    plat = Image.new("F", (gw, gh))
    pp = plat.load()
    R = LUGAR["radio_plataforma_m"]
    for j in range(-1, gh + 1):
        lat = y_a_lat(Y0 + (j + 0.5) * (Y1 - Y0) / gh, Z)
        for i in range(-1, gw + 1):
            lon = x_a_lon(X0 + (i + 0.5) * (X1 - X0) / gw, Z)
            zg[j + 1][i + 1] = aplanar(dem(lon, lat), lon, lat)
            if 0 <= i < gw and 0 <= j < gh:
                pp[i, j] = 1.0 - suavizado((metros(lon, lat) - (R - 20)) / 140)
    dx = (este - oeste) * KX / gw
    dy = (norte - sur) * KY / gh
    sombra, pend, curva = Image.new("F", (gw, gh)), Image.new("F", (gw, gh)), Image.new("F", (gw, gh))
    ps, pd, pc = sombra.load(), pend.load(), curva.load()
    exag = 1.6
    lx, ly, lz = -math.sin(math.radians(45)) * math.cos(math.radians(40)), math.cos(math.radians(45)) * math.cos(math.radians(40)), math.sin(math.radians(40))
    plano = lz
    for j in range(gh):
        for i in range(gw):
            zc = zg[j + 1][i + 1]
            gx = (zg[j + 1][i + 2] - zg[j + 1][i]) / (2 * dx) * exag
            gy = (zg[j][i + 1] - zg[j + 2][i + 1]) / (2 * dy) * exag     # norte positivo
            n = math.sqrt(gx * gx + gy * gy + 1)
            ps[i, j] = max(0.0, (-gx * lx - gy * ly + lz) / n) / plano
            pd[i, j] = math.hypot(gx, gy) / exag
            lap = (zg[j + 1][i + 2] + zg[j + 1][i] - 2 * zc) / (dx * dx) + (zg[j][i + 1] + zg[j + 2][i + 1] - 2 * zc) / (dy * dy)
            pc[i, j] = lap
    sombra = suavizar(sombra, 1)
    curva = suavizar(curva, 2)
    W, H = tam
    sube = lambda im: im.resize((W, H), Image.Resampling.BICUBIC)
    return sube(sombra), sube(pend), sube(curva), sube(plat)


def capa(nombre, medio, lado, paso, calidad, grano):
    dlon, dlat = medio / KX, medio / KY
    caja_ll = (clon - dlon, clat - dlat, clon + dlon, clat + dlat)
    caja_m = (-medio, -medio, medio, medio)
    tam = (lado, lado)
    sombra, pend, curva, plat = terreno(caja_ll, paso, tam)
    n1 = ruido(caja_m, tam, 700, 1)
    n2 = ruido(caja_m, tam, 160, 2)
    n3 = ruido(caja_m, tam, 35, 3)
    n4 = ruido(caja_m, tam, 9, 4)
    g = ruido(caja_m, tam, 260, 5)
    t = ev("min(max(0.5*a + 0.3*b + 0.14*c + 0.06*d, 0.0), 1.0)", a=n1, b=n2, c=n3, d=n4)
    grava = ev("min(max((g - 0.55) * 3.0, 0.0), 1.0) * 0.55", g=g)
    roca = ev("min(max((p - 0.12) * 2.2, 0.0), 1.0)", p=pend)
    claro = ev("min(max(c * 900.0, 0.0), 1.0) * 0.6", c=curva)
    luz = ev("min(max(1.0 + 0.95 * (s - 1.0), 0.45), 1.3)", s=sombra)
    if grano:
        ruido_fino = Image.effect_noise(tam, 40).convert("F")
        fino = ev("(r - 128.0) / 128.0", r=ruido_fino)
    canales = []
    #          arena clara, arena oscura, grava, roca, quebrada, plataforma
    paleta = list(zip((228, 212, 186), (209, 189, 158), (196, 189, 175), (176, 150, 122), (238, 229, 210), (236, 227, 209)))
    for (a, b, gr, ro, cl, pl) in paleta:
        c = ev(f"{a} + ({b} - {a}) * t", t=t)
        c = ev(f"c + ({gr} - c) * k", c=c, k=grava)
        c = ev(f"c + ({ro} - c) * k", c=c, k=roca)
        c = ev(f"c + ({cl} - c) * k", c=c, k=claro)
        c = ev("c * l", c=c, l=luz)
        # la plataforma: tierra nivelada y compactada, apenas veteada
        c = ev(f"c + ({pl} + (n - 0.5) * 10.0 - c) * m * 0.9", c=c, m=plat, n=n3)
        if grano:
            c = ev(f"c + f * {grano}", c=c, f=fino)
        canales.append(ev("convert(min(max(c, 0.0), 255.0), 'L')", c=c))
    im = Image.merge("RGB", canales)
    ruta = SALIDA / f"{nombre}.webp"
    im.save(ruta, "WEBP", quality=calidad, method=6)
    oeste, sur, este, norte = caja_ll
    return {
        "url": f"/suelo/{nombre}.webp",
        "ancho": lado, "alto": lado,
        "m_por_px": round(2 * medio / lado, 3),
        # orden de la fuente "image" de MapLibre: arriba-izq., arriba-der., abajo-der., abajo-izq.
        "coordenadas": [[round(oeste, 6), round(norte, 6)], [round(este, 6), round(norte, 6)],
                        [round(este, 6), round(sur, 6)], [round(oeste, 6), round(sur, 6)]],
        "caja": [round(oeste, 6), round(sur, 6), round(este, 6), round(norte, 6)],
        "peso_bytes": ruta.stat().st_size,
    }


def main():
    SALIDA.mkdir(parents=True, exist_ok=True)
    capas = []
    for c in CAPAS:
        info = capa(*c)
        print(c[0], info["m_por_px"], "m/px", round(info["peso_bytes"] / 1024), "KB")
        capas.append({"id": c[0], **info})
    datos = {
        "v": 1,
        "tipo": "imagenes",
        "capas": capas,
        "orden": "de abajo hacia arriba: lejos, medio, cerca (cada una encaja dentro de la anterior; mismos colores, sin costuras)",
        "zoom_sugerido": {"lejos": [0, 24], "medio": [12.5, 24], "cerca": [14.5, 24]},
        "fondo": "#d9c7a6",
        "atribucion": "Fondo generado para esta demo a partir del relieve de Copernicus WorldDEM-30 © DLR e.V. 2010-2014 "
                      "y © Airbus Defence and Space GmbH 2014-2018, provisto bajo COPERNICUS por la Unión Europea y la ESA.",
        "peso_total_bytes": sum(c["peso_bytes"] for c in capas),
    }
    (SALIDA / "suelo.json").write_text(json.dumps(datos, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("total", round(datos["peso_total_bytes"] / 1024), "KB")


if __name__ == "__main__":
    main()
