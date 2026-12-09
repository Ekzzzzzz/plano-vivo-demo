// La interfaz de datos del panel. La vista solo habla con `Datos`; quién responde detrás es configuración.
import type { Exportacion } from '../excel/escribir-xlsx.ts';
import type { CambioImportacion, Carga, Comercial, Plan } from '../excel/importar.ts';

export type Estado = Comercial['estado'];
export type { Plan, Exportacion, CambioImportacion, Carga, Comercial };

export type Lote = Comercial & { codigo: string; sector: string; manzana: string; lote: string; revision: number };
export type Proyecto = { proyecto: string; nombre: string; campos?: Record<Estado, string[]> };
export type Cambios = Partial<Comercial>;
export type ResultadoGuardar = { conflicto: boolean; vigente: Comercial & { proyecto: string; codigo: string; revision: number } };
export type ResultadoImportacion = { solo_revisar: boolean; importacion_id: number | null; cambios: CambioImportacion[] };
export type Destino = 'proyecto' | 'lote' | 'lugar';
export type Medio = {
  id: number; proyecto: string; destino: Destino; clave: string | null; url: string; titulo: string;
  ancho: number | null; alto: number | null; creado_en: string;
};
export type Visita = {
  id: number; proyecto: string; lote: string | null; nombre: string; contacto: string; fecha: string; mensaje: string; creado_en: string;
};
export type Sesion = { token: string; usuario: { id: string; correo: string } };

export interface Datos {
  /** Abre sesión con correo y clave. */
  entrar(correo: string, clave: string): Promise<Sesion>;
  /** Retoma una sesión guardada (al recargar la página). */
  retomar(sesion: Sesion): void;
  salir(): Promise<void>;
  /** Los proyectos donde la persona es editora. */
  proyectos(): Promise<Proyecto[]>;
  lotes(proyecto: string): Promise<Lote[]>;
  /** Guarda con la revisión que la persona vio; si otro lo cambió antes, devuelve `conflicto` y el vigente. */
  guardarLote(proyecto: string, codigo: string, revision: number, cambios: Cambios): Promise<ResultadoGuardar>;
  exportar(proyecto: string): Promise<Exportacion>;
  /** `soloRevisar` = vista previa; para confirmar se manda la misma lista de cambios que se vio. */
  importar(carga: Carga, soloRevisar: boolean, cambiosRevisados?: CambioImportacion[]): Promise<ResultadoImportacion>;
  /** Sube la imagen ya achicada (WebP) y devuelve su URL pública. */
  subirImagen(proyecto: string, archivo: string, imagen: Blob): Promise<string>;
  registrarMedio(proyecto: string, destino: Destino, clave: string | null, url: string, titulo: string, ancho: number, alto: number): Promise<Medio>;
  quitarMedio(proyecto: string, id: number): Promise<boolean>;
  medios(proyecto: string): Promise<Medio[]>;
  visitas(proyecto: string): Promise<Visita[]>;
}

/** Un error para mostrar: `mensaje` va en palabras simples; `codigo` es el de la base o del servicio. */
export class ErrorDatos extends Error {
  codigo: string;
  estado: number;
  constructor(mensaje: string, codigo = '', estado = 0) {
    super(mensaje);
    this.name = 'ErrorDatos';
    this.codigo = codigo;
    this.estado = estado;
  }
}
