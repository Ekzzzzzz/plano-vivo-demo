// Formatos y búsqueda. Sin DOM ni importaciones de valores: lo usan el navegador, la portada al construir y las pruebas.
import type { LotePlano } from "./tipos.ts";

const NBSP = " ";

/** 28000 → "S/ 28 000"; con decimales: 7402.28 → "S/ 7 402,28". Espacios que no se cortan. */
export function soles(n: number, decimales = 0): string {
  const fijo = Math.abs(n).toFixed(decimales);
  const [entero, frac] = fijo.split(".") as [string, string | undefined];
  const miles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
  return `${n < 0 ? "−" : ""}S/${NBSP}${miles}${frac ? `,${frac}` : ""}`;
}

/** 128.5 → "128,5"; 144 → "144" */
export function num(n: number, decimales = 2): string {
  const t = Number.isInteger(n) ? String(n) : n.toFixed(decimales).replace(/0+$/, "").replace(/\.$/, "");
  return t.replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
}

export function nombreLote(l: Pick<LotePlano, "mz" | "lote">): string {
  return `Mz ${l.mz} · Lote ${l.lote}`;
}

/** Códigos de lote: sector-manzana-número, p. ej. S1-A-7 */
export const RE_CODIGO = /^[A-Z0-9]{1,4}-[A-Z0-9]{1,4}-[A-Z0-9]{1,5}$/;

function normalizar(t: string): string {
  return t.toUpperCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();
}

/**
 * Lotes que puede querer decir una búsqueda: "Mz A lote 7", "A7", "a-7", "S1-A-7", "s1 a 7".
 * Si la misma manzana existe en dos etapas, devuelve los dos (la interfaz pregunta cuál).
 */
export function buscarLotes(texto: string, lotes: LotePlano[]): LotePlano[] {
  const t = normalizar(texto);
  if (!t) return [];
  const exacto = lotes.filter((l) => l.id === t.replace(/\s+/g, "-"));
  if (exacto.length) return exacto;
  const limpio = t.replace(/\b(ETAPA|SECTOR)\s*(\d+)\b/g, "S$2").replace(/MANZANA|MZ\.?|LOTE|LT\.?|N[°º]/g, " ")
    .replace(/[-_,.#/]+/g, " ").replace(/\s+/g, " ").trim();
  const conSector = limpio.match(/^(S\d+)\s+([A-Z]{1,3}\d?)\s*(\d{1,4})$/);
  if (conSector) {
    const [, s, mz, n] = conSector as unknown as [string, string, string, string];
    return lotes.filter((l) => l.sector === s && l.mz === mz && l.lote === String(Number(n)));
  }
  const m = limpio.match(/^([A-Z]{1,3})\s*(\d{1,4})$/) ?? limpio.match(/^([A-Z]{1,3}\d)\s+(\d{1,4})$/);
  if (!m) return [];
  const [, mz, n] = m as unknown as [string, string, string];
  return lotes.filter((l) => l.mz === mz && l.lote === String(Number(n)));
}

/** "hace 4 s", "hace 3 min" */
export function hace(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `hace ${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `hace ${m} min` : `hace ${Math.round(m / 60)} h`;
}

/** Para meter texto en HTML. Acepta números (el id de una visita llega como número desde el borde). */
export function escapar(t: string | number): string {
  return String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
