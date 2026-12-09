import hashlib
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from xml.etree import ElementTree as ET

from conversor import lector_svg
from conversor.geodesia import ZonaUTM

PLANOS = Path(__file__).resolve().parents[1]
COMPARTIDO = PLANOS / "ejemplos" / "sector-compartido"
CAD = PLANOS / "ejemplos" / "cad"
TEMPORAL = PLANOS.parent / ".tmp"


def leer(ruta):
    return json.loads(ruta.read_bytes())


class Conversion(unittest.TestCase):
    def setUp(self):
        TEMPORAL.mkdir(exist_ok=True)
        self.temporal = Path(self.enterContext(TemporaryDirectory(dir=TEMPORAL)))
        self.salida = self.temporal / "salida"

    def ejecutar(self, ejemplo=COMPARTIDO, archivo=None, catalogo=None, hitos=None):
        return subprocess.run(
            [sys.executable, "-B", str(PLANOS / "convertir_plano.py"),
             str(archivo or ejemplo / "S1.svg"), str(hitos or ejemplo / "hitos.json"),
             str(catalogo or ejemplo / "catalogo.json"), "--salida", str(self.salida)],
            capture_output=True, text=True, encoding="utf-8",
        )

    def convertir(self, ejemplo=COMPARTIDO, archivo=None):
        proceso = self.ejecutar(ejemplo, archivo)
        self.assertEqual(proceso.returncode, 0, proceso.stderr)
        informe = json.loads(proceso.stdout)
        ruta = self.salida / informe["archivo"]
        geojson = ruta.read_bytes()
        hash_corto = hashlib.sha256(geojson).hexdigest()[:16]
        self.assertEqual(ruta.name, f"S1.{hash_corto}.geojson")
        self.assertEqual(informe["bytes"], len(geojson))
        self.assertLess(len(geojson), 300_000)
        return informe, ruta, json.loads(geojson)

    def rechaza(self, mensaje, **opciones):
        proceso = self.ejecutar(**opciones)
        self.assertEqual(proceso.returncode, 1, proceso.stderr)
        self.assertIn(mensaje, proceso.stderr)
        self.assertEqual(proceso.stdout, "")
        self.assertFalse(self.salida.exists() and list(self.salida.iterdir()))

    def mutar_json(self, ruta, editar):
        contenido = leer(ruta)
        editar(contenido)
        destino = self.temporal / ruta.name
        destino.write_text(json.dumps(contenido), encoding="utf-8")
        return destino

    def mutar_svg(self, editar):
        svg = ET.parse(COMPARTIDO / "S1.svg")
        editar(svg.getroot())
        destino = self.temporal / "S1.svg"
        svg.write(destino, encoding="utf-8")
        return destino

    def verificar(self, ejemplo, archivo, cuenta):
        proceso = subprocess.run(
            [sys.executable, "-IB", str(PLANOS / "verificar_plano.py"),
             str(ejemplo / "catalogo.json"), "S1", str(archivo)],
            capture_output=True, text=True,
        )
        self.assertEqual(proceso.returncode, 0, proceso.stderr)
        self.assertIn(f"{cuenta} polígonos", proceso.stdout)

    def test_svg_reproduce_sector_compartido_y_verificador(self):
        # El sector compartido sale del masterplan ficticio de la demo (demo/generar/generar.mjs).
        informe, ruta, plano = self.convertir()
        manifiesto = leer(COMPARTIDO / "sector.json")
        cantidad = len(leer(COMPARTIDO / "catalogo.json")["filas"])
        self.assertGreater(cantidad, 100)
        self.assertEqual(manifiesto["geojson"], ruta.name)
        self.assertEqual((COMPARTIDO / manifiesto["geojson"]).read_bytes(), ruta.read_bytes())
        self.assertEqual(informe["cantidad_lotes"], cantidad)
        svg = ET.parse(COMPARTIDO / "S1.svg").getroot()
        contexto = {capa: len(svg.findall(f".//{lector_svg.SVG}g[@id='{capa}']/*"))
                    for capa in ("manzanas", "calles", "areas-comunes")}
        self.assertTrue(all(contexto.values()))
        self.assertEqual(informe["contexto"], contexto)
        self.assertEqual(len(informe["lotes"]), cantidad)
        self.assertLessEqual(informe["max_redondeo_vertice_m"], 0.08)
        hito = next(h for h in informe["hitos"] if h["uso"] == "verificacion")
        self.assertEqual(hito["id"], "ovalo-central")
        self.assertAlmostEqual(hito["desplazamiento_m"], 0.144, delta=0.002)
        self.assertEqual(plano["type"], "FeatureCollection")
        self.assertEqual((plano["proyecto"], plano["sector"]), (manifiesto["proyecto"], "S1"))
        self.assertEqual(manifiesto["proyecto"], "brisas-de-arenisca")
        for f in plano["features"]:
            self.assertEqual(f["id"], f["properties"]["id"])
            [anillo] = f["geometry"]["coordinates"]
            self.assertEqual(anillo[0], anillo[-1])
            for lon, lat in anillo:
                self.assertAlmostEqual(lon, round(lon, 6), places=8)
                self.assertAlmostEqual(lat, round(lat, 6), places=8)
        self.verificar(COMPARTIDO, ruta, cantidad)
        self.verificar(COMPARTIDO, COMPARTIDO / "S1.svg", cantidad)

    def test_catalogo_y_contrato_publico_v2(self):
        manifiesto = leer(COMPARTIDO / "sector.json")
        catalogo = leer(COMPARTIDO / manifiesto["catalogo"])
        publico = leer(COMPARTIDO / manifiesto["publico"])
        geojson = leer(COMPARTIDO / manifiesto["geojson"])
        self.assertEqual(set(publico), {"v", "proyecto", "revision", "publicado_en", "sectores", "campos", "lotes"})
        self.assertEqual((publico["v"], publico["proyecto"], publico["sectores"]), (2, manifiesto["proyecto"], ["S1"]))
        campos = {"disponible": ["estado", "area_m2", "precio_contado", "planes"],
                  "separado": ["estado", "area_m2"], "vendido": ["estado"]}
        self.assertEqual(publico["campos"], campos)
        self.assertEqual({f["id"] for f in geojson["features"]}, set(publico["lotes"]))
        self.assertEqual({f["codigo"] for f in catalogo["filas"]}, set(publico["lotes"]))
        for fila in catalogo["filas"]:
            estado = fila["estado"]
            esperado = [fila[c] if c in campos[estado] else None
                        for c in ("estado", "area_m2", "precio_contado", "planes")]
            if esperado[3] is not None:
                esperado[3] = [[p["meses"], p["inicial"], p["cuota"]] for p in esperado[3]]
            self.assertEqual(publico["lotes"][fila["codigo"]], esperado)
        self.assertEqual(publico["lotes"]["S1-A-2"][2:], [None, []])
        self.assertEqual(publico["lotes"]["S1-A-3"][2:], [0, [[36, None, 900]]])
        self.assertEqual(publico["lotes"]["S1-A-4"][0], "separado")
        self.assertEqual(publico["lotes"]["S1-A-5"], ["vendido", None, None, None])

    def test_dxf_utm_con_textos_y_bloques(self):
        informe, ruta, plano = self.convertir(CAD, CAD / "S1-recorte.dxf")
        codigos = {f["codigo"] for f in leer(CAD / "catalogo.json")["filas"]}
        self.assertEqual(codigos, {f"S1-A-{i}" for i in range(1, len(codigos) + 1)})
        self.assertEqual(informe["cantidad_lotes"], len(codigos))
        # Los hitos vienen en longitud/latitud: el ajuste usa la zona UTM del lugar de la demo.
        self.assertEqual(informe["crs_ajuste"], ZonaUTM.para(*leer(CAD / "hitos.json")["hitos"][0]["destino"]).epsg)
        self.assertEqual({f["id"] for f in plano["features"]}, codigos)
        dxf = (CAD / "S1-recorte.dxf").read_text(encoding="utf-8")
        for entidad in ("LWPOLYLINE", "POLYLINE", "TEXT", "MTEXT", "INSERT", "ATTRIB", "LINE", "ARC", "CIRCLE", "POINT"):
            self.assertIn(f"\n{entidad}\n", dxf)
        contexto = plano["contexto"]["features"]
        tipos = {f["properties"]["capa"]: f["geometry"]["type"] for f in contexto}
        self.assertEqual(tipos, {"manzanas": "Polygon", "calles": "LineString", "areas-comunes": "Polygon"})
        hito = next(h for h in informe["hitos"] if h["uso"] == "verificacion")
        self.assertAlmostEqual(hito["desplazamiento_m"], 0.109, delta=0.002)
        self.verificar(CAD, ruta, len(codigos))

    def test_dxf_abierto(self):
        self.rechaza("contorno abierto en lotes", ejemplo=CAD, archivo=CAD / "S1-abierto.dxf")

    def test_hito_de_verificacion_mal_medido_30_m(self):
        def desplazar(d):
            d["hitos"][-1]["destino"][0] += 30

        hitos = self.mutar_json(COMPARTIDO / "hitos.json", desplazar)
        self.rechaza("Hito ovalo-central (verificacion): desplazamiento", hitos=hitos)

    def test_plano_corrido_30_m(self):
        # El dibujo entero corrido 30 m con los hitos.json de siempre (revisión integrada, hallazgo 1).
        def correr(raiz):
            raiz.set("transform", "translate(30 0)")

        self.rechaza("El plano está corrido", archivo=self.mutar_svg(correr))

    def test_lotes_corridos_respecto_del_resto(self):
        # Solo la capa de lotes corrida 30 m: los hitos coinciden, pero los lotes caen fuera de sus manzanas.
        def correr_lotes(raiz):
            raiz.find(f".//{lector_svg.SVG}g[@id='lotes']").set("transform", "translate(30 0)")

        self.rechaza("problema(s) de topología", archivo=self.mutar_svg(correr_lotes))

    def test_lote_encima_de_otro(self):
        # S1-A-2 dibujado encima de S1-A-1, con su misma área: el control de área no lo ve.
        def encimar(raiz):
            puntos = raiz.find(f".//{lector_svg.SVG}polygon[@id='S1-A-1']").get("points")
            dos = raiz.find(".//*[@id='S1-A-2']")
            if dos.tag == f"{lector_svg.SVG}polygon":
                dos.set("points", puntos)
            else:
                dos.set("d", f"M {puntos} Z")

        catalogo = self.mutar_json(COMPARTIDO / "catalogo.json", lambda d: next(
            f for f in d["filas"] if f["codigo"] == "S1-A-2").update(area_m2=next(
                f for f in d["filas"] if f["codigo"] == "S1-A-1")["area_m2"]))
        self.rechaza("S1-A-2: se superpone con S1-A-1", archivo=self.mutar_svg(encimar), catalogo=catalogo)

    def test_hito_sin_dibujar(self):
        def borrar_hito(raiz):
            capa = raiz.find(f".//{lector_svg.SVG}g[@id='hitos']")
            capa.remove(capa.find(f"{lector_svg.SVG}circle[@id='ovalo-central']"))

        self.rechaza("Hito ovalo-central: no está dibujado en la capa HITOS", archivo=self.mutar_svg(borrar_hito))

    def test_dxf_corrido_30_m(self):
        dxf = (CAD / "S1-recorte.dxf").read_text(encoding="utf-8").splitlines()
        # Corre 30 m en x todas las coordenadas X (código 10) de las entidades, hitos incluidos.
        en_entidades = False
        for i in range(0, len(dxf) - 1, 2):
            codigo, valor = dxf[i].strip(), dxf[i + 1].strip()
            if codigo == "2" and valor in ("ENTITIES", "HEADER", "TABLES", "BLOCKS", "OBJECTS"):
                en_entidades = valor == "ENTITIES"
            elif en_entidades and codigo == "10":
                dxf[i + 1] = str(float(valor) + 30)
        destino = self.temporal / "S1-corrido.dxf"
        destino.write_text("\n".join(dxf) + "\n", encoding="utf-8")
        self.rechaza("El plano está corrido", ejemplo=CAD, archivo=destino)

    def test_hito_de_verificacion_pegado_a_uno_de_ajuste(self):
        x, y = leer(COMPARTIDO / "hitos.json")["hitos"][0]["plano"]

        def acercar(d):
            d["hitos"][-1]["plano"] = [x + 6, y]

        def acercar_en_el_dibujo(raiz):
            e = raiz.find(f".//{lector_svg.SVG}circle[@id='ovalo-central']")
            e.set("cx", str(x + 6))
            e.set("cy", str(y))

        hitos = self.mutar_json(COMPARTIDO / "hitos.json", acercar)
        self.rechaza("demasiado cerca de un hito de ajuste", hitos=hitos, archivo=self.mutar_svg(acercar_en_el_dibujo))

    def test_hito_independiente_requerido(self):
        hitos = self.mutar_json(COMPARTIDO / "hitos.json", lambda d: d["hitos"].pop())
        self.rechaza("hito independiente", hitos=hitos)

    def test_falla_si_no_coincide_catalogo(self):
        def cambiar_area(d):
            d["filas"][0]["area_m2"] += 10

        def cambiar_codigo(d):
            d["filas"][0]["codigo"] = "S1-ZZ-001"

        for editar, mensaje in ((cambiar_area, "superan el umbral de área"),
                                (cambiar_codigo, "Fila sin polígono (1): S1-ZZ-001")):
            with self.subTest(mensaje=mensaje):
                catalogo = self.mutar_json(COMPARTIDO / "catalogo.json", editar)
                self.rechaza(mensaje, catalogo=catalogo)

    def test_svg_con_id_repetido(self):
        def repetir(raiz):
            namespace = lector_svg.SVG
            primero, segundo, *_ = raiz.findall(f".//{namespace}g[@id='lotes']/{namespace}g/*")
            segundo.set("id", primero.get("id"))

        self.rechaza("ID repetido S1-A-1", archivo=self.mutar_svg(repetir))

    def test_svg_con_poligono_cruzado(self):
        def cruzar(raiz):
            e = raiz.find(f".//{lector_svg.SVG}polygon[@id='S1-A-1']")
            e.set("points", "0,0 10,10 0,10 10,0")

        self.rechaza("polígono de área cero, con lados cruzados", archivo=self.mutar_svg(cruzar))

    def test_geojson_demasiado_grande(self):
        def alargar(raiz):
            e = raiz.find(f".//{lector_svg.SVG}g[@id='manzanas']/{lector_svg.SVG}path")
            e.set("data-nombre", "x" * 300_000)

        self.rechaza("el límite es menos de 300000", archivo=self.mutar_svg(alargar))


