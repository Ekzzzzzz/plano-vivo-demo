"""Genera las teselas de relieve (Terrarium PNG, 256 px) en web/public/relieve/ y relieve.json.

Fuente: Copernicus DEM GLO-30 (licencia libre de la UE/ESA, permite reproducir, distribuir y modificar).
Dentro de radio_plataforma_m el terreno queda a cota fija (la plataforma del proyecto); afuera, los cerros reales.
Las cotas se redondean a 1 m (a 2 m en los zooms lejanos): no se nota y las PNG pesan mucho menos.

Uso: python3 demo/marca/relieve.py"""
import json, math, shutil
from PIL import Image
from comun import (LUGAR, RAIZ, Dem, aplanar, lon_a_x, lat_a_y, x_a_lon, y_a_lat, m_por_px)

SALIDA = RAIZ / "web" / "public" / "relieve"
ZMIN, ZMAX = 10, 12
# cobertura de cada zoom alrededor del centro; bounds = la de z12, así MapLibre nunca pide una tesela que no existe.
# z10 y z11 cubren más (sus teselas son más grandes y se dibujan enteras): el fondo lejano sigue teniendo cerros.
RADIO_KM = {12: 7.0, 11: 7.0, 10: 12.0}
REDONDEO = {12: 1, 11: 2, 10: 3}
# Aviso literal del Art. 6 (b) de la licencia del Copernicus WorldDEM-30 (datos modificados: plataforma aplanada)
CARGO = ("produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH "
         "2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved")

clon, clat = LUGAR["centro"]


def caja(radio_km):
    dlat = radio_km / 110.574
    dlon = radio_km / (111.320 * math.cos(math.radians(clat)))
    return clon - dlon, clat - dlat, clon + dlon, clat + dlat


def main():
    if SALIDA.exists():
        for hijo in SALIDA.iterdir():
            if hijo.is_dir():
                shutil.rmtree(hijo)
    SALIDA.mkdir(parents=True, exist_ok=True)
    total, n = 0, 0
    o_max, s_max, e_max, n_max = caja(RADIO_KM[ZMAX])
    for z in range(ZMIN, ZMAX + 1):
        oeste, sur, este, norte = caja(RADIO_KM[z])
        k = max(1, round(m_por_px(clat, z) / 30))            # reduce el DEM a la resolución del zoom
        x0, x1 = int(lon_a_x(oeste, z)), int(lon_a_x(este, z))
        y0, y1 = int(lat_a_y(norte, z)), int(lat_a_y(sur, z))
        # el recorte del DEM cubre las teselas completas (MapLibre dibuja la tesela entera)
        dem = Dem(x_a_lon(x0, z) - 0.01, y_a_lat(y1 + 1, z) - 0.01, x_a_lon(x1 + 1, z) + 0.01, y_a_lat(y0, z) + 0.01, k=k)
        red = REDONDEO[z]
        for tx in range(x0, x1 + 1):
            for ty in range(y0, y1 + 1):
                im = Image.new("RGB", (256, 256))
                px = im.load()
                for j in range(256):
                    lat = y_a_lat(ty + (j + 0.5) / 256, z)
                    for i in range(256):
                        lon = x_a_lon(tx + (i + 0.5) / 256, z)
                        h = aplanar(dem(lon, lat), lon, lat)
                        v = int(round(h / red) * red) + 32768
                        px[i, j] = (v >> 8, v & 255, 0)
                ruta = SALIDA / str(z) / str(tx) / f"{ty}.png"
                ruta.parent.mkdir(parents=True, exist_ok=True)
                im.save(ruta, optimize=True)
                total += ruta.stat().st_size
                n += 1
        print(f"z{z}: x {x0}-{x1}, y {y0}-{y1}, DEM reducido x{k}, acumulado {total / 1024:.0f} KB")
    info = {
        "tiles": ["/relieve/{z}/{x}/{y}.png"],
        "encoding": "terrarium",
        "tileSize": 256,
        "minzoom": ZMIN,
        "maxzoom": ZMAX,
        "bounds": [round(v, 5) for v in (o_max, s_max, e_max, n_max)],
        "cota_plataforma_m": LUGAR["cota_plataforma_m"],
        "radio_plataforma_m": LUGAR["radio_plataforma_m"],
        "cobertura_km": {str(z): RADIO_KM[z] for z in range(ZMIN, ZMAX + 1)},
        "nota": "Rutas relativas al sitio (anteponer location.origin para MapLibre). bounds = la cobertura de z12; "
                "todas las teselas que tocan bounds existen en cada zoom. Las de z10 y z11 cubren más (cobertura_km "
                "y teselas enteras), así que el fondo lejano también tiene cerros. Más allá de ~30 km no hay relieve: "
                "conviene limitar la cámara (maxBounds) o usar niebla.",
        "atribucion": CARGO,
        "teselas": n,
        "peso_bytes": total,
    }
    (SALIDA / "relieve.json").write_text(json.dumps(info, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{n} teselas, {total / 1024:.0f} KB")


if __name__ == "__main__":
    main()
