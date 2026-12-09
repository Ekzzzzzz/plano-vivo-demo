"""UTM (WGS84) <-> longitud/latitud y medidas en metros, sin bibliotecas.

Proyección transversa de Mercator con las series de Krüger de orden 3 (n³), las de la
documentación de UTM de uso común: error por debajo del milímetro dentro de una zona.
"""
import math
import re

A_WGS84 = 6378137.0
F_WGS84 = 1 / 298.257223563
K0 = 0.9996

_n = F_WGS84 / (2 - F_WGS84)
_A = A_WGS84 / (1 + _n) * (1 + _n ** 2 / 4 + _n ** 4 / 64)
_ALFA = (_n / 2 - 2 * _n ** 2 / 3 + 5 * _n ** 3 / 16, 13 * _n ** 2 / 48 - 3 * _n ** 3 / 5, 61 * _n ** 3 / 240)
_BETA = (_n / 2 - 2 * _n ** 2 / 3 + 37 * _n ** 3 / 96, _n ** 2 / 48 + _n ** 3 / 15, 17 * _n ** 3 / 480)
_DELTA = (2 * _n - 2 * _n ** 2 / 3 - 2 * _n ** 3, 7 * _n ** 2 / 3 - 8 * _n ** 3 / 5, 56 * _n ** 3 / 15)
_E = 2 * math.sqrt(_n) / (1 + _n)  # primera excentricidad
_E2 = F_WGS84 * (2 - F_WGS84)


class ZonaUTM:
    """Una zona UTM: número 1–60 y hemisferio."""

    def __init__(self, numero, sur):
        if not 1 <= numero <= 60:
            raise ValueError(f"Zona UTM {numero} fuera de rango (1–60)")
        self.numero = numero
        self.sur = sur
        self.lon0 = math.radians(-183 + 6 * numero)

    @classmethod
    def para(cls, lon, lat):
        return cls(min(60, int((lon + 180) // 6) + 1), lat < 0)

    def __repr__(self):
        return f"UTM {self.numero}{'S' if self.sur else 'N'}"

    @property
    def epsg(self):
        return f"EPSG:{32700 + self.numero if self.sur else 32600 + self.numero}"

    def a_utm(self, lon, lat):
        """(lon, lat) en grados → (este, norte) en metros de la cuadrícula UTM."""
        fi = math.radians(lat)
        dl = math.radians(lon) - self.lon0
        t = math.sinh(math.atanh(math.sin(fi)) - _E * math.atanh(_E * math.sin(fi)))
        xi = math.atan2(t, math.cos(dl))
        eta = math.atanh(math.sin(dl) / math.sqrt(1 + t * t))
        x = eta + sum(a * math.cos(2 * j * xi) * math.sinh(2 * j * eta) for j, a in enumerate(_ALFA, 1))
        y = xi + sum(a * math.sin(2 * j * xi) * math.cosh(2 * j * eta) for j, a in enumerate(_ALFA, 1))
        return 500000 + K0 * _A * x, (10000000 if self.sur else 0) + K0 * _A * y

    def a_lonlat(self, este, norte):
        """(este, norte) de la cuadrícula → (lon, lat) en grados."""
        xi = (norte - (10000000 if self.sur else 0)) / (K0 * _A)
        eta = (este - 500000) / (K0 * _A)
        xi2 = xi - sum(b * math.sin(2 * j * xi) * math.cosh(2 * j * eta) for j, b in enumerate(_BETA, 1))
        eta2 = eta - sum(b * math.cos(2 * j * xi) * math.sinh(2 * j * eta) for j, b in enumerate(_BETA, 1))
        chi = math.asin(math.sin(xi2) / math.cosh(eta2))
        fi = chi + sum(d * math.sin(2 * j * chi) for j, d in enumerate(_DELTA, 1))
        lon = self.lon0 + math.atan2(math.sinh(eta2), math.cos(xi2))
        return math.degrees(lon), math.degrees(fi)

def radios(lat):
    """Metros por radián en latitud (radio meridiano M) y en longitud (N·cos φ) en una latitud."""
    s = math.sin(math.radians(lat))
    w = math.sqrt(1 - _E2 * s * s)
    m = A_WGS84 * (1 - _E2) / w ** 3
    n = A_WGS84 / w
    return m, n * math.cos(math.radians(lat))


def a_metros_locales(anillo):
    """Coordenadas [lon, lat] en metros sobre el plano tangente en su centro."""
    lon0 = sum(p[0] for p in anillo) / len(anillo)
    lat0 = sum(p[1] for p in anillo) / len(anillo)
    m, nc = radios(lat0)
    return [((lon - lon0) * math.pi / 180 * nc, (lat - lat0) * math.pi / 180 * m) for lon, lat in anillo]


def distancia_m(p, q):
    """Distancia en metros entre dos puntos [lon, lat] cercanos (menos de unos km)."""
    (x1, y1), (x2, y2) = a_metros_locales([p, q])
    return math.hypot(x2 - x1, y2 - y1)


_EPSG_UTM = re.compile(r"^EPSG:32([67])(\d\d)$")
_PSAD56 = re.compile(r"^EPSG:(248\d\d|4248)$")


def leer_crs(texto):
    """'EPSG:32718' → ZonaUTM; 'EPSG:4326' → None (lon/lat). Otro sistema → ValueError con el porqué."""
    t = str(texto).strip().upper()
    m = _EPSG_UTM.match(t)
    if m:
        return ZonaUTM(int(m.group(2)), m.group(1) == "7")
    if t in {"EPSG:4326", "WGS84"}:
        return None
    if _PSAD56.match(t):
        raise ValueError(f"{texto} usa el datum PSAD56, incompatible con este ajuste WGS84. "
                         "Pide las coordenadas de los hitos en WGS84 (UTM 18S = EPSG:32718).")
    raise ValueError(f"Sistema de coordenadas {texto!r} no soportado: usa EPSG:327ZZ (UTM sur WGS84), "
                     "EPSG:326ZZ (UTM norte WGS84) o EPSG:4326 (longitud/latitud WGS84).")
