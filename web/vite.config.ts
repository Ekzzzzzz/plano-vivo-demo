import { defineConfig } from "vite";
import { sitio } from "./scripts/sitio.mjs";

// La raíz de web/ (sin tipos de Node). Ojo: Vite empaqueta este archivo en node_modules/.vite-temp/ antes de
// correrlo, así que import.meta.dirname apunta ahí (y el build quedaba sin plano, suelo, relieve ni fotos); import.meta.url
// sí lo reescribe Vite con la ruta original.
const raiz = decodeURIComponent(new URL(".", import.meta.url).pathname).replace(/\/$/, "");

export default defineConfig({
  plugins: [sitio({ raiz })],
  // El worker de MapLibre se empaqueta como módulo (lo carga con setWorkerUrl, ver src/mapa.ts)
  worker: { format: "es" },
  build: {
    // el manifiesto lo usa scripts/presupuesto.mjs para seguir qué módulos carga la portada
    manifest: true,
    chunkSizeWarningLimit: 1200,
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
  server: { allowedHosts: [".trycloudflare.com"] },
  preview: { allowedHosts: [".trycloudflare.com"] },
});
