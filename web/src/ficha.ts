// La ficha del lote (oscura, como el video 3): estado, medidas, dibujo del lote con sus medidas, precio,
// cotizador con deslizadores y la cuota en grande; Agendar visita y Compartir.
// Lo que la matriz `campos` oculta no se muestra (Vivo.lote ya lo deja en undefined).
import { ESTADO } from "./colores";
import { cotizar, inicialPorDefecto, pasosInicial } from "./cotizador";
import { escapar, nombreEtapa, nombreLote, num, porcentaje, soles } from "./formato";
import { alinear, metros } from "./geo";
import { contar, estadoLote, idioma, rutaInicio, t } from "./textos/catalogo";
import type { LotePlano, LoteVivo, Plano, Punto } from "./tipos";
import type { Vivo } from "./vivo";

const ICONO = {
  visita: '<path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/>',
  compartir: '<path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
  esquina: '<path d="M4 20V4h16"/><path d="M8 20v-8h8"/>',
  parque: '<path d="M12 22v-6"/><path d="M12 3 6 12h4l-3 4h10l-3-4h4Z"/>',
};
const icono = (n: keyof typeof ICONO) => `<svg class="icono" viewBox="0 0 24 24" aria-hidden="true">${ICONO[n]}</svg>`;

/** Muestra de color con la trama del estado (la misma que el mapa) */
export function muestra(estado: keyof typeof ESTADO): string {
  return `<span class="muestra muestra-${estado}" aria-hidden="true"></span>`;
}

