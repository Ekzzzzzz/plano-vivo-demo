// La vista "Mapa" (2D) con MapLibre: fondo de la pieza marca, calles, veredas, parques, plaza y los lotes con
// los colores aprobados (verde; amarillo con rayas; gris con puntos). Selección con feature-state.
// La Maqueta 3D (maqueta3d.ts) se descarga solo al pedirla y se monta sobre este mismo mapa.
import * as maplibregl from "maplibre-gl";
import type { ExpressionSpecification, GeoJSONSource, Map as MapaGL } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import urlWorker from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { suelo } from "virtual:recursos";
import { escapar, nombreLote, soles } from "./formato";
import { descripcionLugar, estadoLote, t } from "./textos/catalogo";
import { COLOR, ESTADO } from "./colores";
import { COLOR_FONDO, fuenteSuelo } from "./suelo";
import { caja, mpp, vistaGeneral, type Vista } from "./geo";
import type { Lugar, Plano, Punto } from "./tipos";
import type { Vivo } from "./vivo";
import type { Maqueta3D } from "./maqueta3d";

maplibregl.setWorkerUrl(urlWorker);

const ZOOM_LOTE = 18.6;
/** Tope de densidad: nítido en celulares de DPR 3 sin pasarse de memoria en el 3D */
export const DENSIDAD_MAX = 3;

const est = (n: string): ExpressionSpecification => ["boolean", ["feature-state", n], false];
/** Ancho en metros reales a cualquier zoom (interpolación exponencial base 2 = exacta) */
export function metrosAPx(m: number | ExpressionSpecification, lat: number): ExpressionSpecification {
  const z0 = 10, z1 = 24;
  const a = 1 / mpp(z0, lat), b = 1 / mpp(z1, lat);
  return typeof m === "number"
    ? ["interpolate", ["exponential", 2], ["zoom"], z0, m * a, z1, m * b]
    : ["interpolate", ["exponential", 2], ["zoom"], z0, ["*", m, a], z1, ["*", m, b]];
}

/** Imagen de trama (rayas o puntos) dibujada a la densidad real de la pantalla */
function trama(tipo: "rayas" | "puntos", densidad: number): { width: number; height: number; data: Uint8Array } {
  const lado = Math.round((tipo === "rayas" ? 7 : 6) * densidad);
  const c = document.createElement("canvas");
  c.width = c.height = lado;
  const g = c.getContext("2d")!;
  const e = tipo === "rayas" ? ESTADO.separado : ESTADO.vendido;
  g.fillStyle = e.color;
  g.fillRect(0, 0, lado, lado);
  g.fillStyle = e.trama;
  g.strokeStyle = e.trama;
  if (tipo === "rayas") {
    g.lineWidth = 1.5 * densidad;
    g.beginPath();
    for (const k of [-1, 0, 1]) { g.moveTo(k * lado, lado); g.lineTo(k * lado + lado, 0); }
    g.stroke();
  } else {
    g.beginPath();
    g.arc(lado / 2, lado / 2, 1 * densidad, 0, Math.PI * 2);
    g.fill();
  }
  return { width: lado, height: lado, data: new Uint8Array(g.getImageData(0, 0, lado, lado).data.buffer) };
}

export interface OpcionesMapa {
  plano: Plano;
  vivo: Vivo;
  alTocar: (id: string) => void;
  /** Lo que tapan los paneles (para centrar el proyecto en lo que queda libre) */
  libre: () => Vista["padding"];
  /** Lugares: al señalarlos se muestra su foto */
  fotoLugar: (id: string) => { url: string; titulo?: string } | null;
}

