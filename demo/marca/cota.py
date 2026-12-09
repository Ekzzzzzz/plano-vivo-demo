"""Mide el terreno real del lugar: cota media, mínimo y máximo dentro del radio de la plataforma,
y el cerro más alto a 1,5–5 km. Sirve para fijar cota_plataforma_m en demo/lugar.json."""
import math
from comun import LUGAR, Dem, metros

clon, clat = LUGAR["centro"]
R = LUGAR["radio_plataforma_m"]
dem = Dem(clon - 0.06, clat - 0.06, clon + 0.06, clat + 0.06)
dentro, cerro = [], (-1e9, None)
paso = 1 / 3600
n = int(0.05 / paso)
for j in range(-n, n + 1):
    for i in range(-n, n + 1):
        lon, lat = clon + i * paso, clat + j * paso
        r = metros(lon, lat)
        h = dem(lon, lat)
        if r <= R:
            dentro.append(h)
        elif 1500 <= r <= 5000 and h > cerro[0]:
            cerro = (h, (round(lon, 4), round(lat, 4), round(r)))
m = sum(dentro) / len(dentro)
print(f"plataforma: media {m:.1f} m, min {min(dentro):.1f}, max {max(dentro):.1f}, n={len(dentro)}")
print(f"cerro más alto a 1,5–5 km: {cerro[0]:.0f} m en {cerro[1]} (sube {cerro[0] - m:.0f} m)")