/** Dibujo del lote con sus medidas: el frente (el lado que da a su calle) abajo */
export function dibujoLote(l: LotePlano, plano: Plano, estado: keyof typeof ESTADO | null, conMedidas = true): string {
  const aM = metros(plano.centro);
  const giro = alinear(plano.rumbo);
  const pts = l.poly.map((p) => giro(aM(p)));
  const n = pts.length;
  const lados = pts.map((a, i) => {
    const b = pts[(i + 1) % n]!;
    return { a, b, largo: l.lados_m?.[i] ?? Math.hypot(b[0] - a[0], b[1] - a[1]) };
  });
  // el frente: el lado más cercano al eje de su calle; si no hay calle, el que mide frente_m
  const calle = plano.calles.find((c) => c.nombre === l.calle);
  const ejes = calle ? calle.eje.map((p) => giro(aM(p as Punto))) : [];
  const distEje = (m: [number, number]) => {
    let d = Infinity;
    for (let i = 0; i + 1 < ejes.length; i++) {
      const [ax, ay] = ejes[i]!, [bx, by] = ejes[i + 1]!;
      const t = Math.max(0, Math.min(1, ((m[0] - ax) * (bx - ax) + (m[1] - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1)));
      d = Math.min(d, Math.hypot(m[0] - ax - t * (bx - ax), m[1] - ay - t * (by - ay)));
    }
    return d;
  };
  let frente = 0, mejor = Infinity;
  lados.forEach((s, i) => {
    const mid: [number, number] = [(s.a[0] + s.b[0]) / 2, (s.a[1] + s.b[1]) / 2];
    const puntaje = ejes.length ? distEje(mid) : Math.abs(s.largo - (l.frente_m ?? s.largo)) * 100 - s.largo;
    if (puntaje < mejor) { mejor = puntaje; frente = i; }
  });
  // girar para que el frente quede horizontal y abajo
  const f = lados[frente]!;
  const ang = Math.atan2(f.b[1] - f.a[1], f.b[0] - f.a[0]);
  const cx = pts.reduce((s, p) => s + p[0], 0) / n, cy = pts.reduce((s, p) => s + p[1], 0) / n;
  const rot = (p: [number, number]): [number, number] => {
    const x = p[0] - cx, y = p[1] - cy;
    return [x * Math.cos(-ang) - y * Math.sin(-ang), x * Math.sin(-ang) + y * Math.cos(-ang)];
  };
  let q = pts.map(rot);
  // en pantalla y crece hacia abajo; el frente debe quedar debajo del centro
  const fy = (rot(f.a)[1] + rot(f.b)[1]) / 2;
  const voltear = fy > 0;
  q = q.map(([x, y]) => [voltear ? -x : x, voltear ? y : -y]);
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
  const ANCHO = 300, ALTO = 210, M = 46;
  const k = Math.min((ANCHO - 2 * M) / w, (ALTO - 2 * M - 14) / h);
  const ox = ANCHO / 2 - ((Math.max(...xs) + Math.min(...xs)) / 2) * k;
  const oy = (ALTO - 14) / 2 - ((Math.max(...ys) + Math.min(...ys)) / 2) * k;
  const P = q.map(([x, y]) => [x * k + ox, y * k + oy] as [number, number]);
  const d = P.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("") + "Z";
  const cxs = P.reduce((s, p) => s + p[0], 0) / n, cys = P.reduce((s, p) => s + p[1], 0) / n;
  const etiquetas = lados.map((s, i) => {
    const a = P[i]!, b = P[(i + 1) % n]!;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    let nx = mx - cxs, ny = my - cys;
    const nl = Math.hypot(nx, ny) || 1;
    nx /= nl; ny /= nl;
    const largo = `${num(s.largo)} m`;
    const texto = i === frente ? t("frente", { medida: largo }) : largo;
    const x = mx + nx * 16, y = my + ny * 16 + 4;
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle"${i === frente ? ' class="frente"' : ""}>${escapar(texto)}</text>`;
  }).join("");
  const relleno = estado === "separado" ? "url(#fl-rayas)" : estado === "vendido" ? "url(#fl-puntos)" : estado ? ESTADO.disponible.color : "#5c6b63";
  const fp = P[frente]!, fq = P[(frente + 1) % n]!;
  const calleTexto = l.calle ? `<text x="${ANCHO / 2}" y="${Math.min(ALTO - 4, Math.max(fp[1], fq[1]) + 40)}" text-anchor="middle" class="calle">${escapar(l.calle)}</text>` : "";
  return `<svg class="dibujo" viewBox="0 0 ${ANCHO} ${ALTO}" role="img" aria-label="${escapar(t("dibujo", { lados: lados.map((s) => `${num(s.largo)} m`).join(" · ") }))}">
    <defs>
      <pattern id="fl-rayas" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="7" height="7" fill="${ESTADO.separado.color}"/><rect x="2.5" width="2" height="7" fill="${ESTADO.separado.trama}"/></pattern>
      <pattern id="fl-puntos" width="7" height="7" patternUnits="userSpaceOnUse"><rect width="7" height="7" fill="${ESTADO.vendido.color}"/><circle cx="3.5" cy="3.5" r="1.3" fill="${ESTADO.vendido.trama}"/></pattern>
    </defs>
    <path d="${d}" fill="${relleno}" fill-opacity="${estado === "disponible" ? 0.92 : 1}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>
    <text x="${cxs.toFixed(1)}" y="${(cys - 2).toFixed(1)}" text-anchor="middle" class="codigo">${escapar(l.mz)}-${escapar(l.lote)}</text>
    ${conMedidas ? `<text x="${cxs.toFixed(1)}" y="${(cys + 15).toFixed(1)}" text-anchor="middle" class="area">${num(l.area_m2)} m²</text>${etiquetas}` : ""}${calleTexto}
  </svg>`;
}

export interface OpcionesFicha {
  plano: Plano;
  vivo: Vivo;
  /** Al pedir otro lote (sugerencias parecidas) */
  abrir: (id: string) => void;
  cerrar: () => void;
  agendar: (l: LotePlano) => void;
}

export class Ficha {
  private lote: LotePlano | null = null;
  private pct = 20;
  private meses = 36;

  constructor(private el: HTMLElement, private o: OpcionesFicha) {
    const ini = inicialPorDefecto(o.plano.financiamiento);
    this.pct = ini.pct;
    this.meses = ini.meses;
    el.addEventListener("click", (e) => this.clic(e));
    el.addEventListener("input", (e) => this.deslizar(e));
  }

  get abierta(): string | null { return this.lote?.id ?? null; }

  mostrar(l: LotePlano): void {
    this.lote = l;
    this.el.hidden = false;
    this.pintar();
    this.el.scrollTop = 0;
  }

  ocultar(): void {
    this.lote = null;
    this.el.hidden = true;
  }

  /** Vuelve a pintar si llegó un cambio en vivo para este lote */
  refrescar(): void {
    if (this.lote) this.pintar(true);
  }

  private pintar(conservarScroll = false): void {
    const l = this.lote!;
    const v = this.o.vivo.lote(l.id);
    const plano = this.o.plano;
    const etapa = nombreEtapa(l.sector, plano.etapas.find((e) => e.id === l.sector)?.nombre);
    const estado = v?.estado ?? null;
    // sin datos en vivo todavía: la geometría del plano; con datos, solo si la matriz deja ver el área
    const area = v ? v.area : this.o.vivo.mapa ? undefined : l.area_m2;
    const medidas = l.frente_m && l.fondo_m ? `${num(l.frente_m)} × ${num(l.fondo_m)} m` : null;
    const precio = v?.precio;
    const fotos = import.meta.env.MODE === "pages" ? this.o.vivo.medios?.lotes[l.id] : undefined;
    const cifras = [
      area !== undefined ? `<div><span>${t("area")}</span><b>${num(area)} m²</b></div>` : "",
      medidas && area !== undefined ? `<div><span>${t("frenteFondo")}</span><b>${medidas}</b></div>` : "",
      typeof precio === "number" && precio > 0 && area ? `<div><span>${t("precioM2")}</span><b>${soles(precio / area)}</b></div>` : "",
    ].join("");
    const rasgos = [
      l.esquina ? `<li>${icono("esquina")}${t("esquina")}</li>` : "",
      l.frente_parque ? `<li>${icono("parque")}${t("parque")}</li>` : "",
    ].join("");
    const chip = estado ? `<span class="chip-estado chip-${estado}">${muestra(estado)}${estadoLote(estado)}</span>` : `<span class="chip-estado">${t("sinPublicar")}</span>`;
    const scroll = this.el.scrollTop;
    this.el.innerHTML = `
      <button type="button" class="cerrar js-cerrar" aria-label="${t("cerrarFicha")}">×</button>
      <header class="ficha-cabeza">
        <h3>${escapar(nombreLote(l))}</h3>
        ${chip}
      </header>
      <p class="ficha-sub">${escapar(etapa)}${l.calle ? ` · ${escapar(l.calle)}` : ""}</p>
      ${cifras ? `<div class="ficha-cifras">${cifras}</div>` : ""}
      ${rasgos ? `<ul class="rasgos-lote">${rasgos}</ul>` : ""}
      ${fotos?.length ? `<div class="ficha-fotos">${fotos.map(f =>
        `<img src="${escapar(f.url)}" alt="${escapar(f.titulo ?? "")}" loading="lazy" decoding="async" />`).join("")}</div>` : ""}
      <div class="ficha-dibujo"><p class="ficha-titulo">${area !== undefined ? t("dimensiones") : t("ubicacion")}</p>${dibujoLote(l, plano, estado, area !== undefined)}</div>
      ${estado === "disponible" ? this.htmlPrecio(precio, v!) : this.htmlNoDisponible(estado)}
      <div class="ficha-botones">
        ${estado === "disponible" ? `<button type="button" class="boton boton-acento boton-grande js-agendar">${icono("visita")}${t("visita")}</button>` : ""}
        <button type="button" class="boton boton-claro js-compartir">${icono("compartir")}${t("compartir")}</button>
      </div>
      <p class="ficha-nota">${t("notaFicha")}${this.o.vivo.mapa ? ` · ${t("revision", { n: num(this.o.vivo.mapa.revision, 0) })}` : ""}</p>`;
    this.calcular();
    if (conservarScroll) this.el.scrollTop = scroll;
  }

  private htmlPrecio(precio: number | null | undefined, v: LoteVivo): string {
    if (precio === undefined) return "";
    if (precio === null || precio <= 0) {
      return `<div class="ficha-precio"><span>${t("precio")}</span><b>${t("consultar")}</b></div>`;
    }
    const f = this.o.plano.financiamiento;
    const pasos = pasosInicial(f);
    const iPct = Math.max(0, pasos.findIndex((p) => p >= this.pct));
    const iMes = Math.max(0, f.plazos_meses.indexOf(this.meses));
    const planes = v.planes?.filter((p) => p[2] !== null) ?? [];
    return `
      <div class="ficha-precio"><span>${t("precioTotal")}</span><b>${soles(precio)}</b></div>
      <section class="cotizador" aria-label="${t("cotizador")}">
        <p class="ficha-titulo">${t("cotizadorVivo")}</p>
        <label class="deslizador"><span>${t("inicial")} <b class="js-v-pct"></b></span>
          <input type="range" class="js-pct" min="0" max="${pasos.length - 1}" step="1" value="${iPct}" data-pasos="${pasos.join(",")}" /></label>
        <label class="deslizador"><span>${t("plazo")} <b class="js-v-meses"></b></span>
          <input type="range" class="js-meses" min="0" max="${f.plazos_meses.length - 1}" step="1" value="${iMes}" /></label>
        <div class="cuota"><span>${t("cuota")}</span><b class="js-cuota"></b><small class="js-cuotas"></small></div>
        <ul class="desglose">
          <li><span>${t("separacion")}</span><b class="js-sep"></b></li>
          <li><span>${t("restoInicial")}</span><b class="js-resto"></b></li>
          <li><span>${t("saldo")}</span><b class="js-saldo"></b></li>
          <li class="total"><span>${t("total")}</span><b class="js-total"></b></li>
        </ul>
        <p class="ficha-nota js-tea"></p>
      </section>
      ${planes.length ? `<details class="planes"><summary>${t("planes")}</summary><ul>${planes.map(([m, ini, c]) => `<li><span>${contar(m, "mesesUno", "mesesOtros")}</span><span>${ini !== null ? t("inicialImporte", { precio: soles(ini) }) : ""}</span><b>${t("porMes", { precio: soles(c!) })}</b></li>`).join("")}</ul></details>` : ""}`;
  }

  private htmlNoDisponible(estado: keyof typeof ESTADO | null): string {
    const texto = estado === "separado" ? t("loteSeparado") : estado === "vendido" ? t("loteVendido") : t("loteNoPublicado");
    const parecidos = this.parecidos();
    return `<div class="no-disponible"><p>${texto}</p>${parecidos.length ? `<p class="ficha-titulo">${t("parecidos")}</p><ul class="parecidos">${parecidos.map(({ l, precio }) => `<li><button type="button" class="js-lote" data-lote="${escapar(l.id)}"><span>${escapar(nombreLote(l))}<small>${num(l.area_m2)} m²</small></span><b>${typeof precio === "number" && precio > 0 ? soles(precio) : t("ver")}</b></button></li>`).join("")}</ul>` : ""}</div>`;
  }

  private parecidos(): { l: LotePlano; precio: number | null | undefined }[] {
    const l = this.lote!;
    const aM = metros(this.o.plano.centro);
    const [x, y] = aM(l.c);
    return this.o.plano.lotes
      .map((o) => ({ o, v: this.o.vivo.lote(o.id) }))
      .filter(({ o, v }) => o.id !== l.id && v?.estado === "disponible")
      .map(({ o, v }) => { const [a, b] = aM(o.c); return { l: o, precio: v!.precio, d: Math.hypot(a - x, b - y) + Math.abs(o.area_m2 - l.area_m2) * 3 }; })
      .sort((a, b) => a.d - b.d)
      .slice(0, 3);
  }

  /** Actualiza solo las cifras del cotizador (el deslizador no pierde el foco) */
  private calcular(): void {
    const l = this.lote;
    const precio = l ? this.o.vivo.lote(l.id)?.precio : undefined;
    const pct = this.el.querySelector<HTMLInputElement>(".js-pct");
    if (!l || typeof precio !== "number" || precio <= 0 || !pct) return;
    const f = this.o.plano.financiamiento;
    const pasos = pct.dataset.pasos!.split(",").map(Number);
    this.pct = pasos[Number(pct.value)] ?? this.pct;
    const mes = this.el.querySelector<HTMLInputElement>(".js-meses")!;
    this.meses = f.plazos_meses[Number(mes.value)] ?? this.meses;
    const c = cotizar(precio, f, this.pct, this.meses);
    const poner = (sel: string, t: string) => { const e = this.el.querySelector(sel); if (e) e.textContent = t; };
    poner(".js-v-pct", `${porcentaje(c.pct)} · ${soles(c.inicial)}`);
    poner(".js-v-meses", contar(c.meses, "mesesUno", "mesesOtros"));
    poner(".js-cuota", soles(c.cuota, 2));
    poner(".js-cuotas", t("detalleCuotas", { n: num(c.meses, 0), precio: soles(c.cuota, 2) }));
    poner(".js-sep", soles(c.separacion));
    poner(".js-resto", soles(c.restoInicial));
    poner(".js-saldo", soles(c.saldo));
    poner(".js-total", soles(c.total, 2));
    poner(".js-tea", f.tea > 0 ? t("intereses", { tasa: porcentaje(f.tea), precio: soles(c.intereses, 2) }) : t("sinIntereses"));
    for (const r of this.el.querySelectorAll<HTMLInputElement>(".deslizador input")) {
      r.style.setProperty("--avance", `${(Number(r.value) / Math.max(1, Number(r.max))) * 100}%`);
    }
  }

  private deslizar(e: Event): void {
    if ((e.target as HTMLElement).closest(".cotizador")) this.calcular();
  }

  private async clic(e: MouseEvent): Promise<void> {
    const t = e.target as HTMLElement;
    if (t.closest(".js-cerrar")) return this.o.cerrar();
    const otro = t.closest<HTMLElement>(".js-lote");
    if (otro?.dataset.lote) return this.o.abrir(otro.dataset.lote);
    if (t.closest(".js-agendar") && this.lote) return this.o.agendar(this.lote);
    const c = t.closest<HTMLButtonElement>(".js-compartir");
    if (c && this.lote) await compartir(c, this.lote, this.o.plano.nombre);
  }
}

/** Enlace directo con los metadatos sociales del idioma elegido. */
export function enlaceLote(id: string): string {
  return `${location.origin}${rutaInicio(idioma)}lote/${encodeURIComponent(id)}/${idioma === "es" ? "?lang=es" : ""}`;
}

async function compartir(boton: HTMLButtonElement, l: LotePlano, proyecto: string): Promise<void> {
  const url = enlaceLote(l.id);
  const titulo = t("tituloLote", { lote: nombreLote(l), proyecto });
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    await navigator.share({ title: titulo, text: t("textoCompartir", { titulo }), url }).catch(() => undefined);
    return;
  }
  const copiado = await navigator.clipboard?.writeText(url).then(() => true, () => false);
  const antes = boton.innerHTML;
  if (copiado) {
    boton.textContent = t("copiado");
    boton.classList.add("hecho");
    setTimeout(() => { boton.innerHTML = antes; boton.classList.remove("hecho"); }, 2200);
  } else {
    window.prompt(t("copiar"), url);
  }
}
