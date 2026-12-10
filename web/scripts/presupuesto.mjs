// Presupuesto de la primera pantalla (la portada en un celular de 390 px a DPR 3), sobre el build.
// Suma lo que el navegador pide sin interacción: el HTML, su CSS y JS de entrada con sus importaciones estáticas
// (según el manifiesto de Vite), las imágenes no diferidas (el candidato de srcset que elige un celular de
// 390 px × 3 = 1170 px), las fuentes de ese CSS y el estado en vivo que pide la portada (mapa-publico y medios).
// Falla si se pasa de la meta, si algo del mapa/3D (MapLibre, maqueta, relieve, suelo) se carga sin pedirlo,
// o si hay recursos de otro origen.
// Uso: node scripts/presupuesto.mjs [carpeta-dist]
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

/** Meta de la primera pantalla (ver README: por qué 300 KiB) */
export const META_KIB = 300;
const ANCHO_CELULAR = 390 * 3;

const dist = resolve(process.argv[2] ?? new URL("../dist", import.meta.url).pathname);
const leer = (ruta) => readFileSync(join(dist, decodeURIComponent(ruta.split("?")[0]).replace(/^\//, "")));
const manifiesto = JSON.parse(readFileSync(join(dist, ".vite", "manifest.json"), "utf8"));
const html = readFileSync(join(dist, "index.html"), "utf8").replace(/<!--[\s\S]*?-->/g, "");

const recursos = new Map(); // ruta → { bytes, transferencia, por }
const TEXTO = /\.(html|js|mjs|css|json|svg|txt|xml)$/i;
function sumar(ruta, por) {
  const u = new URL(ruta, "https://sitio.invalid/");
  assert.equal(u.origin, "https://sitio.invalid", `Recurso de otro origen en la portada: ${ruta}`);
  const p = u.pathname;
  if (recursos.has(p)) return;
  assert.doesNotMatch(p, /\/(relieve|suelo)\//, `La portada pide relieve o suelo: ${p}`);
  assert.doesNotMatch(p, /\/assets\/(maplibre|mapa|maqueta3d|app|suelo)[-.]/, `La portada carga el mapa, el 3D o el fondo: ${p}`);
  const b = leer(p);
  const transferencia = 512 + (TEXTO.test(p) ? brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }).length : b.length);
  recursos.set(p, { bytes: b.length, transferencia, por });
  if (p.endsWith(".css")) for (const m of b.toString().matchAll(/url\(\s*["']?([^)"']+)["']?\s*\)/g)) if (!m[1].startsWith("data:")) sumar(new URL(m[1], u).pathname, `fuente/imagen de ${p}`);
}

/** El candidato de srcset que elige un celular de 390 px a DPR 3 con sizes=100vw */
function candidato(srcset) {
  const c = srcset.split(",").map((s) => s.trim().split(/\s+/)).map(([u, w]) => ({ u, w: Number.parseInt(w ?? "0", 10) || 0 })).sort((a, b) => a.w - b.w);
  return (c.find((x) => x.w >= ANCHO_CELULAR) ?? c.at(-1)).u;
}

sumar("/index.html", "documento");
const atributos = (t) => Object.fromEntries([...t.matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map((a) => [a[1].toLowerCase(), a[2] ?? a[3] ?? a[4]]));
let fuenteAvif = null;
for (const m of html.matchAll(/<(link|script|img|source|video)\b([^>]*)>/gi)) {
  const tag = m[1].toLowerCase(), a = atributos(m[2]);
  if (tag === "link" && ["stylesheet", "modulepreload", "preload"].includes(a.rel)) sumar(a.href, a.rel);
  if (tag === "link" && a.rel === "icon" && !a.href.startsWith("data:")) sumar(a.href, "ícono");
  if (tag === "script" && a.src) sumar(a.src, "script");
  if (tag === "source" && a.type === "image/avif" && a.srcset) fuenteAvif = candidato(a.srcset);
  if (tag === "img" && a.loading !== "lazy") sumar(fuenteAvif ?? (a.srcset ? candidato(a.srcset) : a.src), "imagen de portada");
  if (tag === "video") assert.ok(!a.src, "El video de portada no puede tener src en el HTML (se activa después, solo en escritorio)");
}
// importaciones estáticas de la entrada (y su CSS), según el manifiesto
const entrada = Object.values(manifiesto).find((e) => e.isEntry && e.src === "index.html");
assert.ok(entrada, "Falta la entrada index.html en el manifiesto");
const visitar = (e) => {
  sumar("/" + e.file, "módulo");
  for (const c of e.css ?? []) sumar("/" + c, "css del módulo");
  for (const i of e.imports ?? []) visitar(manifiesto[i]);
};
visitar(entrada);
// el estado en vivo que pide la portada después de cargar (la copia del build es el peor caso: la API pesa igual)
for (const ruta of ["/datos/mapa-publico.json", "/datos/medios.json"]) if (existsSync(join(dist, ruta))) sumar(ruta, "estado en vivo");

const total = [...recursos.values()].reduce((s, r) => s + r.transferencia, 0);
const filas = [...recursos].sort((a, b) => b[1].transferencia - a[1].transferencia)
  .map(([p, r]) => `  ${(r.transferencia / 1024).toFixed(1).padStart(7)} KiB  ${p}  (${r.por})`);
console.log(`Primera pantalla (celular 390 px, DPR 3): ${(total / 1024).toFixed(1)} KiB en ${recursos.size} recursos; meta ${META_KIB} KiB.\n${filas.join("\n")}`);
assert.ok(total <= META_KIB * 1024, `Presupuesto excedido: ${(total / 1024).toFixed(1)} KiB > ${META_KIB} KiB`);
