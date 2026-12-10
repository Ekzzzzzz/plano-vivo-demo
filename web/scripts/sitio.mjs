// Plugin de Vite del sitio público. Al construir (y en desarrollo):
//  - arma la portada en el HTML: logo, foto de fondo con srcset, cifras y plano ilustrado (sin esperar a JavaScript);
//  - entrega a la app, en el módulo "virtual:recursos", la descripción del fondo del mapa (suelo) y del relieve,
//    así la vista Mapa no pide ningún JSON del 3D;
//  - escribe una página mínima por lote (/lote/S1-A-7/) para la vista previa al compartir, y robots.txt.
// En desarrollo (y con PLANO_SUSTITUTO=1 al construir) completa lo que aún no entregan las piezas "datos" y
// "marca" con el sustituto de web/.tmp/sustituto/ (ver pruebas/sustituto/generar.mjs), y emula /api/* .
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { calcularCifras, htmlCifras, svgPlano } from "../src/portada.ts";
import { localeSocial, traducir, rutaInicio } from "../src/textos/catalogo.ts";
import { num, soles } from "../src/formato.ts";

const TIPOS = { ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".avif": "image/avif", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".pbf": "application/x-protobuf", ".mp4": "video/mp4", ".webm": "video/webm", ".woff2": "font/woff2" };

/** Ancho y alto de una imagen leyendo su cabecera (PNG, JPEG, WebP, AVIF) */
export function medida(b) {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length - 9;) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  if (b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") {
    const t = b.toString("ascii", 12, 16);
    if (t === "VP8X") return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (t === "VP8 ") return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (t === "VP8L") { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)]; }
  }
  const ispe = b.indexOf("ispe");
  if (ispe > 0) return [b.readUInt32BE(ispe + 8), b.readUInt32BE(ispe + 12)];
  return null;
}

const escapar = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

function localizarHtml(html, id, catalogo, catalogos, campos = {}) {
  const texto = (clave) => escapar(traducir(catalogo, clave, campos));
  const opciones = catalogos.map(([codigo, opcion]) =>
    `<option value="${codigo}" lang="${opcion.locale}"${id === codigo ? " selected" : ""}>${escapar(opcion.nombre)}</option>`).join("");
  const selector = `<select class="idioma" data-texto-aria-label="idioma" aria-label="${texto("idioma")}">${opciones}</select>`;
  return html
    .replace(/<!-- IDIOMAS -->|<select class="idioma"[^>]*>[\s\S]*?<\/select>/g, () => selector)
    .replace(/<html lang="[^"]+" data-idioma="[^"]+"/, `<html lang="${catalogo.locale}" data-idioma="${id}"`)
    .replace(/(data-texto="(\w+)">)[^<]*/g, (_, marca, clave) => marca + texto(clave))
    .replace(/(data-texto-([\w-]+)="(\w+)" )([\w-]+)="[^"]*"/g,
      (original, marca, atributo, clave, destino) => atributo === destino ? `${marca}${destino}="${texto(clave)}"` : original)
    .replace(/(data-(numero|soles)="([\d.]*)">)[^<]*/g, (_, marca, formato, numero) =>
      marca + (numero ? escapar(formato === "soles" ? soles(Number(numero), 0, catalogo.locale) : num(Number(numero), 0, catalogo.locale)) : ""))
    .replace(/(property="og:locale" content=")[^"]*/g, (_, marca) => marca + localeSocial(catalogo.locale))
    .replace(/href="[^"]*" data-inicio404/g, `href="${rutaInicio(id)}${id === "es" ? "?lang=es" : ""}#mapa" data-inicio404`);
}

