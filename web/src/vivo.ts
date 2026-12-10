// Estado y precio en vivo (contrato v2) y medios, con la frescura del plan:
// cada 5 s mientras la pestaña se ve, al volver al primer plano y al abrir una ficha; con If-None-Match.
// Si la API falla se queda con lo último válido; si nunca llegó, usa las copias del build (/datos/…).
// Expone los ganchos de medición: <html data-revision> y window.planoVivo.
import type { EstadoLote, LoteVivo, MapaPublico, Medios, TuplaV2 } from "./tipos.ts";
import { alCambiarDemo, almacenDemo, estadoInicial, UrlsFotos } from "../../compartido/demo-navegador/almacen.ts";
import { agendarEnNavegador, mapaDelNavegador, mediosDelNavegador } from "../../compartido/demo-navegador/publico.ts";

const MODO_PAGES = import.meta.env.MODE === "pages";
const CADA_MS = 5000;
/** Una consulta que no contesta en este plazo se corta (y la siguiente vuelta lo intenta de nuevo) */
const PLAZO_MS = 8000;

interface Fuente<T> {
  api: string;
  copia: string;
  etag: string | null;
  datos: T | null;
  /** De dónde vino lo vigente */
  origen: "api" | "copia" | "navegador" | null;
  valido: (d: unknown) => d is T;
  /** Cada fuente lleva su propio pedido en curso: unas imágenes lentas no frenan el mapa */
  enCurso: boolean;
  otraVez: boolean;
}

function esMapa(d: unknown): d is MapaPublico {
  const m = d as MapaPublico;
  return !!m && m.v === 2 && Number.isSafeInteger(m.revision) && typeof m.lotes === "object" && !!m.lotes && typeof m.campos === "object";
}
function esMedios(d: unknown): d is Medios {
  const m = d as Medios;
  return !!m && m.v === 1 && Array.isArray(m.proyecto) && typeof m.lugares === "object";
}

export type Cambio = { tipo: "mapa"; mapa: MapaPublico; cambiados: string[] | null } | { tipo: "medios"; medios: Medios };

