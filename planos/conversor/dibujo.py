"""Lo que los lectores de DXF y SVG entregan, igual para los dos formatos."""
from dataclasses import dataclass, field
import re
from typing import Callable, Optional
import unicodedata

CAPAS_GEOMETRIA = {
    "LOTES": "lotes",
    "MANZANAS": "manzanas",
    "CALLES": "calles",
    "AREAS COMUNES": "areas-comunes",
}


def normalizar_capa(nombre):
    """Compara nombres de capa sin fijarse en mayúsculas, tildes, guiones bajos de Illustrator (`_x2D_` = «-»,
    `Lotes_1_` = copia de «Lotes») ni espacios repetidos."""
    t = re.sub(r"_x([0-9A-Fa-f]{2})_", lambda m: chr(int(m.group(1), 16)), nombre or "")
    t = re.sub(r"_\d+_$", "", t)
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
    return " ".join(t.replace("_", " ").replace("-", " ").upper().split())


class PlanoIlegible(ValueError):
    """El archivo no se puede leer como plano (formato, codificación o estructura)."""


@dataclass
class Forma:
    """Una línea o un contorno del dibujo. Las curvas se guardan sin aplanar: aplanar(tol) da los anillos/
    tramos como listas de puntos, con tol (error de cuerda) en unidades del dibujo."""
    capa: str
    cerrada: bool
    aplanar: Callable[[float], list]
    origen: str
    codigo: str | None = None
    nombre: str | None = None


@dataclass
class Etiqueta:
    """Un texto (TEXT, MTEXT, <text>) o un bloque con atributos (INSERT + ATTRIB)."""
    capa: str
    punto: tuple
    texto: str
    origen: str
    atributos: dict = field(default_factory=dict)


@dataclass
class Dibujo:
    formato: str                      # dxf | svg
    eje_y_abajo: bool                 # SVG: la y crece hacia abajo
    metros_por_unidad: Optional[float]  # DXF con $INSUNITS; None si no se sabe
    unidades: str
    formas: list = field(default_factory=list)
    etiquetas: list = field(default_factory=list)
    avisos: list = field(default_factory=list)
    ignorados: dict = field(default_factory=dict)  # tipo de entidad no usada → cantidad
    # Marcas de la capa HITOS en coordenadas del dibujo: (id o None, (x, y), origen). Atan el dibujo a hitos.json.
    hitos: list = field(default_factory=list)

    def ignorar(self, tipo):
        self.ignorados[tipo] = self.ignorados.get(tipo, 0) + 1