export function sitio({ raiz }) {
  const publico = join(raiz, "public");
  const sustituto = join(raiz, ".tmp", "sustituto");
  const repo = join(raiz, "..");
  let url = (process.env.SITIO_URL ?? "").replace(/\/+$/, "");
  let pages = false;
  const directorioIdiomas = join(raiz, "src", "textos", "idiomas");
  const nombresIdiomas = readdirSync(directorioIdiomas).filter((n) => /^[a-z][a-z0-9-]*\.ts$/.test(n));
  const cargarCatalogos = () => Promise.all(nombresIdiomas.map(async (n) => [
    n.slice(0, -3), (await import(pathToFileURL(join(directorioIdiomas, n)).href)).default,
  ]));
  let catalogos;
  const idiomas = () => catalogos ??= cargarCatalogos();
  let conSustituto = process.env.PLANO_SUSTITUTO === "1";

  /** Ruta pública ("/datos/plano.json") → archivo en disco: primero public/, luego el sustituto */
  const archivo = (ruta) => {
    const limpio = decodeURIComponent(ruta.split("?")[0]).replace(/^\/+/, "");
    if (limpio.includes("..")) return null;
    for (const base of conSustituto ? [publico, sustituto] : [publico]) {
      const a = join(base, limpio);
      if (existsSync(a) && statSync(a).isFile()) return a;
    }
    return null;
  };
  const json = (ruta) => { const a = archivo(ruta); try { return a ? JSON.parse(readFileSync(a, "utf8")) : null; } catch { return null; } };
  const lista = (dir) => { const a = []; for (const base of conSustituto ? [publico, sustituto] : [publico]) { const d = join(base, dir); if (existsSync(d)) for (const n of readdirSync(d)) if (!a.includes(n)) a.push(n); } return a; };

  /**
   * La foto (o video) de fondo de la portada: /media/portada[-<ancho>].{avif,webp,jpg} (horizontal) y, si hay,
   * /media/portada-movil[-<ancho>].{…} (vertical, liviana: la primera pantalla del celular). Con las dos se arma un
   * <picture>: el <img> lleva la del celular y un <source media="(min-width: 700px)"> la horizontal.
   */
  function portada() {
    const fotos = [], videos = [];
    for (const dir of ["media", "media/portada"]) {
      for (const n of lista(dir)) {
        const m = n.match(/^portada(-movil)?(?:[-_@](\d+)w?)?\.(avif|webp|jpe?g|png)$/i);
        const v = n.match(/^portada.*\.(mp4|webm)$/i);
        const ruta = `/${dir}/${n}`;
        if (v) videos.push({ ruta, tipo: TIPOS["." + v[1].toLowerCase()] });
        if (!m) continue;
        const a = archivo(ruta);
        const dim = medida(readFileSync(a));
        if (!dim) continue;
        fotos.push({ ruta, movil: !!m[1], formato: m[3].toLowerCase().replace("jpeg", "jpg"), ancho: dim[0], alto: dim[1], bytes: statSync(a).size });
      }
    }
    const juego = (lista) => {
      if (!lista.length) return null;
      const porFormato = {};
      for (const f of lista) (porFormato[f.formato] ??= []).push(f);
      for (const l of Object.values(porFormato)) l.sort((a, b) => a.ancho - b.ancho);
      const base = porFormato.webp ?? porFormato.jpg ?? porFormato.png ?? porFormato.avif;
      const srcset = (l) => l.map((f) => `${f.ruta} ${f.ancho}w`).join(", ");
      const mayor = base.at(-1);
      const medio = base.find((f) => f.ancho >= 1170) ?? mayor;
      return { srcset: srcset(base), src: medio.ruta, ancho: mayor.ancho, alto: mayor.alto, avif: porFormato.avif && porFormato.avif !== base ? srcset(porFormato.avif) : null };
    };
    const ancha = juego(fotos.filter((f) => !f.movil));
    const movil = juego(fotos.filter((f) => f.movil));
    if (!ancha && !movil) return null;
    return { ...(ancha ?? movil), movil: ancha && movil ? movil : null, video: videos[0] ?? null };
  }

  /** Fondo del mapa 2D: /suelo/suelo.json o la clave "suelo" de /relieve/relieve.json */
  function suelo() {
    const s = json("/suelo/suelo.json") ?? json("/relieve/relieve.json")?.suelo ?? null;
    if (!s) return null;
    // teselas guardadas hasta zoom_archivos y, más cerca, pintadas en el navegador (demo/marca/suelo.py, src/suelo.ts)
    if (s.tipo === "teselas" && s.detalle && s.rangos) {
      return { tipo: "pintado", url: s.url, pixeles: s.pixeles ?? 512, tileSize: s.tileSize ?? 256, minzoom: s.minzoom, maxzoom: s.maxzoom,
               zoomArchivos: s.zoom_archivos, rangos: s.rangos, bounds: s.bounds, fondo: s.fondo ?? null,
               detalle: { base: s.detalle.base, valle: s.detalle.valle, centro: s.detalle.centro, kx: s.detalle.kx, ky: s.detalle.ky, grava: s.detalle.grava, plataforma: s.detalle.plataforma },
               atribucion: s.atribucion ?? "" };
    }
    const bounds = s.bounds ?? s.caja ?? null;
    let coords = s.coordinates ?? s.coordenadas ?? s.esquinas ?? null;
    if (!coords && bounds) { const [o, su, e, n] = bounds; coords = [[o, n], [e, n], [e, su], [o, su]]; }
    const tiles = s.tiles ?? (typeof s.url === "string" && s.url.includes("{z}") ? [s.url] : null);
    if (tiles) return { tipo: "teselas", tiles, tileSize: s.tileSize ?? 256, minzoom: s.minzoom ?? 0, maxzoom: s.maxzoom ?? 18, bounds, atribucion: s.atribucion ?? s.attribution ?? "" };
    const imagen = s.imagen ?? s.url;
    if (imagen && coords) return { tipo: "imagen", url: imagen, coordenadas: coords, atribucion: s.atribucion ?? s.attribution ?? "" };
    return null;
  }

  function relieve() {
    const r = json("/relieve/relieve.json");
    if (!r || !Array.isArray(r.tiles)) return null;
    return { tiles: r.tiles, encoding: r.encoding ?? "terrarium", tileSize: r.tileSize ?? 256, minzoom: r.minzoom ?? 0, maxzoom: r.maxzoom ?? 12,
             bounds: r.bounds ?? null, cota: r.cota_plataforma_m ?? null, atribucion: r.atribucion ?? r.attribution ?? "" };
  }

  const leerMarca = (n) => { const a = join(raiz, "src", "marca", n); return existsSync(a) ? readFileSync(a, "utf8") : null; };
  const primero = (dir, re) => lista(dir).find((n) => re.test(n));

  async function html(fuente) {
    const plano = json("/datos/plano.json");
    const mapa = json("/datos/mapa-publico.json");
    let lugar = null;
    try { lugar = JSON.parse(readFileSync(join(repo, "demo", "lugar.json"), "utf8")); } catch { /* lo escribe la pieza marca */ }
    const p = portada();
    let fondo = "";
    if (p?.movil) {
      // vertical para el celular (el <img>, que es lo que pide la primera pantalla) y horizontal desde 700 px
      const m = p.movil;
      fondo = `<picture>${p.avif ? `<source media="(min-width: 700px)" type="image/avif" srcset="${p.avif}" sizes="100vw" />` : ""}`
        + `<source media="(min-width: 700px)" srcset="${p.srcset}" sizes="100vw" width="${p.ancho}" height="${p.alto}" />`
        + `${m.avif ? `<source type="image/avif" srcset="${m.avif}" sizes="100vw" />` : ""}`
        + `<img class="hero-foto" src="${m.src}" srcset="${m.srcset}" sizes="100vw" width="${m.ancho}" height="${m.alto}" alt="" fetchpriority="high" decoding="async" /></picture>`;
    } else if (p) {
      const img = `<img class="hero-foto" src="${p.src}" srcset="${p.srcset}" sizes="100vw" width="${p.ancho}" height="${p.alto}" alt="" fetchpriority="high" decoding="async" />`;
      fondo = p.avif ? `<picture><source type="image/avif" srcset="${p.avif}" sizes="100vw" />${img}</picture>` : img;
    }
    if (p) {
      if (p.video) fondo += `<video class="hero-video" muted loop playsinline preload="none" data-src="${p.video.ruta}" aria-hidden="true"></video>`;
    } else if (plano) {
      fondo = svgPlano(plano, mapa, "hero-plano");
    }
    const logo = leerMarca("logo.svg");
    const isotipo = leerMarca("isotipo.svg");
    const favicon = primero("marca", /^favicon\.(svg|png|ico)$/i);
    const compartir = primero("marca", /^(compartir|og|social)[^/]*\.(png|jpe?g|webp)$/i);
    const iconos = [
      favicon ? `<link rel="icon" href="/marca/${favicon}" />` : `<link rel="icon" href="data:," />`,
      primero("marca", /^(icono|icon|apple-touch-icon)[-_]?512\.png$/i) ? `<link rel="apple-touch-icon" href="/marca/${primero("marca", /^(icono|icon|apple-touch-icon)[-_]?512\.png$/i)}" />` : "",
      compartir && url ? `<meta property="og:image" content="${url}/marca/${compartir}" />\n    <meta name="twitter:card" content="summary_large_image" />` : `<meta name="twitter:card" content="summary" />`,
    ].filter(Boolean).join("\n    ");
    const salida = (pages ? fuente.replace("</footer>",
      '<p><a href="/admin/" data-texto="probarPanel">Probar el panel de ventas</a> · <span data-texto="cambiosNavegador">Los cambios de esta demo se guardan solo en este navegador.</span></p>\n      </footer>') : fuente)
      .replace("<!-- ICONOS -->", iconos)
      .replace(/<!-- LOGO -->[\s\S]*?<!-- \/LOGO -->/g, (m) => (logo ? `<span class="logo-svg">${logo.replace(/<\?xml[^>]*>/, "")}</span>` : m))
      .replace(/<!-- ISOTIPO -->[\s\S]*?<!-- \/ISOTIPO -->/g, (m) => (isotipo ? isotipo.replace(/<\?xml[^>]*>/, "") : m))
      .replace("<!-- FONDO -->", fondo)
      .replace("<!-- CIFRAS -->", htmlCifras(calcularCifras(mapa, plano?.financiamiento ?? null)))
      .replace("<!-- LAMINA -->", plano ? svgPlano(plano, mapa, "lamina-plano") : "")
      .replace(/%ZONA%/g, escapar(lugar?.zona ?? "Costa desértica del Perú"))
      .replace(/%LOTES%/g, String(plano?.lotes.length ?? (mapa ? Object.keys(mapa.lotes).length : "")))
      .replace(/ *<!-- %SITIO%[^\n]*\n/, "");
    const i18n = await idiomas();
    const es = i18n.find(([id]) => id === "es")[1];
    const traducida = localizarHtml(salida, "es", es, i18n, {
      lotes: plano || mapa ? num(plano?.lotes.length ?? Object.keys(mapa.lotes).length, 0, es.locale) : "",
      proyecto: plano?.nombre ?? "Brisas de Arenisca",
    });
    return url ? traducida.replaceAll("%SITIO%", url) : traducida.replace(/ *<(link|meta)[^>]*"%SITIO%\/"[^>]*>\n/g, "").replaceAll("%SITIO%", "");
  }

  function paginaLote(l, nombreProyecto, compartir, id, catalogo) {
    const lote = traducir(catalogo, "nombreLote", l);
    const titulo = traducir(catalogo, "tituloLote", { lote, proyecto: nombreProyecto });
    const desc = traducir(catalogo, "descripcionLote", { area: num(l.area_m2, 2, catalogo.locale), proyecto: nombreProyecto });
    const inicio = rutaInicio(id);
    const destino = `${inicio}#lote=${l.id}`;
    return `<!doctype html>
<html lang="${catalogo.locale}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapar(titulo)}</title>
<meta name="description" content="${escapar(desc)}" />
<meta name="robots" content="noindex" />
${url ? `<meta property="og:url" content="${url}${inicio}lote/${l.id}/" />\n` : ""}<meta property="og:site_name" content="${escapar(nombreProyecto)}" />
<meta property="og:locale" content="${localeSocial(catalogo.locale)}" />
<meta property="og:type" content="website" />
<meta property="og:title" content="${escapar(titulo)}" />
<meta property="og:description" content="${escapar(desc)}" />
${compartir && url ? `<meta property="og:image" content="${url}/marca/${compartir}" />\n<meta name="twitter:card" content="summary_large_image" />` : `<meta name="twitter:card" content="summary" />`}
<script>
  const destino = new URL(${JSON.stringify(destino)}, location.origin);
  for (const [clave, valor] of new URLSearchParams(location.search)) destino.searchParams.set(clave, valor);
  location.replace(destino.href);
</script>
<style>body{font-family:system-ui,sans-serif;background:#16241d;color:#fff;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px;box-sizing:border-box}main{text-align:center}a{color:#9be3b4;font-weight:700}</style>
</head>
<body><main><p><a href="${destino}">${escapar(traducir(catalogo, "abrirLote", { lote }))}</a></p>
<p>${escapar(traducir(catalogo, "avisoCompleto"))}</p></main></body>
</html>
`;
  }

  // --- API de desarrollo: emula las funciones del borde con los archivos del build ---
  const api = { mapa: null, medios: null, visitas: [], caida: false };
  const etag = (o) => `"${o.revision}-${createHash("sha1").update(JSON.stringify(o)).digest("hex").slice(0, 10)}"`;
  const responder = (res, estado, cuerpo, cab = {}) => {
    res.writeHead(estado, { "content-type": "application/json; charset=utf-8", "cache-control": "no-cache", ...cab });
    res.end(cuerpo === undefined ? undefined : JSON.stringify(cuerpo));
  };
  const leerCuerpo = (req) => new Promise((ok, mal) => {
    let t = "";
    req.on("data", (c) => { t += c; if (t.length > 20000) { mal(new Error("grande")); req.destroy(); } });
    req.on("end", () => { try { ok(JSON.parse(t || "{}")); } catch (e) { mal(e); } });
  });

  async function middleware(req, res, siguiente) {
    const u = new URL(req.url, "http://x");
    const ruta = u.pathname;
    if (ruta.startsWith("/api/")) {
      api.mapa ??= json("/datos/mapa-publico.json");
      api.medios ??= json("/datos/medios.json");
      if (ruta === "/api/_dev/caida") { api.caida = u.searchParams.get("on") === "1"; return responder(res, 200, { caida: api.caida }); }
      if (ruta === "/api/_dev/lote" && req.method === "POST") {
        const b = await leerCuerpo(req).catch(() => null);
        const t = b && api.mapa?.lotes[b.id];
        if (!t) return responder(res, 404, { error: "lote" });
        const estado = b.estado ?? t[0];
        const precio = b.precio !== undefined ? b.precio : t[2];
        api.mapa.lotes[b.id] = estado === "vendido" ? ["vendido", null, null, null] : estado === "separado" ? ["separado", t[1] ?? 144, null, null] : ["disponible", t[1] ?? 144, precio ?? 60000, t[3] ?? []];
        api.mapa = { ...api.mapa, revision: api.mapa.revision + 1, publicado_en: new Date().toISOString() };
        return responder(res, 200, { revision: api.mapa.revision });
      }
      if (api.caida) return responder(res, 503, { error: "caída simulada" });
      const m = ruta.match(/^\/api\/(mapa|medios)\/([a-z0-9-]+)$/);
      if (m && req.method === "GET") {
        const o = m[1] === "mapa" ? api.mapa : api.medios;
        if (!o || (m[1] === "mapa" && o.proyecto !== m[2])) return responder(res, 404, { error: "proyecto" });
        const e = etag(o);
        if (req.headers["if-none-match"] === e) return responder(res, 304, undefined, { etag: e });
        return responder(res, 200, o, { etag: e });
      }
      if (ruta === "/api/visitas" && req.method === "POST") {
        const b = await leerCuerpo(req).catch(() => null);
        const ok = b && typeof b.nombre === "string" && b.nombre.trim().length >= 2 && typeof b.contacto === "string" && b.contacto.trim().length >= 5
          && typeof b.lote === "string" && typeof b.proyecto === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.fecha ?? "");
        if (!ok) return responder(res, 400, { error: "datos incompletos" });
        // número, como la función del borde (borde/functions/api/visitas.ts)
        const id = api.visitas.length + 1;
        api.visitas.push({ id, ...b });
        return responder(res, 201, { id });
      }
      if (ruta === "/api/visitas" && req.method === "GET") return responder(res, 200, api.visitas);
      return responder(res, 404, { error: "ruta" });
    }
    // lo que falta en public/ se toma del sustituto
    if (conSustituto && !existsSync(join(publico, ruta)) && ruta !== "/") {
      const a = archivo(ruta);
      if (a) {
        res.writeHead(200, { "content-type": TIPOS[extname(a).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-cache" });
        return res.end(readFileSync(a));
      }
    }
    siguiente();
  }

  return {
    name: "sitio-plano-vivo",
    config(_, { command, mode }) {
      pages = mode === "pages";
      if (pages) { conSustituto = false; url = ""; }
      else if (command === "serve") conSustituto = true;
    },
    resolveId(id) { return id === "virtual:recursos" ? "\0virtual:recursos" : null; },
    load(id) {
      if (id !== "\0virtual:recursos") return null;
      const plano = json("/datos/plano.json");
      const proyecto = { slug: plano?.proyecto ?? "brisas-de-arenisca", nombre: plano?.nombre ?? "Brisas de Arenisca", financiamiento: plano?.financiamiento ?? null };      return `export const proyecto = ${JSON.stringify(proyecto)};\nexport const suelo = ${JSON.stringify(suelo())};\nexport const relieve = ${JSON.stringify(relieve())};\n`;
    },
    transformIndexHtml: { order: "pre", handler: html },
    configureServer(server) { if (!pages) server.middlewares.use(middleware); },
    configurePreviewServer(server) { if (!pages) server.middlewares.use(middleware); },
    generateBundle: { order: "post", async handler(_, bundle) {
      this.emitFile({ type: "asset", fileName: "robots.txt", source: `User-agent: *\nAllow: /\n${url ? `\nSitemap: ${url}/sitemap.xml\n` : ""}` });
      if (url) this.emitFile({ type: "asset", fileName: "sitemap.xml", source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${url}/</loc></url>\n</urlset>\n` });
      const plano = json("/datos/plano.json");
      const compartir = primero("marca", /^(compartir|og|social)[^/]*\.(png|jpe?g|webp)$/i);
      const i18n = await idiomas();
      const portada = String(bundle["index.html"].source);
      const modulo = portada.match(/<script type="module"[^>]* src="[^"]+"[^>]*><\/script>/)?.[0];
      if (!modulo) throw new Error("Falta el módulo de entrada para la página 404");
      const pagina404 = readFileSync(join(publico, "404.html"), "utf8").replace("<!-- MODULO -->", modulo);
      for (const [id, catalogo] of i18n) {
        const prefijo = rutaInicio(id).slice(1);
        if (prefijo) {
          const lotes = portada.match(/data-lotes="(\d*)"/)?.[1];
          let localizada = localizarHtml(portada, id, catalogo, i18n, {
            lotes: lotes ? num(Number(lotes), 0, catalogo.locale) : "",
            proyecto: plano?.nombre ?? "Brisas de Arenisca",
          });
          if (url) {
            localizada = localizada.replace(`rel="canonical" href="${url}/"`, `rel="canonical" href="${url}/${prefijo}"`)
              .replace(`property="og:url" content="${url}/"`, `property="og:url" content="${url}/${prefijo}"`);
          }
          this.emitFile({ type: "asset", fileName: `${prefijo}index.html`, source: localizada });
        }
        this.emitFile({ type: "asset", fileName: `${prefijo}404.html`, source: localizarHtml(pagina404, id, catalogo, i18n) });
        if (plano) for (const l of plano.lotes) this.emitFile({
          type: "asset", fileName: `${prefijo}lote/${l.id}/index.html`, source: paginaLote(l, plano.nombre, compartir, id, catalogo),
        });
      }
      if (!conSustituto || !existsSync(sustituto)) return;
      const recorrer = (dir) => {
        for (const n of readdirSync(dir)) {
          const a = join(dir, n);
          if (statSync(a).isDirectory()) recorrer(a);
          else {
            const rel = relative(sustituto, a);
            if (!existsSync(join(publico, rel))) this.emitFile({ type: "asset", fileName: rel, source: readFileSync(a) });
          }
        }
      };
      recorrer(sustituto);
    } },
  };
}
