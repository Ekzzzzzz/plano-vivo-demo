// El cálculo del cotizador, sin DOM (se prueba en pruebas/cotizador.test.mjs).
import type { Financiamiento } from "./tipos.ts";

export interface Cotizacion {
  precio: number;
  pct: number;
  meses: number;
  /** Cuota inicial total (incluye la separación) */
  inicial: number;
  separacion: number;
  /** Lo que falta de la inicial después de separar */
  restoInicial: number;
  /** Saldo a financiar en cuotas */
  saldo: number;
  cuota: number;
  /** Inicial + cuotas */
  total: number;
  intereses: number;
}

/** Porcentajes de inicial que ofrece el deslizador (de 5 en 5 entre el mínimo y el máximo) */
export function pasosInicial(f: Financiamiento): number[] {
  const pasos: number[] = [];
  for (let p = f.inicial_min_pct; p <= f.inicial_max_pct + 1e-9; p += 5) pasos.push(Math.round(p * 100) / 100);
  if (pasos.at(-1) !== f.inicial_max_pct) pasos.push(f.inicial_max_pct);
  return pasos;
}

/** Valores de arranque: 20 % de inicial (o el mínimo) y el plazo de 36 meses si existe (si no, el más largo) */
export function inicialPorDefecto(f: Financiamiento): { pct: number; meses: number } {
  const pct = Math.min(f.inicial_max_pct, Math.max(f.inicial_min_pct, 20));
  const meses = f.plazos_meses.includes(36) ? 36 : Math.max(...f.plazos_meses);
  return { pct, meses };
}

const redondear = (n: number) => Math.round(n * 100) / 100;

export function cotizar(precio: number, f: Financiamiento, pct: number, meses: number): Cotizacion {
  const p = Math.min(f.inicial_max_pct, Math.max(f.inicial_min_pct, pct));
  const inicial = Math.round((precio * p) / 100);
  const separacion = Math.min(f.separacion, inicial);
  const saldo = precio - inicial;
  let cuota: number;
  if (!f.tea || f.tea <= 0) cuota = saldo / meses;
  else {
    // sistema francés con la tasa mensual equivalente a la TEA
    const i = Math.pow(1 + f.tea / 100, 1 / 12) - 1;
    cuota = (saldo * i) / (1 - Math.pow(1 + i, -meses));
  }
  cuota = redondear(cuota);
  const total = redondear(inicial + cuota * meses);
  return { precio, pct: p, meses, inicial, separacion, restoInicial: inicial - separacion, saldo, cuota, total, intereses: redondear(total - precio) };
}
