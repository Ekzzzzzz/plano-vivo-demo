// La portada: liviana, sin MapLibre. Lleva el estado en vivo (cifras y ganchos de medición) y abre la app
// (Mapa o Maqueta 3D) solo cuando se pide: botones, #mapa, #3d o #lote=S1-A-7.
import "./estilos.css";
import { proyecto } from "virtual:recursos";
import { calcularCifras, htmlCifras } from "./portada";
import { escapar } from "./formato";
import { Vivo, type Cambio } from "./vivo";
import { rutaInicio, idioma, t, tituloFoto } from "./textos/catalogo";
import { iniciarIdioma } from "./textos/navegador";
import type { Medios } from "./tipos";

// La marca (fuentes y variables) de la pieza marca, si ya está; si no, las variables de respaldo de estilos.css
import.meta.glob("./marca/marca.css", { eager: true });

type VistaApp = "mapa" | "3d";
interface ControlApp { mostrar(vista: VistaApp, lote: string | null): void; ocultar(): void }

function iniciarPortada(): void {
  const vivo = new Vivo(proyecto.slug);
  const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

  // --- cifras en vivo ---
  vivo.addEventListener("cambio", (e) => {
    const c = (e as CustomEvent<Cambio>).detail;
    if (c.tipo === "mapa") {
      $("cifras").innerHTML = htmlCifras(calcularCifras(c.mapa, proyecto.financiamiento));
    } else galeria(c.medios);
  });

  // --- galería y lugares de "Conocer el proyecto" ---
  // Se pintan recién cuando la sección entra en pantalla (al bajar desde la portada): si no, el navegador adelanta sus
  // fotos (más de 1 MB) mientras se carga la primera pantalla, aunque lleven loading="lazy".
  let galeriaHecha = "";
  let mediosPendientes: Medios | null = null;
  let seccionCerca = false;
  new IntersectionObserver((entradas, obs) => {
    // la sección empieza justo en el borde inferior de la portada: "tocar el borde" (ratio 0) no cuenta
    if (!entradas.some((e) => e.isIntersecting && e.intersectionRatio > 0)) return;
    seccionCerca = true;
    obs.disconnect();
    if (mediosPendientes) galeria(mediosPendientes);
  }, { threshold: [0, 0.01] }).observe($("proyecto"));

  function galeria(m: Medios): void {
    mediosPendientes = m;
    if (!seccionCerca) return;
    const clave = JSON.stringify([m.proyecto, m.lugares]);
    if (clave === galeriaHecha) return;
    galeriaHecha = clave;
    // ancho y alto llegan del manifiesto de medios: solo enteros positivos van al HTML
    const medida = (n: unknown) => (Number.isInteger(n) && (n as number) > 0 ? (n as number) : 0);
    // la primera foto ocupa todo el ancho en el celular (dos tercios en escritorio); las demás, media columna o un tercio
    const tamano = (i: number) => (i === 0 ? "(min-width: 900px) 66vw, 100vw" : "(min-width: 900px) 33vw, 50vw");
    $("galeria").innerHTML = m.proyecto.map((f, i) => {
      const titulo = escapar(tituloFoto(f.url, f.titulo));
      return `<figure class="${i === 0 ? "ancha" : ""}"><img src="${escapar(f.url)}" ${f.srcset ? `srcset="${escapar(f.srcset)}" sizes="${tamano(i)}"` : ""} ${medida(f.ancho) && medida(f.alto) ? `width="${medida(f.ancho)}" height="${medida(f.alto)}"` : ""} alt="${titulo}" loading="lazy" decoding="async" /><figcaption>${titulo}</figcaption></figure>`;
    }).join("");
    const lugares = Object.entries(m.lugares);
    $("lugares-portada").innerHTML = lugares.length ? `<h3>${t("lugaresProyecto")}</h3><ul>${lugares.map(([id, f]) => `<li><img src="${escapar(f.url)}" alt="" loading="lazy" decoding="async" width="320" height="200" /><a href="#mapa" class="js-abrir" data-vista="3d" data-lugar="${escapar(id)}">${escapar(f.titulo?.split(" · ")[0] ?? id)}</a></li>`).join("")}</ul>` : "";
  }

  // --- el video de fondo, si la pieza marca entrega uno: solo en pantallas grandes y sin ahorro de datos ---
  function videoDeFondo(): void {
    const v = document.querySelector<HTMLVideoElement>(".hero-video");
    const ahorro = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (!v || ahorro || window.innerWidth < 900 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    v.src = v.dataset.src!;
    v.addEventListener("playing", () => v.classList.add("visible"), { once: true });
    void v.play().catch(() => undefined);
  }

  // --- la app ---
  let control: ControlApp | null = null;
  let cargandoApp: Promise<ControlApp> | null = null;
  let lugarPedido: string | null = null;

  function leerRuta(): { vista: VistaApp; lote: string | null } | null {
    const h = location.hash;
    const lote = h.match(/^#lote=([A-Za-z0-9-]{3,20})$/)?.[1]?.toUpperCase() ?? null;
    const porRuta = location.pathname.match(/\/lote\/([A-Za-z0-9-]{3,20})\/?$/)?.[1]?.toUpperCase() ?? null;
    if (lote || porRuta) return { vista: "mapa", lote: lote ?? porRuta };
    if (h === "#mapa") return { vista: "mapa", lote: null };
    if (h === "#3d") return { vista: "3d", lote: null };
    return null;
  }

  async function abrirApp(vista: VistaApp, lote: string | null): Promise<void> {
    document.body.classList.add("con-app");
    $("app").hidden = false;
    $("inicio").inert = true;
    $("cabecera").inert = true;
    vivo.iniciar();
    if (control) { control.mostrar(vista, lote); return; }
    cargandoApp ??= import("./app").then((m) => m.iniciar({ vivo, alSalir: () => irA(""), lugar: () => { const l = lugarPedido; lugarPedido = null; return l; } }));
    try {
      control = await cargandoApp;
      const r = leerRuta();
      if (r) control.mostrar(r.vista, r.lote);
    } catch (error) {
      cargandoApp = null;
      console.error(error);
      $("cargando").hidden = false;
      $("cargando-texto").textContent = t("errorMapa");
    }
  }

  function cerrarApp(): void {
    document.body.classList.remove("con-app");
    $("app").hidden = true;
    $("inicio").inert = false;
    $("cabecera").inert = false;
    control?.ocultar();
  }

  function irA(hash: string): void {
    const destino = new URL(location.href);
    if (!hash && destino.pathname.includes("/lote/")) destino.pathname = rutaInicio(idioma);
    destino.hash = hash;
    history.pushState(null, "", destino);
    enrutar();
  }

  function enrutar(): void {
    const r = leerRuta();
    if (r) void abrirApp(r.vista, r.lote);
    else cerrarApp();
  }

  document.addEventListener("click", (e) => {
    const a = (e.target as Element).closest<HTMLElement>(".js-abrir");
    if (!a) return;
    e.preventDefault();
    lugarPedido = a.dataset.lugar ?? null;
    irA(a.dataset.vista === "3d" ? "#3d" : "#mapa");
  });
  window.addEventListener("popstate", enrutar);
  window.addEventListener("hashchange", enrutar);
  enrutar();

  // El estado en vivo empieza después de la carga (no compite con la foto de portada)
  const despues = () => setTimeout(() => { vivo.iniciar(); videoDeFondo(); }, 300);
  if (document.readyState === "complete") despues();
  else window.addEventListener("load", despues, { once: true });
}

void iniciarIdioma().then(() => {
  if (document.getElementById("inicio")) iniciarPortada();
});
