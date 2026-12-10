// Formatos y búsqueda. Sin DOM: lo usan el navegador, la portada al construir y las pruebas.
import type { LotePlano } from "./tipos.ts";

import { locale, t } from "./textos/catalogo.ts";

/** Precios en soles peruanos, con la presentación del idioma activo y siempre con el símbolo "S/"
 *  (Intl escribe "PEN" fuera del español de Perú). */
export function soles(n: number, decimales = 0, idioma = locale()): string {
  return new Intl.NumberFormat(idioma, {
    style: "currency", currency: "PEN", minimumFractionDigits: decimales, maximumFractionDigits: decimales,
  }).formatToParts(n).map((p) => (p.type === "currency" ? "S/" : p.value)).join("");
}

export function num(n: number, decimales = 2, idioma = locale()): string {
  return new Intl.NumberFormat(idioma, { maximumFractionDigits: decimales }).format(n);
}

export function porcentaje(n: number): string {
  return new Intl.NumberFormat(locale(), { style: "percent", maximumFractionDigits: 2 }).format(n / 100);
}

export function fechaCorta(iso: string): string {
  return iso ? new Intl.DateTimeFormat(locale(), { dateStyle: "long", timeZone: "UTC" }).format(new Date(iso)) : "";
}

export function nombreLote(l: Pick<LotePlano, "mz" | "lote">): string {
  return t("nombreLote", l);
}

export function nombreEtapa(id: string, nombre?: string): string {
  return /^S\d+$/.test(id) ? t("etapa", { n: num(Number(id.slice(1))) }) : nombre ?? id;
}

/** Códigos de lote: sector-manzana-número, p. ej. S1-A-7 */
export const RE_CODIGO = /^[A-Z0-9]{1,4}-[A-Z0-9]{1,4}-[A-Z0-9]{1,5}$/;

function normalizar(t: string): string {
  return t.toUpperCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").trim();
}

/**
 * Lotes que puede querer decir una búsqueda: "Mz A lote 7", "A7", "a-7", "S1-A-7", "s1 a 7".
 * Si la misma manzana existe en dos etapas, devuelve los dos (la interfaz pregunta cuál).
 */
export function buscarLotes(texto: string, lotes: LotePlano[]): LotePlano[] {
  const consulta = normalizar(texto);
  if (!consulta) return [];
  const exacto = lotes.filter((l) => l.id === consulta.replace(/\s+/g, "-"));
  if (exacto.length) return exacto;
  const terminos = normalizar(t("terminosBusqueda")).split(",");
  const limpio = consulta.replace(/\b(ETAPA|SECTOR|PHASE)\s*(\d+)\b/g, "S$2").replace(/MANZANA|MZ\.?|LOTE|LT\.?|N[°º]/g, " ")
    .replace(new RegExp(terminos.join("|"), "g"), " ")
    .replace(/[-_,.#/·]+/g, " ").replace(/\s+/g, " ").trim();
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

export function hace(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  const m = Math.round(s / 60);
  const formato = new Intl.RelativeTimeFormat(locale(), { style: "short" });
  if (s < 60) return formato.format(-s, "second");
  return m < 60 ? formato.format(-m, "minute") : formato.format(-Math.round(m / 60), "hour");
}

/** Para meter texto en HTML. Acepta números (el id de una visita llega como número desde el borde). */
export function escapar(t: string | number): string {
  return String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
