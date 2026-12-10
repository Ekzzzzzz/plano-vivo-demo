// El módulo que arma scripts/sitio.mjs al construir, con lo que entregan las piezas datos y marca.
declare module "virtual:recursos" {
  import type { Financiamiento } from "./tipos";
  export const proyecto: { slug: string; nombre: string; financiamiento: Financiamiento | null };
  /** Fondo del mapa 2D ("foto aérea") de la pieza marca, o null */
  export const suelo:
    | { tipo: "teselas"; tiles: string[]; tileSize: number; minzoom: number; maxzoom: number; bounds: number[] | null; atribucion: string }
    | { tipo: "imagen"; url: string; coordenadas: [[number, number], [number, number], [number, number], [number, number]]; atribucion: string }
    | ({ tipo: "pintado"; tileSize: number; maxzoom: number; bounds: number[]; fondo: string | null; atribucion: string }
       & import("./suelo").ConfigSuelo)
    | null;
  /** Relieve (raster-dem) para la Maqueta 3D, o null */
  export const relieve: {
    tiles: string[]; encoding: "terrarium" | "mapbox"; tileSize: number; minzoom: number; maxzoom: number;
    bounds: number[] | null; cota: number | null; atribucion: string;
  } | null;
}
