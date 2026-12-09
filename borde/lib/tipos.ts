// Tipos mínimos de Pages Functions (sin depender de @cloudflare/workers-types) y la interfaz de datos.

/** Un medio tal como lo lee la web pública (`/api/medios/<proyecto>`). */
export type Medio = { url: string; titulo: string; ancho?: number; alto?: number };

/** Formato del plan: `{ v, revision, proyecto[], lotes{}, lugares{} }`. */
export type Medios = {
  v: 1;
  revision: number;
  proyecto: Medio[];
  lotes: Record<string, Medio[]>;
  lugares: Record<string, Medio>;
};

/** Lo que manda el formulario "Agendar visita", ya validado. */
export type Visita = {
  proyecto: string;
  lote: string | null;
  nombre: string;
  contacto: string;
  fecha: string; // AAAA-MM-DD
  mensaje: string;
};

/**
 * De dónde salen los datos. Las funciones solo hablan con esta interfaz:
 * - en Cloudflare, `fuenteCloudflare` lee lo que el Worker publicador dejó en KV y agenda por la RPC de Supabase;
 * - en local, `demo/servidor/fuente-local.mjs` lee Postgres con el mismo rol `publicador` que usa el Worker.
 */
export interface Fuente {
  /** El JSON del contrato v2 (texto, tal cual se publica) o `null` si el proyecto no existe. */
  mapa(proyecto: string): Promise<string | null>;
  /** Solo lo subido desde el panel (sin lo del build) o `null` si el proyecto no existe. */
  medios(proyecto: string): Promise<Medios | null>;
  /** Guarda la visita. Lanza `ErrorDeDatos` si la base la rechaza por su contenido. */
  agendarVisita(visita: Visita): Promise<{ id: number }>;
}

/** La base rechazó el dato (lote inexistente, fecha fuera de rango…): es un 400, no un 503. */
export class ErrorDeDatos extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'ErrorDeDatos';
  }
}

/** Lo que usamos de un namespace de Workers KV. */
export interface KV {
  get(clave: string): Promise<string | null>;
}

/** Lo que usamos del binding de estáticos de Pages. */
export interface Estaticos {
  fetch(peticion: Request | string): Promise<Response>;
}

export interface Entorno {
  /** Inyectada por el adaptador local (o por las pruebas). En Cloudflare no existe. */
  FUENTE?: Fuente;
  /** KV con `mapa:<proyecto>` y `medios:<proyecto>`, escrito por el Worker publicador. */
  MAPAS?: KV;
  /** Los estáticos del sitio (Pages lo da solo). */
  ASSETS?: Estaticos;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
}

export type Contexto = {
  request: Request;
  env: Entorno;
  params: Record<string, string | string[]>;
  waitUntil?(promesa: Promise<unknown>): void;
};

export type Funcion = (contexto: Contexto) => Response | Promise<Response>;