class Lectores(unittest.TestCase):
    def test_svg_transformaciones_y_curvas(self):
        dibujo = lector_svg.leer(b"""
          <svg xmlns="http://www.w3.org/2000/svg">
            <g id="calleS" transform="translate(12 8) rotate(90)">
              <path d="m 1,0 q 5,10 10,0 t 10,0 a 5,5 0 0 1 5,5"/>
            </g>
          </svg>
        """, "brisas-de-arenisca", "S1")
        [forma] = dibujo.formas
        [puntos] = forma.aplanar(0.05)
        self.assertFalse(forma.cerrada)
        self.assertGreater(len(puntos), 15)
        self.assertAlmostEqual(puntos[0][0], 12)
        self.assertAlmostEqual(puntos[0][1], 9)
        self.assertAlmostEqual(puntos[-1][0], 7)
        self.assertAlmostEqual(puntos[-1][1], 34)

    def test_coordenada_conocida_utm(self):
        zona = ZonaUTM(18, True)
        e, n = zona.a_utm(-75, 0)
        self.assertAlmostEqual(e, 500000, places=6)
        self.assertAlmostEqual(n, 10000000, places=6)
        lon, lat = zona.a_lonlat(e, n)
        self.assertAlmostEqual(lon, -75, places=10)
        self.assertAlmostEqual(lat, 0, places=10)
