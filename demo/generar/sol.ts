// El sol de la demo: uno solo para el fondo pintado (sombras de casas y árboles en las teselas), la luz de la
// Maqueta 3D y las sombras de los objetos del proyecto. Si cambia aquí, hay que regenerar las teselas del fondo.
/** Azimut desde el norte, en grados y en sentido horario (de dónde viene la luz): media tarde, desde el oeste-noroeste */
export const SOL_AZIMUT = 300;
/** Altura del sol sobre el horizonte, en grados: bajo, para que las sombras se lean */
export const SOL_ALTURA = 38;
/** Hacia dónde cae la sombra, en metros este/norte por cada metro de alto */
export const SOMBRA_POR_METRO: [number, number] = (() => {
  const a = (SOL_AZIMUT * Math.PI) / 180, largo = 1 / Math.tan((SOL_ALTURA * Math.PI) / 180);
  return [-Math.sin(a) * largo, -Math.cos(a) * largo];
})();
