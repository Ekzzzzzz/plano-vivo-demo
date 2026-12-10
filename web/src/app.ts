// La app de lotes: panel (conteos, filtros, búsqueda, lugares, etapas), ficha, plano SVG inmediato y el mapa
// (MapLibre) que llega después; la Maqueta 3D se pide desde aquí. Se descarga al pedir "Ver mapa" o "Ver en 3D".
import "./app.css";
import { ESTADO } from "./colores";
import { Ficha, muestra } from "./ficha";
import { buscarLotes, escapar, hace, nombreLote, num, soles } from "./formato";
import { vistaGeneral, type Vista } from "./geo";
import { Previa } from "./previa";
import type { LotePlano, Plano } from "./tipos";
import { conteo, type Cambio, type Vivo } from "./vivo";
import type { Mapa } from "./mapa";

type VistaApp = "mapa" | "3d";
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ancho = () => window.innerWidth;
const esCelular = () => ancho() < 900;

export async function iniciar(o: { vivo: Vivo; alSalir: () => void; lugar: () => string | null }): Promise<{ mostrar(v: VistaApp, lote: string | null): void; ocultar(): void }> {
  const { vivo } = o;
  const cargando = (texto: string | null) => {
    $("cargando").hidden = !texto;
    if (texto) $("cargando-texto").textContent = texto;
  };
  cargando("Cargando el plano…");
  const r = await fetch("/datos/plano.json");
  if (!r.ok) throw new Error(`plano.json: ${r.status}`);
  const plano = (await r.json()) as Plano;
  cargando(null);
  const porId = new Map(plano.lotes.map((l) => [l.id, l]));
  const app = $("app");

  let mapa: Mapa | null = null;
  let cargandoMapa: Promise<Mapa> | null = null;
  let vistaActual: VistaApp = "mapa";
  let elegido: string | null = null;

  /** Lo que tapan los paneles, para centrar el proyecto en lo que queda libre */
  const libre = (): Vista["padding"] => {
    if (esCelular()) {
      const barra = app.querySelector(".barra")!.getBoundingClientRect().bottom;
      // con un lote elegido manda la hoja de la ficha (su alto real; si aún no se pintó, el 52 % de la pantalla)
      const abajo = elegido ? ($("ficha").getBoundingClientRect().height || Math.round(window.innerHeight * 0.52))
                            : ($("panel").getBoundingClientRect().height || 120);
      return { top: Math.round(barra) + 8, bottom: Math.round(Math.min(abajo, window.innerHeight * 0.68)) + 8, left: 8, right: 8 };
    }
    return { top: 72, bottom: 24, left: $("panel").offsetWidth + 32, right: elegido ? $("ficha").offsetWidth + 32 : 24 };
  };

  // --- ficha ---
  const ficha = new Ficha($("ficha"), {
    plano, vivo,
    abrir: (id) => abrir(id),
    cerrar: () => cerrar(),
    agendar: (l) => agendar(l),
  });

  function abrir(id: string, volar = true): void {
    const l = porId.get(id);
    if (!l) return;
    elegido = id;
    ficha.mostrar(l);
    app.classList.add("con-ficha");
    app.classList.remove("panel-abierto");
    $("asa").setAttribute("aria-expanded", "false");
    previa?.marcar(id);
    mapa?.marcar(id);
    if (volar) mapa?.irA(id);
    history.replaceState(null, "", `#lote=${id}`);
    void vivo.pedir();
  }
  function cerrar(): void {
    elegido = null;
    ficha.ocultar();
    app.classList.remove("con-ficha");
    previa?.marcar(null);
    mapa?.marcar(null);
    history.replaceState(null, "", vistaActual === "3d" ? "#3d" : "#mapa");
  }

  // --- plano SVG inmediato (la vista Mapa en el celular sale al toque) ---
  let previa: Previa | null = new Previa($("previa"), plano, vivo, (id) => abrir(id, false));
  const dibujarPrevia = () => {
    if (!previa) return;
    const c = $("lienzo");
    previa.dibujar(vistaGeneral(plano, c.clientWidth, c.clientHeight, libre()));
  };

  function conMapa(): Promise<Mapa> {
    cargandoMapa ??= import("./mapa").then(({ Mapa }) => {
      const m = new Mapa($("lienzo"), {
        plano, vivo, libre,
        alTocar: (id) => abrir(id),
        fotoLugar: (id) => vivo.medios?.lugares[id] ?? null,
      });
      mapa = m;
      if (import.meta.env.DEV) Object.assign(window, { __mapa: m });
      m.apagar(apagados);
      // el lote del enlace directo: se encuadra cuando el mapa ya tiene su tamaño y su estilo (antes, el padding de
      // la ficha no cabía en el lienzo recién creado y el lote quedaba fuera de lo visible)
      if (elegido) {
        m.marcar(elegido);
        void m.listo.then(() => requestAnimationFrame(() => { if (elegido && !m.en3d) { m.redimensionar(); m.irA(elegido, false); } }));
      }
      m.alMostrarLotes(() => {
        if (vistaActual === "mapa") { previa?.quitar(); previa = null; app.classList.add("con-mapa"); }
      });
      return m;
    });
    return cargandoMapa;
  }

  async function ponerVista(v: VistaApp, vuelo = true): Promise<void> {
    vistaActual = v;
    for (const b of app.querySelectorAll<HTMLButtonElement>(".vistas button")) b.setAttribute("aria-pressed", String(b.dataset.vista === v));
    if (v === "3d") {
      cargando("Cargando la maqueta 3D…");
      try {
        const m = await conMapa();
        await m.listo;
        const promesa = m.modo("3d", vuelo);
        previa?.quitar(); previa = null;
        app.classList.add("con-mapa");
        cargando(null);
        await promesa;
      } catch (error) {
        console.error(error);
        cargando("No se pudo abrir la maqueta 3D en este equipo.");
        setTimeout(() => cargando(null), 3500);
      }
    } else {
      if (previa && !mapa) dibujarPrevia();
      const m = await conMapa();
      await m.modo("mapa");
    }
  }

  // --- panel: conteos, filtros, búsqueda, lugares, etapas ---
  const disponibles = () => plano.lotes.filter((l) => vivo.lote(l.id)?.estado === "disponible");
  const precios = () => disponibles().map((l) => vivo.lote(l.id)?.precio).filter((p): p is number => typeof p === "number" && p > 0);
  const areas = plano.lotes.map((l) => l.area_m2);
  const areaMin = Math.floor(Math.min(...areas)), areaMax = Math.ceil(Math.max(...areas));
  const fPrecio = $<HTMLInputElement>("f-precio"), fArea = $<HTMLInputElement>("f-area");
  const filtros = { precioMax: Infinity, areaMin: 0, esquina: false, frente_parque: false };
  let apagados = new Set<string>();

  function rangoPrecio(): void {
    const p = precios();
    if (!p.length) { fPrecio.disabled = true; $("f-precio-v").textContent = "—"; return; }
    const paso = 1000;
    const min = Math.floor(Math.min(...p) / paso) * paso, max = Math.ceil(Math.max(...p) / paso) * paso;
    const estabaAlTope = Number(fPrecio.value) >= Number(fPrecio.max);
    fPrecio.disabled = false;
    fPrecio.min = String(min); fPrecio.max = String(max); fPrecio.step = String(paso);
    if (estabaAlTope || !Number.isFinite(filtros.precioMax)) fPrecio.value = String(max);
  }
  fArea.min = String(areaMin); fArea.max = String(areaMax); fArea.step = "1"; fArea.value = String(areaMin);

  function aplicarFiltros(): void {
    const tope = Number(fPrecio.value) >= Number(fPrecio.max) ? Infinity : Number(fPrecio.value);
    filtros.precioMax = tope;
    filtros.areaMin = Number(fArea.value) <= Number(fArea.min) ? 0 : Number(fArea.value);
    $("f-precio-v").textContent = Number.isFinite(tope) ? soles(tope) : "Todos";
    $("f-area-v").textContent = filtros.areaMin ? `${num(filtros.areaMin)} m²` : "Todas";
    for (const r of [fPrecio, fArea]) {
      const k = (Number(r.value) - Number(r.min)) / Math.max(1, Number(r.max) - Number(r.min));
      r.style.setProperty("--avance", `${k * 100}%`);
    }
    const activo = Number.isFinite(tope) || filtros.areaMin > 0 || filtros.esquina || filtros.frente_parque;
    const cumple = (l: LotePlano) => {
      const v = vivo.lote(l.id);
      if (v?.estado !== "disponible") return false;
      if (Number.isFinite(tope) && !(typeof v.precio === "number" && v.precio > 0 && v.precio <= tope)) return false;
      if (filtros.areaMin && (v.area ?? l.area_m2) < filtros.areaMin) return false;
      if (filtros.esquina && !l.esquina) return false;
      if (filtros.frente_parque && !l.frente_parque) return false;
      return true;
    };
    let n = 0;
    apagados = new Set();
    for (const l of plano.lotes) {
      const ok = cumple(l);
      if (ok) n++;
      else if (activo) apagados.add(l.id);
    }
    $("resultado").innerHTML = activo
      ? `<b>${n}</b> ${n === 1 ? "lote disponible cumple" : "lotes disponibles cumplen"} tu búsqueda <button type="button" class="enlace" id="limpiar">Limpiar</button>`
      : `<b>${n}</b> lotes disponibles`;
    previa?.apagar(apagados);
    mapa?.apagar(apagados);
  }

  function pintarConteos(): void {
    const c = conteo(vivo.mapa);
    $("conteos").innerHTML = (Object.keys(ESTADO) as (keyof typeof ESTADO)[])
      .map((e) => `<li>${muestra(e)}<span>${ESTADO[e].plural}</span><b>${c[e]}</b></li>`).join("");
  }

  function pintarEnVivo(): void {
    const t = $("en-vivo-texto");
    const el = $("en-vivo");
    if (!vivo.mapa) { t.textContent = "Conectando…"; return; }
    if (vivo.origen === "api") {
      el.classList.remove("sin-conexion");
      t.textContent = `En vivo · actualizado ${hace(Date.now() - vivo.ultimaRespuesta)}`;
    } else {
      el.classList.add("sin-conexion");
      t.textContent = "Copia del sitio · sin conexión en vivo";
    }
  }
  setInterval(pintarEnVivo, 1000);

  $("panel-cuerpo").addEventListener("input", (e) => {
    if ((e.target as HTMLElement).matches("input[type=range]")) aplicarFiltros();
  });
  $("panel").addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const chip = t.closest<HTMLButtonElement>(".chip");
    if (chip) {
      const on = chip.getAttribute("aria-pressed") !== "true";
      chip.setAttribute("aria-pressed", String(on));
      filtros[chip.dataset.filtro as "esquina" | "frente_parque"] = on;
      aplicarFiltros();
      return;
    }
    if (t.closest("#limpiar")) {
      fPrecio.value = fPrecio.max; fArea.value = fArea.min;
      filtros.esquina = filtros.frente_parque = false;
      for (const c of app.querySelectorAll(".chip")) c.setAttribute("aria-pressed", "false");
      aplicarFiltros();
      return;
    }
    const lugar = t.closest<HTMLButtonElement>("[data-lugar]");
    if (lugar) return irALugar(lugar.dataset.lugar!);
    const etapa = t.closest<HTMLButtonElement>("[data-etapa]");
    if (etapa) {
      const e = plano.etapas.find((x) => x.id === etapa.dataset.etapa);
      if (e) { cerrarPanelCelular(); void conMapa().then((m) => m.encuadrarZona(e.poly)); }
    }
  });

  function irALugar(id: string): void {
    const l = plano.lugares.find((x) => x.id === id);
    if (!l) return;
    cerrarPanelCelular();
    void conMapa().then(async (m) => {
      await m.listo;
      m.volarA(l);
    });
  }

  $("lista-lugares").innerHTML = plano.lugares.map((l) => `<button type="button" class="fila-boton" data-lugar="${escapar(l.id)}"><span class="lugar-icono lugar-${escapar(l.tipo)}" aria-hidden="true"></span>${escapar(l.nombre)}</button>`).join("");
  $("lista-etapas").innerHTML = plano.etapas.map((e) => {
    const lotes = plano.lotes.filter((l) => l.sector === e.id).length;
    return `<button type="button" class="fila-boton" data-etapa="${escapar(e.id)}"><span>${escapar(e.nombre)}</span><small>${lotes} lotes</small></button>`;
  }).join("");

  // hoja del celular: el asa la abre y la cierra
  const asa = $("asa");
  function cerrarPanelCelular(): void {
    app.classList.remove("panel-abierto");
    asa.setAttribute("aria-expanded", "false");
  }
  asa.addEventListener("click", () => {
    const abierto = !app.classList.contains("panel-abierto");
    app.classList.toggle("panel-abierto", abierto);
    asa.setAttribute("aria-expanded", String(abierto));
  });
  $("conteos").addEventListener("click", () => { if (esCelular() && !app.classList.contains("panel-abierto")) asa.click(); });

  // búsqueda
  const buscar = $<HTMLInputElement>("buscar");
  $("buscar-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const hallados = buscarLotes(buscar.value, plano.lotes);
    buscar.setCustomValidity(
      hallados.length > 1 ? `¿${hallados.map((l) => `${nombreLote(l)} (${plano.etapas.find((x) => x.id === l.sector)?.nombre ?? l.sector})`).join(" o ")}?`
      : hallados.length ? "" : "No encontramos ese lote. Prueba así: Mz A lote 7");
    buscar.reportValidity();
    if (hallados.length === 1) { abrir(hallados[0]!.id); buscar.blur(); }
  });
  buscar.addEventListener("input", () => buscar.setCustomValidity(""));

  // vistas y cámara
  app.querySelector(".vistas")!.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-vista]");
    if (!b || b.dataset.vista === vistaActual) return;
    const v = b.dataset.vista as VistaApp;
    history.replaceState(null, "", elegido ? `#lote=${elegido}` : v === "3d" ? "#3d" : "#mapa");
    void ponerVista(v);
  });
  $("zoom-mas").addEventListener("click", () => void conMapa().then((m) => m.zoom(0.8)));
  $("zoom-menos").addEventListener("click", () => void conMapa().then((m) => m.zoom(-0.8)));
  $("encuadrar").addEventListener("click", () => void conMapa().then((m) => m.encuadrar()));
  $("ir-inicio").addEventListener("click", () => o.alSalir());
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || app.hidden || ($("visita") as HTMLDialogElement).open) return;
    if (elegido) cerrar(); else cerrarPanelCelular();
  });
  window.addEventListener("resize", () => { if (previa) dibujarPrevia(); });

  // --- Agendar visita ---
  const dialogo = $("visita") as HTMLDialogElement;
  const form = $<HTMLFormElement>("visita-form");
  let loteVisita: LotePlano | null = null;
  function agendar(l: LotePlano): void {
    loteVisita = l;
    $("visita-lote").textContent = `${nombreLote(l)} · ${plano.nombre}`;
    $("visita-estado").textContent = "";
    $("visita-estado").className = "visita-estado";
    form.hidden = false;
    const manana = new Date(Date.now() + 86400000);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const fecha = form.elements.namedItem("fecha") as HTMLInputElement;
    fecha.min = iso(manana);
    if (!fecha.value) fecha.value = iso(manana);
    $<HTMLButtonElement>("visita-enviar").disabled = false;
    $<HTMLButtonElement>("visita-enviar").textContent = "Agendar visita";
    dialogo.showModal();
  }
  $("visita-cerrar").addEventListener("click", () => dialogo.close());
  dialogo.addEventListener("click", (e) => { if (e.target === dialogo) dialogo.close(); });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const estado = $("visita-estado");
    if (!form.checkValidity()) {
      estado.className = "visita-estado error";
      estado.textContent = "Completa tu nombre, un teléfono o correo y la fecha.";
      form.reportValidity();
      return;
    }
    const datos = new FormData(form);
    const cuerpo = {
      proyecto: plano.proyecto, lote: loteVisita!.id,
      nombre: String(datos.get("nombre")).trim(), contacto: String(datos.get("contacto")).trim(),
      fecha: String(datos.get("fecha")), mensaje: String(datos.get("mensaje") ?? "").trim(),
    };
    const boton = $<HTMLButtonElement>("visita-enviar");
    boton.disabled = true;
    boton.textContent = "Enviando…";
    estado.className = "visita-estado";
    estado.textContent = "";
    try {
      const r = await fetch("/api/visitas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) });
      const j = (await r.json().catch(() => ({}))) as { id?: string | number; error?: string };
      if (r.status !== 201) throw new Error(j.error ? `${j.error} (${r.status})` : `error ${r.status}`);
      estado.className = "visita-estado ok";
      estado.innerHTML = `<b>¡Visita agendada!</b> Código ${escapar(j.id ?? "")}. En un proyecto real, la inmobiliaria te escribiría para confirmar; aquí es solo una demostración.`;
      boton.textContent = "Listo";
      form.reset();
    } catch (error) {
      estado.className = "visita-estado error";
      estado.textContent = `No se pudo agendar la visita (${(error as Error).message}). Revisa tu conexión e inténtalo otra vez; tus datos siguen aquí.`;
      boton.disabled = false;
      boton.textContent = "Reintentar";
    }
  });

  // --- en vivo ---
  vivo.addEventListener("cambio", (e) => {
    const c = (e as CustomEvent<Cambio>).detail;
    if (c.tipo !== "mapa") return;
    pintarConteos();
    pintarEnVivo();
    rangoPrecio();
    aplicarFiltros();
    previa?.colorear();
    mapa?.actualizarEstados();
    if (elegido && (!c.cambiados || c.cambiados.includes(elegido))) ficha.refrescar();
  });
  pintarConteos();
  rangoPrecio();
  aplicarFiltros();
  pintarEnVivo();

  return {
    mostrar(v, lote) {
      if (lote && porId.has(lote)) {
        const primeraVez = !mapa;
        void ponerVista(v, false).then(() => { if (primeraVez && mapa) mapa.irA(lote, false); });
        abrir(lote, !!mapa);
        if (!mapa) dibujarPrevia();
        return;
      }
      const lugar = o.lugar();
      if (lugar) {
        void ponerVista(v, false).then(() => irALugar(lugar));
        return;
      }
      if (previa && v === "mapa") requestAnimationFrame(dibujarPrevia);
      void ponerVista(v);
    },
    ocultar() {
      $("visita") && (dialogo.open ? dialogo.close() : undefined);
    },
  };
}