export class Mapa {
  readonly mapa: MapaGL;
  readonly listo: Promise<void>;
  private cargado = false;
  private elegido: string | null = null;
  private hover: string | null = null;
  private apagados = new Set<string>();
  private maqueta: Maqueta3D | null = null;
  private cargando3d: Promise<Maqueta3D> | null = null;
  private es3d = false;
  private marcadores: maplibregl.Marker[] = [];
  private popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 14, className: "globo-lote" });

  constructor(contenedor: HTMLElement, private o: OpcionesMapa) {
    const p = o.plano;
    const lat = p.centro[1];
    const vista = this.vistaInicial(contenedor);
    const fuentes: maplibregl.StyleSpecification["sources"] = {
      plano: { type: "geojson", data: this.geoPlano() },
      lotes: { type: "geojson", promoteId: "id", data: this.geoLotes() },
      etiquetas: { type: "geojson", data: this.geoEtiquetas() },
    };
    const pintado = fuenteSuelo();
    if (pintado) {
      fuentes.suelo = pintado;
    } else if (suelo?.tipo === "teselas") {
      fuentes.suelo = { type: "raster", tiles: suelo.tiles, tileSize: suelo.tileSize, minzoom: suelo.minzoom, maxzoom: suelo.maxzoom,
                        ...(suelo.bounds ? { bounds: suelo.bounds as [number, number, number, number] } : {}), attribution: suelo.atribucion.startsWith("Fondo propio sobre relieve Copernicus WorldDEM-30") ? t("creditosSuelo") : suelo.atribucion };
    } else if (suelo?.tipo === "imagen") {
      fuentes.suelo = { type: "image", url: suelo.url, coordinates: suelo.coordenadas };
    }
    const capa = (n: string): ExpressionSpecification => ["==", ["get", "capa"], n];
    const opacidadLote: ExpressionSpecification = ["case", est("elegido"), 1, est("apagado"), 0.28, est("hover"), 0.82, 1];
    this.mapa = new maplibregl.Map({
      container: contenedor,
      center: vista.centro,
      zoom: vista.zoom,
      bearing: vista.rumbo,
      pitch: 0,
      maxPitch: 80,
      minZoom: 11,
      maxZoom: 21,
      pixelRatio: Math.min(window.devicePixelRatio || 1, DENSIDAD_MAX),
      canvasContextAttributes: { antialias: true },
      attributionControl: { compact: true, customAttribution: t("avisoCorto") },
      localIdeographFontFamily: "sans-serif",
      locale: {
        "AttributionControl.ToggleAttribution": t("creditosMapa"),
        "AttributionControl.MapFeedback": t("comentarioMapa"),
        "Map.Title": t("mapa"),
        "Marker.Title": t("marcador"),
        "Popup.Close": t("cerrar"),
      },
      fadeDuration: 150,
      style: {
        version: 8,
        glyphs: `${location.origin}/fuentes/{fontstack}/{range}.pbf`,
        sources: fuentes,
        layers: [
          { id: "fondo", type: "background", paint: { "background-color": COLOR_FONDO ?? COLOR.arena } },
          ...(fuentes.suelo ? [{ id: "suelo", type: "raster" as const, source: "suelo", paint: { "raster-fade-duration": 120, "raster-resampling": "linear" as const } }] : []),
          { id: "limite", type: "fill", source: "plano", filter: capa("limite"),
            paint: { "fill-color": COLOR.limite, "fill-opacity": fuentes.suelo ? 0.22 : 1 } },
          { id: "limite-borde", type: "line", source: "plano", filter: capa("limite"),
            paint: { "line-color": "#c9bfa9", "line-width": 1.2, "line-dasharray": [4, 3] } },
          { id: "calles", type: "line", source: "plano", filter: capa("calle"),
            layout: { "line-cap": "butt", "line-join": "miter" },
            paint: { "line-color": COLOR.calle, "line-width": metrosAPx(["get", "ancho"], lat) } },
          { id: "veredas", type: "fill", source: "plano", filter: capa("vereda"), paint: { "fill-color": COLOR.vereda } },
          { id: "parques", type: "fill", source: "plano", filter: capa("parque"), paint: { "fill-color": COLOR.pasto } },
          { id: "plaza", type: "fill", source: "plano", filter: capa("plaza"), paint: { "fill-color": COLOR.plaza } },
          { id: "ovalo", type: "fill", source: "plano", filter: capa("ovalo"), paint: { "fill-color": COLOR.pasto } },
          { id: "ovalo-borde", type: "line", source: "plano", filter: capa("ovalo"),
            paint: { "line-color": COLOR.flores, "line-width": metrosAPx(2.2, lat) } },
          { id: "arboles", type: "circle", source: "plano", filter: capa("arbol"),
            paint: { "circle-color": ["match", ["get", "tipo"], "palmera", "#6f9f4f", "huarango", "#5d8a45", COLOR.arbol],
                     "circle-radius": metrosAPx(["get", "copa"], lat),
                     "circle-stroke-color": "rgba(40,70,30,.35)", "circle-stroke-width": 0.6, "circle-opacity": 0.92 } },
          { id: "manzanas", type: "fill", source: "plano", filter: capa("manzana"), paint: { "fill-color": COLOR.manzana } },
          // --- lotes ---
          { id: "lotes", type: "fill", source: "lotes",
            paint: { "fill-color": ["match", ["get", "estado"], "disponible", ESTADO.disponible.color, "separado", ESTADO.separado.color,
                                    "vendido", ESTADO.vendido.color, COLOR.sinPublicar],
                     "fill-opacity": opacidadLote } },
          { id: "lotes-trama", type: "fill", source: "lotes", filter: ["in", ["get", "estado"], ["literal", ["separado", "vendido"]]],
            paint: { "fill-pattern": ["match", ["get", "estado"], "separado", "rayas", "puntos"], "fill-opacity": opacidadLote } },
          { id: "lotes-borde", type: "line", source: "lotes",
            paint: { "line-color": COLOR.borde, "line-width": ["interpolate", ["linear"], ["zoom"], 15, 0.4, 17, 0.9, 19, 1.8] } },
          { id: "lotes-halo", type: "line", source: "lotes",
            paint: { "line-color": COLOR.elegidoHalo, "line-width": ["case", est("elegido"), 7, 0], "line-blur": 0.5 } },
          { id: "lotes-elegido", type: "line", source: "lotes",
            paint: { "line-color": COLOR.elegidoBorde, "line-width": ["case", est("elegido"), 3, est("hover"), 1.6, 0] } },
          // --- nombres ---
          { id: "nombres-calles", type: "symbol", source: "plano", filter: capa("calle"), minzoom: 16.4,
            layout: { "symbol-placement": "line", "text-field": ["get", "nombre"], "text-font": ["Noto Sans Medium"],
                      "text-size": ["interpolate", ["linear"], ["zoom"], 16.4, 10, 19, 14], "text-letter-spacing": 0.08,
                      "text-transform": "uppercase", "symbol-spacing": 360, "text-max-angle": 25 },
            paint: { "text-color": "#ffffff", "text-halo-color": "rgba(70,66,58,.75)", "text-halo-width": 1.1 } },
          { id: "numeros", type: "symbol", source: "etiquetas", filter: ["==", ["get", "tipo"], "lote"], minzoom: 17.7,
            layout: { "text-field": ["get", "t"], "text-font": ["Noto Sans Medium"], "text-size": ["interpolate", ["linear"], ["zoom"], 17.7, 10, 20, 16],
                      "text-allow-overlap": false, "text-padding": 0 },
            paint: { "text-color": ["match", ["get", "estado"], "disponible", "#0c3a1f", "separado", "#3d2f06", "#2f3835"],
                     "text-halo-color": "rgba(255,255,255,.55)", "text-halo-width": 1 } },
          { id: "nombres-mz", type: "symbol", source: "etiquetas", filter: ["==", ["get", "tipo"], "mz"], maxzoom: 18.6,
            layout: { "text-field": ["get", "t"], "text-font": ["Noto Sans Medium"], "text-allow-overlap": true,
                      "text-size": ["interpolate", ["linear"], ["zoom"], 14.5, 9, 16, 15, 17.5, 26] },
            paint: { "text-color": COLOR.tinta, "text-halo-color": "rgba(255,255,255,.95)", "text-halo-width": 2.2,
                     "text-opacity": ["interpolate", ["linear"], ["zoom"], 17.6, 1, 18.5, 0] } },
        ],
      },
    });
    // la misma cámara que el plano SVG previo (centrada en lo que dejan libre los paneles)
    this.mapa.jumpTo({ center: vista.centro, zoom: vista.zoom, bearing: vista.rumbo, padding: vista.padding });
    this.mapa.addControl(new maplibregl.ScaleControl({ unit: "metric", maxWidth: 90 }), "bottom-left");

    // Gancho para las capturas y los renders de demo/marca/renders.mjs: con ?render en la dirección, la cámara queda
    // a mano en window.__mapa (en desarrollo ya la expone app.ts)
    if (/[?&]render\b/.test(location.search)) Object.assign(window, { __mapa: this });

    this.listo = new Promise((ok) => this.mapa.once("style.load", () => ok()));
    void this.listo.then(() => {
      this.cargado = true;
      const d = this.mapa.getPixelRatio();
      this.mapa.addImage("rayas", trama("rayas", d), { pixelRatio: d });
      this.mapa.addImage("puntos", trama("puntos", d), { pixelRatio: d });
      if (this.elegido) this.mapa.setFeatureState({ source: "lotes", id: this.elegido }, { elegido: true });
      this.aplicarApagados();
      this.lugares();
    });

    this.mapa.on("mousemove", "lotes", (e) => {
      const id = e.features?.[0]?.id as string | undefined;
      if (!id) return;
      this.mapa.getCanvas().style.cursor = "pointer";
      if (this.hover !== id) {
        if (this.hover) this.mapa.setFeatureState({ source: "lotes", id: this.hover }, { hover: false });
        this.hover = id;
        this.mapa.setFeatureState({ source: "lotes", id }, { hover: true });
      }
      if (matchMedia("(hover: hover)").matches) this.popup.setLngLat(e.lngLat).setHTML(this.globo(id)).addTo(this.mapa);
    });
    this.mapa.on("mouseleave", "lotes", () => {
      this.mapa.getCanvas().style.cursor = "";
      if (this.hover) this.mapa.setFeatureState({ source: "lotes", id: this.hover }, { hover: false });
      this.hover = null;
      this.popup.remove();
    });
    this.mapa.on("click", (e) => {
      // en 3D se toca la extrusión; en 2D, el relleno
      const capas = this.es3d ? ["m3-lotes", "m3-lotes-trama"] : ["lotes"];
      const f = this.mapa.queryRenderedFeatures(e.point, { layers: capas.filter((c) => this.mapa.getLayer(c)) })[0];
      const id = (f?.properties?.id ?? f?.id) as string | undefined;
      if (id) this.o.alTocar(id);
    });
  }

  private vistaInicial(contenedor: HTMLElement): Vista {
    return vistaGeneral(this.o.plano, contenedor.clientWidth, contenedor.clientHeight, this.o.libre());
  }

  // --- GeoJSON ---
  private geoPlano(): GeoJSON.FeatureCollection {
    const p = this.o.plano;
    const F: GeoJSON.Feature[] = [];
    const poly = (anillo: Punto[], props: Record<string, unknown>) =>
      F.push({ type: "Feature", properties: props, geometry: { type: "Polygon", coordinates: [[...anillo, anillo[0]!]] } });
    poly(p.limite, { capa: "limite" });
    for (const c of p.calles) F.push({ type: "Feature", properties: { capa: "calle", nombre: c.nombre, ancho: c.ancho_m }, geometry: { type: "LineString", coordinates: c.eje } });
    for (const v of p.veredas) poly(v, { capa: "vereda" });
    for (const q of p.parques) poly(q.poly, { capa: "parque", nombre: q.nombre });
    if (p.plaza) {
      poly(p.plaza.poly, { capa: "plaza" });
      if (p.plaza.ovalo) poly(p.plaza.ovalo, { capa: "ovalo" });
    }
    for (const z of p.manzanas) poly(z.poly, { capa: "manzana", id: z.id });
    for (const [lng, lat, alto, tipo] of p.arboles) {
      F.push({ type: "Feature", properties: { capa: "arbol", tipo, copa: tipo === "palmera" ? 2.6 : Math.max(1.6, alto * 0.38) }, geometry: { type: "Point", coordinates: [lng, lat] } });
    }
    return { type: "FeatureCollection", features: F };
  }

  geoLotes(): GeoJSON.FeatureCollection {
    return {
      type: "FeatureCollection",
      features: this.o.plano.lotes.map((l) => ({
        type: "Feature",
        properties: { id: l.id, estado: this.o.vivo.lote(l.id)?.estado ?? (this.o.vivo.mapa ? "sin" : "disponible"), sector: l.sector },
        geometry: { type: "Polygon", coordinates: [[...l.poly, l.poly[0]!]] },
      })),
    };
  }

  private geoEtiquetas(): GeoJSON.FeatureCollection {
    const p = this.o.plano;
    return {
      type: "FeatureCollection",
      features: [
        ...p.manzanas.map((z) => ({ type: "Feature" as const, properties: { tipo: "mz", t: t("manzana", { mz: z.id }) }, geometry: { type: "Point" as const, coordinates: z.etiqueta } })),
        ...p.lotes.map((l) => ({ type: "Feature" as const, properties: { tipo: "lote", t: l.lote, estado: this.o.vivo.lote(l.id)?.estado ?? "" }, geometry: { type: "Point" as const, coordinates: l.c } })),
      ],
    };
  }

  /** Llegó un cambio en vivo: recolorea (setData es barato: unos cientos de polígonos) */
  actualizarEstados(): void {
    if (!this.cargado) return;
    (this.mapa.getSource("lotes") as GeoJSONSource).setData(this.geoLotes());
    (this.mapa.getSource("etiquetas") as GeoJSONSource).setData(this.geoEtiquetas());
    this.maqueta?.actualizarEstados();
    // setData no borra el feature-state, pero se vuelve a aplicar por si el lote cambió de capa
    if (this.elegido) this.mapa.setFeatureState({ source: "lotes", id: this.elegido }, { elegido: true });
  }

  private globo(id: string): string {
    const l = this.o.plano.lotes.find((x) => x.id === id);
    const v = this.o.vivo.lote(id);
    if (!l) return "";
    const estado = v ? estadoLote(v.estado) : t("sinPublicar");
    const precio = typeof v?.precio === "number" && v.precio > 0 ? ` · ${soles(v.precio)}` : "";
    return `<b>${escapar(nombreLote(l))}</b><span>${estado}${precio}</span>`;
  }

  /** Cuando MapLibre ya dibuja lotes tocables, el plano SVG previo se retira */
  alMostrarLotes(listo: () => void): void {
    const ver = () => {
      if (!this.cargado || !this.mapa.queryRenderedFeatures({ layers: ["lotes"] }).length) return;
      this.mapa.off("render", ver);
      listo();
    };
    this.mapa.on("render", ver);
  }

  marcar(id: string | null): void {
    if (this.cargado && this.elegido) this.mapa.setFeatureState({ source: "lotes", id: this.elegido }, { elegido: false });
    this.elegido = id;
    if (this.cargado && id) this.mapa.setFeatureState({ source: "lotes", id }, { elegido: true });
    if (id) for (const t of document.querySelectorAll(".lugar-tarjeta")) t.remove();
    this.maqueta?.marcar(id);
  }

  apagar(ids: Set<string>): void {
    const antes = this.apagados;
    this.apagados = ids;
    if (!this.cargado) return;
    for (const id of antes) if (!ids.has(id)) this.mapa.setFeatureState({ source: "lotes", id }, { apagado: false });
    this.aplicarApagados();
  }

  private aplicarApagados(): void {
    for (const id of this.apagados) this.mapa.setFeatureState({ source: "lotes", id }, { apagado: true });
  }

  private margen(): Vista["padding"] {
    const l = this.o.libre();
    return { top: l.top, left: l.left, right: l.right, bottom: l.bottom };
  }

  irA(id: string, animar = true): void {
    const l = this.o.plano.lotes.find((x) => x.id === id);
    if (!l) return;
    const padding = this.margen();
    const m = this.mapa;
    const W = m.getContainer().clientWidth, H = m.getContainer().clientHeight;
    let destino: maplibregl.JumpToOptions = { center: l.c, zoom: this.es3d ? 18.2 : ZOOM_LOTE, padding, pitch: this.es3d ? 60 : 0 };
    if (this.es3d && this.maqueta && padding.bottom > H * 0.35) {
      // Con la hoja del celular abajo, el relieve + un padding tan grande dejan sin dibujar el centro de la vista
      // (teselas que MapLibre no pide). Se encuadra sin padding: el centro se corre para que el lote quede en lo libre.
      const fx = (padding.left + W - padding.right) / 2, fy = (padding.top + H - padding.bottom) / 2;
      destino = this.maqueta.centrar(l.c, [fx, fy], { zoom: 17.9, pitch: 52, bearing: m.getBearing() });
    }
    if (animar) this.mapa.flyTo({ ...destino, duration: 1300, essential: true });
    else this.mapa.jumpTo(destino);
  }

  encuadrar(animar = true): void {
    const c = this.mapa.getContainer();
    const v = vistaGeneral(this.o.plano, c.clientWidth, c.clientHeight, this.o.libre());
    if (this.es3d && this.maqueta) {
      this.mapa.flyTo({ ...this.maqueta.camaraGeneral(this.margen()), duration: animar ? 1600 : 0, essential: true });
      return;
    }
    const opts = { center: v.centro, zoom: v.zoom, bearing: v.rumbo, pitch: 0, padding: v.padding };
    if (animar) this.mapa.flyTo({ ...opts, duration: 1100, essential: true });
    else this.mapa.jumpTo(opts);
  }

  encuadrarZona(poly: Punto[]): void {
    const [a, b] = caja(poly);
    const l = this.o.libre();
    this.mapa.fitBounds([a, b], { padding: { ...l, top: l.top + 30, bottom: l.bottom + 30 }, bearing: this.mapa.getBearing(),
                                  pitch: this.es3d ? 55 : 0, duration: 1300, essential: true, maxZoom: 18 });
  }

  volarA(lugar: Lugar): void {
    // en 3D, más cerca de lo chico (pórtico, club, mirador) que de un parque
    const zoom = this.es3d ? ({ acceso: 18.4, club: 18.2, mirador: 18.2, plaza: 17.9 } as Record<string, number>)[lugar.tipo] ?? 17.6 : 17.8;
    this.mapa.flyTo({ center: lugar.c, zoom, pitch: this.es3d ? 62 : 0, bearing: this.es3d ? this.mapa.getBearing() + 25 : this.mapa.getBearing(),
                      padding: this.margen(), duration: 2200, essential: true });
    this.resaltarLugar(lugar.id);
  }

  zoom(delta: number): void {
    this.mapa.easeTo({ zoom: this.mapa.getZoom() + delta, duration: 300 });
  }

  get en3d(): boolean { return this.es3d; }

  /** Cambia de vista. La primera vez que se pide el 3D se descarga su módulo y el relieve. */
  async modo(vista: "mapa" | "3d", vuelo = true): Promise<void> {
    await this.listo;
    if (vista === "3d") {
      this.cargando3d ??= import("./maqueta3d").then(({ Maqueta3D }) => new Maqueta3D(this.mapa, this.o.plano, this.o.vivo));
      const m = (this.maqueta = await this.cargando3d);
      if (this.es3d) return;
      this.es3d = true;
      document.documentElement.classList.add("vista-3d");
      this.popup.remove();
      this.mapa.setPixelRatio(Math.min(window.devicePixelRatio || 1, DENSIDAD_MAX));
      m.activar(this.elegido);
      if (vuelo) await m.vuelo(this.margen());
    } else {
      if (!this.es3d) return;
      this.es3d = false;
      document.documentElement.classList.remove("vista-3d");
      this.maqueta?.desactivar();
      this.encuadrar(true);
    }
  }

  // --- lugares: etiquetas flotantes; al señalarlas, un recuadro con su foto ---
  private lugares(): void {
    for (const l of this.o.plano.lugares) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `lugar lugar-${l.tipo}`;
      el.dataset.lugar = l.id;
      el.innerHTML = `<span class="lugar-nombre">${l.nombre.replace(/[<>&]/g, "")}</span><span class="lugar-pie"></span>`;
      const mostrar = () => this.tarjetaLugar(el, l);
      el.addEventListener("mouseenter", mostrar);
      el.addEventListener("focus", mostrar);
      el.addEventListener("mouseleave", () => el.querySelector(".lugar-tarjeta")?.remove());
      el.addEventListener("blur", () => el.querySelector(".lugar-tarjeta")?.remove());
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        if (el.querySelector(".lugar-tarjeta")) { if (!matchMedia("(hover: hover)").matches) el.querySelector(".lugar-tarjeta")?.remove(); }
        else mostrar();
      });
      this.marcadores.push(new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat(l.c).addTo(this.mapa));
    }
    let pendiente = false;
    this.mapa.on("render", () => {
      if (pendiente) return;
      pendiente = true;
      requestAnimationFrame(() => { pendiente = false; this.ordenarLugares(); });
    });
  }

  /**
   * Que las etiquetas no se tapen: de adelante hacia atrás (las más cercanas a la cámara primero), la que choca
   * con una ya puesta se achica a su punto; al señalarla muestra igual su recuadro con nombre y foto.
   */
  private ordenarLugares(): void {
    const pie = this.es3d ? 34 : 14, alto = this.es3d ? 30 : 26, holgura = 4;
    const W = this.mapa.getContainer().clientWidth, H = this.mapa.getContainer().clientHeight;
    const cajas: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const filas = this.marcadores.map((m) => {
      const el = m.getElement();
      const p = this.mapa.project(m.getLngLat());
      const nombre = el.querySelector<HTMLElement>(".lugar-nombre")!;
      // ancho natural (con el nombre a la vista), medido una vez
      if (!Number(el.dataset.ancho)) { el.classList.remove("lugar-chico"); el.dataset.ancho = String(nombre.offsetWidth); }
      return { el, p, w: Number(el.dataset.ancho) };
    }).sort((a, b) => b.p.y - a.p.y);
    for (const [i, { el, p, w }] of filas.entries()) {
      // la más cercana a la cámara se dibuja encima: el palito de una de atrás no cruza su nombre
      el.style.zIndex = String(filas.length - i);
      const c ={ x0: p.x - w / 2 - holgura, x1: p.x + w / 2 + holgura, y0: p.y - pie - alto - holgura, y1: p.y - pie + holgura };
      // el palito que baja al punto también cuenta: si cruza otra etiqueta, se lee como tachada
      const palito = { x0: p.x - 2, x1: p.x + 2, y0: p.y - pie, y1: p.y };
      const fuera = p.x < -50 || p.x > W + 50 || p.y < -50 || p.y > H + 50;
      const cortada = c.x0 < 0 || c.x1 > W;
      const toca = (a: typeof c) => cajas.some((o) => a.x0 < o.x1 && a.x1 > o.x0 && a.y0 < o.y1 && a.y1 > o.y0);
      const choca = toca(c) || toca(palito);
      const chico = !fuera && (choca || cortada) && !el.querySelector(".lugar-tarjeta");
      el.classList.toggle("lugar-chico", chico);
      if (!chico && !fuera) cajas.push(c, palito);
    }
  }

  private tarjetaLugar(el: HTMLElement, l: Lugar): void {
    for (const otro of document.querySelectorAll(".lugar-tarjeta")) otro.remove();
    const foto = this.o.fotoLugar(l.id);
    const leyenda = t("leyendaRender");
    const tarjeta = document.createElement("span");
    tarjeta.className = "lugar-tarjeta";
    const limpio = (s: string) => s.replace(/[<>&"]/g, "");
    const descripcion = descripcionLugar(l.id, l.texto);
    tarjeta.innerHTML = `${foto ? `<img src="${limpio(foto.url)}" alt="" width="260" height="163" decoding="async" />` : ""}<b>${limpio(l.nombre)}</b>${descripcion ? `<small>${limpio(descripcion)}</small>` : ""}${foto ? `<i>${limpio(leyenda)}</i>` : ""}`;
    el.appendChild(tarjeta);
  }

  private resaltarLugar(id: string): void {
    const m = this.marcadores.find((x) => x.getElement().dataset.lugar === id);
    if (!m) return;
    const l = this.o.plano.lugares.find((x) => x.id === id)!;
    this.mapa.once("moveend", () => this.tarjetaLugar(m.getElement(), l));
  }

  redimensionar(): void { this.mapa.resize(); }
}
