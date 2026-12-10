// El plano en SVG que aparece apenas llega plano.json, mientras MapLibre (≈ 250 KB) termina de llegar:
// ya se puede tocar un lote y abrir su ficha. Usa la misma cámara que el mapa (geo.proyector), así el
// relevo no salta. Vectorial: nítido en cualquier densidad de pantalla.
import { COLOR, ESTADO } from "./colores";
import { t } from "./textos/catalogo";
import { escapar } from "./formato";
import { mpp, proyector, type Vista } from "./geo";
import type { Plano, Punto } from "./tipos";
import type { Vivo } from "./vivo";

export class Previa {
  private svg: SVGSVGElement | null = null;
  private porId = new Map<string, SVGPathElement>();
  private elegido: string | null = null;

  constructor(private el: HTMLElement, private plano: Plano, private vivo: Vivo, private alTocar: (id: string) => void) {
    el.addEventListener("click", (e) => {
      const id = (e.target as Element).closest("[data-lote]")?.getAttribute("data-lote");
      if (id) this.alTocar(id);
    });
  }

  dibujar(v: Vista): void {
    const ancho = this.el.clientWidth, alto = this.el.clientHeight;
    const p = proyector(v, ancho, alto);
    const d = (anillo: Punto[], cerrar = true) => anillo.map((q, i) => { const [x, y] = p(q); return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`; }).join("") + (cerrar ? "Z" : "");
    const m = mpp(v.zoom, this.plano.centro[1]);
    const pl = this.plano;
    const partes = [
      `<defs><pattern id="pv-rayas" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="${ESTADO.separado.color}"/><rect x="1.8" width="1.4" height="5" fill="${ESTADO.separado.trama}"/></pattern>` +
      `<pattern id="pv-puntos" width="4.5" height="4.5" patternUnits="userSpaceOnUse"><rect width="4.5" height="4.5" fill="${ESTADO.vendido.color}"/><circle cx="2.25" cy="2.25" r=".85" fill="${ESTADO.vendido.trama}"/></pattern></defs>`,
      `<path d="${d(pl.limite)}" fill="${COLOR.limite}"/>`,
      `<g fill="none" stroke="${COLOR.calle}">${pl.calles.map((c) => `<path d="${d(c.eje, false)}" stroke-width="${(c.ancho_m / m).toFixed(2)}"/>`).join("")}</g>`,
      `<g fill="${COLOR.vereda}">${pl.veredas.map((q) => `<path d="${d(q)}"/>`).join("")}</g>`,
      `<g fill="${COLOR.pasto}">${pl.parques.map((q) => `<path d="${d(q.poly)}"/>`).join("")}</g>`,
      pl.plaza ? `<path d="${d(pl.plaza.poly)}" fill="${COLOR.plaza}"/>${pl.plaza.ovalo ? `<path d="${d(pl.plaza.ovalo)}" fill="${COLOR.pasto}"/>` : ""}` : "",
      `<g fill="${COLOR.arbol}" opacity=".8">${pl.arboles.map(([lng, lat, h]) => { const [x, y] = p([lng, lat]); return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.max(0.8, (h * 0.32) / m).toFixed(1)}"/>`; }).join("")}</g>`,
      `<g class="previa-lotes" stroke="${COLOR.borde}" stroke-width=".8">${pl.lotes.map((l) => `<path data-lote="${l.id}" d="${d(l.poly)}"/>`).join("")}</g>`,
      `<g class="previa-mz">${pl.manzanas.map((z) => { const [x, y] = p(z.etiqueta); return `<text x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}">${escapar(t("manzana", { mz: z.id }))}</text>`; }).join("")}</g>`,
    ];
    this.el.innerHTML = `<svg width="${ancho}" height="${alto}" viewBox="0 0 ${ancho} ${alto}">${partes.join("")}</svg>`;
    this.svg = this.el.querySelector("svg");
    this.porId.clear();
    for (const e of this.el.querySelectorAll<SVGPathElement>("[data-lote]")) this.porId.set(e.dataset.lote!, e);
    this.colorear();
    if (this.elegido) this.marcar(this.elegido);
  }

  colorear(): void {
    for (const [id, e] of this.porId) {
      const est = this.vivo.lote(id)?.estado;
      e.setAttribute("fill", est === "separado" ? "url(#pv-rayas)" : est === "vendido" ? "url(#pv-puntos)" : est === "disponible" ? ESTADO.disponible.color : this.vivo.mapa ? COLOR.sinPublicar : ESTADO.disponible.color);
    }
  }

  marcar(id: string | null): void {
    if (this.elegido) this.porId.get(this.elegido)?.classList.remove("elegido");
    this.elegido = id;
    const e = id ? this.porId.get(id) : undefined;
    if (e) { e.classList.add("elegido"); e.parentNode?.appendChild(e); }
  }

  apagar(apagados: Set<string>): void {
    for (const [id, e] of this.porId) e.classList.toggle("apagado", apagados.has(id));
  }

  quitar(): void {
    this.el.hidden = true;
    this.el.innerHTML = "";
    this.svg = null;
  }

  get visible(): boolean { return !!this.svg && !this.el.hidden; }
}
