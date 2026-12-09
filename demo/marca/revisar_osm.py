"""Revisa en OpenStreetMap (Overpass) qué hay cerca del lugar: todo a < 2 km y áreas protegidas o
arqueológicas a < 15 km. Imprime un resumen; se corre a mano al elegir el lugar."""
import json, time, requests
from comun import LUGAR

lon, lat = LUGAR["centro"]
UA = {"User-Agent": "plano-vivo-demo/1.0 (revision de zona)"}
SERV = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter",
        "https://maps.mail.ru/osm/tools/overpass/api/interpreter"]
CONSULTAS = {
    "todo a < 2 km": f'[out:json][timeout:90];(way(around:2000,{lat},{lon});node(around:2000,{lat},{lon})(if:count_tags()>0););out tags center 300;',
    "protegido/arqueológico a < 15 km": f'[out:json][timeout:90];(nwr(around:15000,{lat},{lon})[boundary~"protected_area|national_park"];nwr(around:15000,{lat},{lon})[historic];nwr(around:15000,{lat},{lon})[leisure=nature_reserve];);out tags center 100;',
    "pueblos y caminos a < 6 km": f'[out:json][timeout:90];(node(around:6000,{lat},{lon})[place];way(around:6000,{lat},{lon})[highway];way(around:6000,{lat},{lon})[landuse];);out tags center 300;',
}
for titulo, q in CONSULTAS.items():
    for s in SERV:
        try:
            r = requests.post(s, data={"data": q}, headers=UA, timeout=120)
            els = r.json()["elements"]
            break
        except Exception as e:
            print("  (falló", s, type(e).__name__, ")")
            time.sleep(3)
    else:
        print(titulo, ": sin respuesta")
        continue
    print(f"{titulo}: {len(els)} elementos")
    resumen = {}
    for e in els:
        t = e.get("tags", {})
        clave = next((f"{k}={t[k]}" for k in ("place", "highway", "landuse", "building", "boundary", "historic", "leisure", "waterway", "natural", "power", "man_made") if k in t), "otro")
        if "name" in t:
            clave += f" ({t['name']}; {t.get('protect_class', '')} {t.get('protection_title', '')})"
        resumen[clave] = resumen.get(clave, 0) + 1
    for k, v in sorted(resumen.items(), key=lambda kv: -kv[1]):
        print(f"   {k}: {v}")
    time.sleep(2)
