import { idioma, locale, localeSocial, resolverIdioma, rutaInicio, t, usarIdioma, type Catalogo, type Clave } from "./catalogo";
import es from "./idiomas/es";
import { soles } from "../formato";

const archivos = import.meta.glob<Catalogo>(["./idiomas/*.ts", "!./idiomas/es.ts"], { import: "default" });
const registrado = (id: string) => id === "es" || Object.hasOwn(archivos, `./idiomas/${id}.ts`);
const guardarEn = "plano-vivo:idioma";

export async function iniciarIdioma(): Promise<void> {
  const html = document.documentElement;
  const url = new URL(location.href);
  let guardado: string | null = null;
  try { guardado = localStorage.getItem(guardarEn); } catch { /* almacenamiento deshabilitado */ }
  const { elegido: solicitado, explicito } = resolverIdioma(url, guardado, registrado);
  let elegido = solicitado;
  let catalogo = es;
  if (elegido !== "es") {
    try {
      catalogo = await archivos[`./idiomas/${elegido}.ts`]!();
    } catch (error) {
      console.error(error);
      elegido = "es";
    }
  }
  usarIdioma(elegido, catalogo);
  if (explicito === elegido) {
    try { localStorage.setItem(guardarEn, elegido); } catch { /* la URL conserva el idioma */ }
  }

  html.lang = locale();
  const formato = new Intl.NumberFormat(locale());
  if (html.dataset.idioma !== elegido) {
    const lotes = html.dataset.lotes;
    const campos = { lotes: lotes ? formato.format(Number(lotes)) : "", proyecto: "Verdal Inmobiliaria" };
    for (const el of document.querySelectorAll<HTMLElement>("[data-texto]")) {
      el.textContent = t(el.dataset.texto as Clave, campos);
    }
    for (const atributo of ["aria-label", "content", "placeholder", "data-leyenda", "data-abrir", "data-cerrar"]) {
      const marca = `data-texto-${atributo}`;
      for (const el of document.querySelectorAll(`[${marca}]`)) {
        el.setAttribute(atributo, t(el.getAttribute(marca) as Clave, campos));
      }
    }
    for (const el of document.querySelectorAll<HTMLElement>("[data-numero]")) {
      el.textContent = el.dataset.numero ? formato.format(Number(el.dataset.numero)) : "";
    }
    for (const el of document.querySelectorAll<HTMLElement>("[data-soles]")) {
      el.textContent = soles(Number(el.dataset.soles));
    }
    document.querySelector('meta[property="og:locale"]')?.setAttribute("content", localeSocial(locale()));
    html.dataset.idioma = elegido;
  }

  for (const selector of document.querySelectorAll<HTMLSelectElement>("select.idioma")) {
    selector.value = idioma;
    selector.addEventListener("change", () => {
      const otro = selector.value;
      if (!registrado(otro) || otro === idioma) return;
      const destino = new URL(location.href);
      if (html.dataset.pagina === "404") {
        destino.searchParams.set("lang", otro);
      } else {
        destino.pathname = rutaInicio(otro);
        // El prefijo identifica el idioma. ES necesita un parámetro para prevalecer sobre la preferencia guardada.
        if (otro === "es") destino.searchParams.set("lang", otro);
        else destino.searchParams.delete("lang");
        if (!destino.hash && /\/lote\/[a-z0-9-]+\/?$/i.test(location.pathname)) {
          destino.hash = `lote=${location.pathname.split("/").filter(Boolean).at(-1)}`;
        }
      }
      location.assign(destino);
    });
  }
  const volver = document.querySelector<HTMLAnchorElement>("[data-inicio404]");
  if (volver) volver.href = `${rutaInicio(idioma)}${url.searchParams.has("lang") && idioma === "es" ? "?lang=es" : ""}#mapa`;
}
