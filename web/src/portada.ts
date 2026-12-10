// Se ejecuta al construir (vite.config.ts): las cifras de la portada y el plano ilustrado, ya en el HTML.
// El navegador las actualiza con el estado en vivo apenas llega (main.ts).
import { ESTADO, COLOR } from "./colores.ts";
import { cotizar } from "./cotizador.ts";
import { escapar, num, soles } from "./formato.ts";
import es from "./textos/idiomas/es.ts";
import { catalogoActual, traducir, type Catalogo } from "./textos/catalogo.ts";
import { alinear, metros } from "./geo.ts";
import type { Financiamiento, MapaPublico, Plano, Punto } from "./tipos.ts";

export interface Cifras { disponibles: number; desde: number | null; cuota: number | null; total: number }

export function calcularCifras(mapa: MapaPublico | null, f: Financiamiento | null): Cifras {
  const c: Cifras = { disponibles: 0, desde: null, cuota: null, total: mapa ? Object.keys(mapa.lotes).length : 0 };
  if (!mapa) return c;
  const verPrecio = (mapa.campos.disponible ?? []).includes("precio_contado");
  for (const t of Object.values(mapa.lotes)) {
    if (t[0] !== "disponible") continue;
    c.disponibles++;
    if (verPrecio && typeof t[2] === "number" && t[2] > 0) {
      c.desde = c.desde === null ? t[2] : Math.min(c.desde, t[2]);
    }
  }
  if (c.desde !== null && f) {
    c.cuota = cotizar(c.desde, f, f.inicial_min_pct, Math.max(...f.plazos_meses)).cuota;
  }
  return c;
}

export function htmlCifras(c: Cifras, idioma: Catalogo = catalogoActual): string {
  return [
    `<li><b data-numero="${c.disponibles}">${num(c.disponibles, 0, idioma.locale)}</b><span data-texto="disponiblesCifra">${traducir(idioma, "disponiblesCifra")}</span></li>`,
    c.desde !== null ? `<li><b data-soles="${c.desde}">${soles(c.desde, 0, idioma.locale)}</b><span data-texto="precioDesde">${traducir(idioma, "precioDesde")}</span></li>` : "",
    c.cuota !== null ? `<li><b data-soles="${c.cuota}">${soles(c.cuota, 0, idioma.locale)}</b><span data-texto="cuotasDesde">${traducir(idioma, "cuotasDesde")}</span></li>` : "",
  ].join("");
}

/** El masterplan como ilustración SVG (fondo de la portada si no hay foto, y la lámina de "Conocer el proyecto") */
export function svgPlano(plano: Plano, mapa: MapaPublico | null, clase = "plano-ilustrado"): string {
  const aM = metros(plano.centro);
  const giro = alinear(plano.rumbo);
  const xy = (p: Punto) => { const [u, v] = giro(aM(p)); return [u, -v] as const; };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of plano.limite) { const [x, y] = xy(p); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const d = (anillo: Punto[]) => anillo.map((p, i) => { const [x, y] = xy(p); return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`; }).join("") + "Z";
  const linea = (eje: Punto[]) => eje.map((p, i) => { const [x, y] = xy(p); return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`; }).join("");
  const m = 14;
  const partes: string[] = [];
  partes.push(`<defs><pattern id="pp-rayas" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="${ESTADO.separado.color}"/><rect x="1.5" width="1" height="4" fill="${ESTADO.separado.trama}"/></pattern>` +
    `<pattern id="pp-puntos" width="3.6" height="3.6" patternUnits="userSpaceOnUse"><rect width="3.6" height="3.6" fill="${ESTADO.vendido.color}"/><circle cx="1.8" cy="1.8" r=".65" fill="${ESTADO.vendido.trama}"/></pattern></defs>`);
  partes.push(`<path d="${d(plano.limite)}" fill="${COLOR.limite}"/>`);
  partes.push(`<g fill="none" stroke="${COLOR.calle}" stroke-linecap="butt">${plano.calles.map((c) => `<path d="${linea(c.eje)}" stroke-width="${c.ancho_m}"/>`).join("")}</g>`);
  partes.push(`<g fill="${COLOR.vereda}">${plano.veredas.map((v) => `<path d="${d(v)}"/>`).join("")}</g>`);
  partes.push(`<g fill="${COLOR.pasto}">${plano.parques.map((p) => `<path d="${d(p.poly)}"/>`).join("")}</g>`);
  if (plano.plaza) {
    partes.push(`<path d="${d(plano.plaza.poly)}" fill="${COLOR.plaza}"/>`);
    if (plano.plaza.ovalo) partes.push(`<path d="${d(plano.plaza.ovalo)}" fill="${COLOR.pasto}" stroke="${COLOR.flores}" stroke-width="2"/>`);
  }
  partes.push(`<g fill="${COLOR.arbol}" opacity=".75">${plano.arboles.map(([lng, lat, alto]) => { const [x, y] = xy([lng, lat]); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(1.2 + alto * 0.22).toFixed(1)}"/>`; }).join("")}</g>`);
  const relleno = (id: string) => {
    const e = mapa?.lotes[id]?.[0];
    return !mapa ? ESTADO.disponible.color : e === "separado" ? "url(#pp-rayas)" : e === "vendido" ? "url(#pp-puntos)" : e === "disponible" ? ESTADO.disponible.color : COLOR.sinPublicar;
  };
  partes.push(`<g stroke="${COLOR.borde}" stroke-width=".7">${plano.lotes.map((l) => `<path fill="${relleno(l.id)}" d="${d(l.poly)}"/>`).join("")}</g>`);
  const caja = `${(x0 - m).toFixed(0)} ${(y0 - m).toFixed(0)} ${(x1 - x0 + 2 * m).toFixed(0)} ${(y1 - y0 + 2 * m).toFixed(0)}`;
  return `<svg class="${clase}" viewBox="${caja}" role="img" data-texto-aria-label="planoIlustrado" aria-label="${escapar(traducir(es, "planoIlustrado", { proyecto: plano.nombre }))}" preserveAspectRatio="xMidYMid meet">${partes.join("")}</svg>`;
}
