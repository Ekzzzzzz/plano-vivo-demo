/** [lng, lat] */
export type Punto = [number, number];

export type EstadoLote = "disponible" | "separado" | "vendido";

export interface Camara {
  centro: Punto;
  zoom: number;
  pitch: number;
  rumbo: number;
}

export interface Financiamiento {
  moneda: string;
  separacion: number;
  inicial_min_pct: number;
  inicial_max_pct: number;
  plazos_meses: number[];
  /** Tasa efectiva anual en %; 0 = sin intereses */
  tea: number;
}

export interface LotePlano {
  id: string;
  sector: string;
  mz: string;
  lote: string;
  /** Anillo sin repetir el primer punto, en orden horario */
  poly: Punto[];
  c: Punto;
  area_m2: number;
  frente_m?: number;
  fondo_m?: number;
  /** Largo de cada lado en el orden del anillo, desde el primer vértice */
  lados_m?: number[];
  calle?: string;
  esquina?: boolean;
  frente_parque?: boolean;
}

export interface Lugar {
  id: string;
  nombre: string;
  tipo: string;
  c: Punto;
  texto?: string;
}

/** web/public/datos/plano.json: la geometría estática (sin estado ni precio) */
export interface Plano {
  v: 1;
  proyecto: string;
  nombre: string;
  centro: Punto;
  rumbo: number;
  caja: [Punto, Punto];
  limite: Punto[];
  etapas: { id: string; nombre: string; poly: Punto[] }[];
  manzanas: { id: string; sector: string; poly: Punto[]; etiqueta: Punto }[];
  lotes: LotePlano[];
  calles: { nombre: string; eje: Punto[]; ancho_m: number }[];
  veredas: Punto[][];
  parques: { id: string; nombre: string; poly: Punto[] }[];
  plaza?: { poly: Punto[]; ovalo?: Punto[] };
  portico?: { c: Punto; rumbo: number; ancho_m: number };
  /** [lng, lat, alto_m, tipo] */
  arboles: [number, number, number, string][];
  lugares: Lugar[];
  camaras: { general: Camara; lejos: Camara };
  financiamiento: Financiamiento;
}

/** Plan publicado: [meses, inicial, cuota]; puede faltar uno de los importes */
export type PlanV2 = [number, number | null, number | null];
/** Tupla fija del contrato v2: un campo oculto ocupa null */
export type TuplaV2 = [EstadoLote, number | null, number | null, PlanV2[] | null];

/** Contrato público v2 (db/contrato-v2.md) */
export interface MapaPublico {
  v: 2;
  proyecto: string;
  revision: number;
  publicado_en: string;
  sectores: string[];
  campos: Partial<Record<EstadoLote, string[]>>;
  lotes: Record<string, TuplaV2>;
}

export interface Imagen {
  url: string;
  titulo?: string;
  ancho?: number;
  alto?: number;
  /** Opcional: "url 800w, url 1600w" si la pieza marca entrega varios tamaños */
  srcset?: string;
}

export interface Medios {
  v: 1;
  revision: number;
  proyecto: Imagen[];
  lotes: Record<string, Imagen[]>;
  lugares: Record<string, Imagen>;
}

/** Lo que se sabe de un lote en vivo, ya filtrado por la matriz `campos` (lo oculto queda undefined) */
export interface LoteVivo {
  estado: EstadoLote;
  area?: number;
  /** null = a consultar */
  precio?: number | null;
  planes?: PlanV2[];
}
