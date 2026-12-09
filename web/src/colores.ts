/**
 * Colores de estado aprobados para el producto. No se cambian:
 * Disponible #48B76D sólido, Separado #F4D34D con rayas diagonales, Vendido #C1C6C4 con puntos.
 * La trama distingue los estados sin depender del color. El resto es la paleta de la maqueta (suelo, calles, parques).
 * Sin importaciones: lo usan la portada al construir (Node) y el navegador.
 */
export const ESTADO = {
  disponible: { color: "#48b76d", trama: null, nombre: "Disponible", plural: "Disponibles" },
  separado: { color: "#f4d34d", trama: "#654e13", nombre: "Separado", plural: "Separados" },
  vendido: { color: "#c1c6c4", trama: "#48534f", nombre: "Vendido", plural: "Vendidos" },
} as const;

export const COLOR = {
  /** Lote elegido: borde oscuro y halo claro */
  elegidoBorde: "#0b2a1b",
  elegidoHalo: "#fffdf6",
  borde: "#fdfcf7",
  /** Lotes de un sector aún no publicado */
  sinPublicar: "#e6e1d6",
  arena: "#efe9dd",
  limite: "#e7e0d1",
  calle: "#b9b4aa",
  calleBorde: "#a7a197",
  vereda: "#f6f3ec",
  manzana: "#ece6da",
  pasto: "#a9c98a",
  pastoOscuro: "#7fa865",
  plaza: "#e9e2d2",
  agua: "#8fc4d8",
  flores: "#e7a3b5",
  arbol: "#5f8f4a",
  tinta: "#1d2a24",
} as const;
