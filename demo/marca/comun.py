"""Lo común a relieve.py y suelo.py: el lugar, el modelo de elevación (Copernicus GLO-30) y la proyección web.

Solo usa la biblioteca estándar y Pillow (sin numpy ni GDAL), para que corra en cualquier máquina.
El DEM se baja una vez a .tmp/marca/ (38 MB, no se versiona)."""
import json, math, os, pathlib
from PIL import Image

RAIZ = pathlib.Path(__file__).resolve().parents[2]
TMP = RAIZ / ".tmp" / "marca"
LUGAR = json.loads((RAIZ / "demo" / "lugar.json").read_text(encoding="utf-8"))

# Tesela 1°x1° de Copernicus DEM GLO-30 (bucket público de AWS Open Data, sin cuenta)
TESELA = "Copernicus_DSM_COG_10_S15_00_W076_00_DEM"
URL_DEM = f"https://copernicus-dem-30m.s3.amazonaws.com/{TESELA}/{TESELA}.tif"
LON0, LAT0 = -76.0, -14.0      # el primer píxel (PixelIsPoint) cae justo en la esquina NO
PASO = 1 / 3600                 # 1 arcosegundo


def bajar_dem():
    TMP.mkdir(parents=True, exist_ok=True)
    ruta = TMP / f"{TESELA}.tif"
    if not ruta.exists():
        import requests
        r = requests.get(URL_DEM, timeout=600)
        r.raise_for_status()
        ruta.write_bytes(r.content)
    return ruta


class Dem:
    """Recorte del DEM, opcionalmente reducido (promedio de bloques k×k), con muestreo bilineal en lon/lat."""

    def __init__(self, oeste, sur, este, norte, k=1):
        im = Image.open(bajar_dem())
        i0 = max(0, int((oeste - LON0) / PASO) - 2)
        i1 = min(3599, int((este - LON0) / PASO) + 3)
        j0 = max(0, int((LAT0 - norte) / PASO) - 2)
        j1 = min(3599, int((LAT0 - sur) / PASO) + 3)
        # ajusta el recorte a múltiplos de k para que la reducción no corra la grilla
        i1 = i0 + ((i1 - i0) // k) * k
        j1 = j0 + ((j1 - j0) // k) * k
        im = im.crop((i0, j0, i1, j1))
        if k > 1:
            im = im.reduce(k)
        self.w, self.h = im.size
        self.d = list(im.get_flattened_data() if hasattr(im, "get_flattened_data") else im.getdata())
        self.k = k
        # centro del píxel reducido (0,0) en coordenadas de píxel original
        self.i0 = i0 + (k - 1) / 2
        self.j0 = j0 + (k - 1) / 2

    def __call__(self, lon, lat):
        x = ((lon - LON0) / PASO - self.i0) / self.k
        y = ((LAT0 - lat) / PASO - self.j0) / self.k
        x = min(max(x, 0), self.w - 1.001)
        y = min(max(y, 0), self.h - 1.001)
        xi, yi = int(x), int(y)
        fx, fy = x - xi, y - yi
        d, w = self.d, self.w
        a = d[yi * w + xi]
        b = d[yi * w + xi + 1]
        c = d[(yi + 1) * w + xi]
        e = d[(yi + 1) * w + xi + 1]
        return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + e * fx) * fy


def metros(lon, lat):
    """Distancia (m) al centro del proyecto, en el plano local."""
    clon, clat = LUGAR["centro"]
    dx = (lon - clon) * 111320 * math.cos(math.radians(clat))
    dy = (lat - clat) * 110574
    return math.hypot(dx, dy)


def suavizado(t):
    t = min(max(t, 0.0), 1.0)
    return t * t * (3 - 2 * t)


TRANSICION_M = 260   # de la plataforma plana al terreno real


def aplanar(h, lon, lat):
    """Dentro de radio_plataforma_m, cota fija; luego una transición suave hasta el terreno real."""
    r = metros(lon, lat)
    R = LUGAR["radio_plataforma_m"]
    h0 = LUGAR["cota_plataforma_m"]
    if r <= R:
        return h0
    t = suavizado((r - R) / TRANSICION_M)
    return h0 + (h - h0) * t


# --- proyección web (EPSG:3857) ---
def lon_a_x(lon, z):
    return (lon + 180) / 360 * 2 ** z


def lat_a_y(lat, z):
    s = math.sin(math.radians(lat))
    return (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * 2 ** z


def x_a_lon(x, z):
    return x / 2 ** z * 360 - 180


def y_a_lat(y, z):
    n = math.pi - 2 * math.pi * y / 2 ** z
    return math.degrees(math.atan(math.sinh(n)))


def m_por_px(lat, z, tam=256):
    return 40075016.686 * math.cos(math.radians(lat)) / (2 ** z * tam)