export async function agendarVisita(cuerpo: { proyecto: string; lote: string; nombre: string; contacto: string; fecha: string; mensaje: string }): Promise<{ id?: string | number }> {
  if (MODO_PAGES) return agendarEnNavegador(cuerpo);
  const r = await fetch("/api/visitas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) });
  const j = (await r.json().catch(() => ({}))) as { id?: string | number; error?: string };
  if (r.status !== 201) throw new Error(j.error ? `${j.error} (${r.status})` : `error ${r.status}`);
  return j;
}

async function leerCopia<T>(fuente: Fuente<T>): Promise<T> {
  const r = await fetch(fuente.copia);
  const datos: unknown = r.ok ? await r.json() : null;
  if (!fuente.valido(datos)) throw new Error("No se pudo leer la copia del sitio.");
  return datos;
}

function lectorNavegador(mapaF: Fuente<MapaPublico>, mediosF: Fuente<Medios>,
  aplicar: <T>(fuente: Fuente<T>, datos: T) => void): () => Promise<void> {
  let copias: Promise<[MapaPublico, Medios]> | undefined;
  const urls = new UrlsFotos();
  let pedido: Promise<void> | undefined;
  let repetir = false;

  async function recargar(): Promise<void> {
    copias ??= Promise.all([leerCopia(mapaF), leerCopia(mediosF)]);
    let estaticos: [MapaPublico, Medios];
    try {
      estaticos = await copias;
    } catch {
      copias = undefined;
      return;
    }
    const [mapa, medios] = estaticos;
    const estado = await almacenDemo.leer().catch(() => mapaF.datos ? null : estadoInicial());
    if (!estado) return;
    if (mapaF.datos?.revision !== mapa.revision + estado.revisionMapa) {
      mapaF.origen = "navegador";
      aplicar(mapaF, mapaDelNavegador(mapa, estado));
    }
    if (mediosF.datos?.revision !== medios.revision + estado.revisionMedios) {
      mediosF.origen = "navegador";
      aplicar(mediosF, mediosDelNavegador(medios, estado, urls));
    }
  }

  return function pedir() {
    if (pedido) { repetir = true; return pedido; }
    pedido = recargar().finally(() => {
      pedido = undefined;
      if (repetir) { repetir = false; void pedir(); }
    });
    return pedido;
  };
}

export class Vivo extends EventTarget {
  private mapaF: Fuente<MapaPublico>;
  private mediosF: Fuente<Medios>;
  private reloj = 0;
  private leerNavegador?: () => Promise<void>;
  /** Momento (ms) de la última respuesta válida de la API, para "actualizado hace…" */
  ultimaRespuesta = 0;

  constructor(proyecto: string) {
    super();
    const slug = encodeURIComponent(proyecto);
    const base = { etag: null, datos: null, origen: null, enCurso: false, otraVez: false };
    this.mapaF = { ...base, api: MODO_PAGES ? "" : `/api/mapa/${slug}`, copia: "/datos/mapa-publico.json", valido: esMapa };
    this.mediosF = { ...base, api: MODO_PAGES ? "" : `/api/medios/${slug}`, copia: "/datos/medios.json", valido: esMedios };
    if (MODO_PAGES) this.leerNavegador = lectorNavegador(this.mapaF, this.mediosF, this.aplicar.bind(this));
    const w = window as unknown as { planoVivo: unknown };
    w.planoVivo = {
      estado: (id: string) => this.lote(id)?.estado ?? null,
      precio: (id: string) => this.lote(id)?.precio ?? null,
      revision: () => this.mapaF.datos?.revision ?? null,
      origen: () => this.mapaF.origen,
    };
  }

  get mapa(): MapaPublico | null { return this.mapaF.datos; }
  get medios(): Medios | null { return this.mediosF.datos; }
  get origen(): Fuente<MapaPublico>["origen"] { return this.mapaF.origen; }

  /** Empieza a seguir los cambios */
  iniciar(): void {
    if (this.reloj) return;
    void this.pedir();
    this.reloj = window.setInterval(() => { if (document.visibilityState === "visible") void this.pedir(); }, CADA_MS);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void this.pedir(); });
    window.addEventListener("online", () => void this.pedir());
    if (MODO_PAGES) {
      alCambiarDemo(() => void this.pedir());
      window.addEventListener("pageshow", () => void this.pedir());
    }
  }

  /** Pide ya (al abrir una ficha, al volver a la pestaña). Si una fuente tiene un pedido en curso, se repite al terminar. */
  async pedir(): Promise<void> {
    if (MODO_PAGES) return this.leerNavegador!();
    await Promise.all([this.pedirFuente(this.mapaF), this.pedirFuente(this.mediosF)]);
  }

  private async pedirFuente<T>(f: Fuente<T>): Promise<void> {
    if (f.enCurso) { f.otraVez = true; return; }
    f.enCurso = true;
    try {
      await this.traer(f);
    } finally {
      f.enCurso = false;
      if (f.otraVez) { f.otraVez = false; void this.pedirFuente(f); }
    }
  }

  private async traer<T>(f: Fuente<T>): Promise<void> {
    let nuevo: T | null = null;
    try {
      const r = await fetch(f.api, { cache: "no-store", signal: AbortSignal.timeout(PLAZO_MS),
                                     headers: f.etag && f.origen === "api" ? { "If-None-Match": f.etag } : {} });
      if (r.status === 304) { if (f === (this.mapaF as unknown)) this.ultimaRespuesta = Date.now(); return; }
      if (!r.ok) throw new Error(String(r.status));
      const d: unknown = await r.json();
      if (!f.valido(d)) throw new Error("formato");
      if (f === (this.mapaF as unknown)) this.ultimaRespuesta = Date.now();
      // nunca hacia atrás: una revisión menor que la vigente (de la API) se ignora
      const actual = f.datos as { revision?: number } | null;
      const llega = d as { revision?: number };
      if (actual && f.origen === "api" && (llega.revision ?? 0) < (actual.revision ?? 0)) return;
      f.etag = r.headers.get("ETag");
      f.origen = "api";
      if (actual && (llega.revision ?? -1) === actual.revision && JSON.stringify(actual) === JSON.stringify(d)) return;
      nuevo = d;
    } catch {
      // la API no responde: si todavía no hay nada, la copia del build; si hay algo, se mantiene
      if (f.datos) return;
      try {
        const r = await fetch(f.copia);
        const d: unknown = r.ok ? await r.json() : null;
        if (!f.valido(d) || f.datos) return;
        f.origen = "copia";
        nuevo = d;
      } catch { return; }
    }
    if (nuevo) this.aplicar(f, nuevo);
  }

  private aplicar<T>(f: Fuente<T>, d: T): void {
    if (f === (this.mapaF as unknown)) {
      const antes = this.mapaF.datos;
      const m = d as unknown as MapaPublico;
      this.mapaF.datos = m;
      document.documentElement.dataset.revision = String(m.revision);
      let cambiados: string[] | null = null;
      if (antes) {
        cambiados = [];
        for (const id of new Set([...Object.keys(antes.lotes), ...Object.keys(m.lotes)])) {
          if (JSON.stringify(antes.lotes[id]) !== JSON.stringify(m.lotes[id])) cambiados.push(id);
        }
        if (JSON.stringify(antes.campos) !== JSON.stringify(m.campos)) cambiados = null;
      }
      this.dispatchEvent(new CustomEvent<Cambio>("cambio", { detail: { tipo: "mapa", mapa: m, cambiados } }));
    } else {
      this.mediosF.datos = d as unknown as Medios;
      this.dispatchEvent(new CustomEvent<Cambio>("cambio", { detail: { tipo: "medios", medios: d as unknown as Medios } }));
    }
  }

  /** El lote en vivo, con lo que la matriz `campos` oculta en undefined. undefined si no está publicado. */
  lote(id: string): LoteVivo | undefined {
    const m = this.mapaF.datos;
    const t = m?.lotes[id];
    return m && t ? leerTupla(t, m.campos) : undefined;
  }
}

export function leerTupla(t: TuplaV2, campos: MapaPublico["campos"]): LoteVivo {
  const estado = t[0] as EstadoLote;
  const ver = new Set(campos[estado] ?? ["estado"]);
  const v: LoteVivo = { estado };
  if (ver.has("area_m2") && t[1] !== null) v.area = t[1];
  if (ver.has("precio_contado")) v.precio = t[2];
  if (ver.has("planes") && t[3]) v.planes = t[3];
  return v;
}

/** Conteo por estado de lo publicado */
export function conteo(m: MapaPublico | null): Record<EstadoLote, number> {
  const c = { disponible: 0, separado: 0, vendido: 0 };
  if (m) for (const t of Object.values(m.lotes)) if (t[0] in c) c[t[0]]++;
  return c;
}
