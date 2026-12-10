import type { Datos, Lote, Proyecto } from './datos/tipos.ts';

/** Lo que comparten las vistas del panel. */
export type Contexto = {
  datos: Datos;
  proyecto: Proyecto;
  excelEjemplo?: string;
  /** Copia local de los lotes (se actualiza con cada guardado o importación). */
  lotes: Lote[];
  recargarLotes(): Promise<void>;
  /** Mensaje breve abajo de la pantalla. */
  avisar(texto: string, tipo?: 'ok' | 'error'): void;
  /** Muestra el error; si la sesión venció, vuelve a la pantalla de entrada. */
  fallar(error: unknown, donde?: HTMLElement): void;
};

export function nombreEtapa(sector: string): string {
  const numero = /^S(\d+)$/.exec(sector)?.[1];
  return numero ? `Etapa ${numero}` : sector;
}
