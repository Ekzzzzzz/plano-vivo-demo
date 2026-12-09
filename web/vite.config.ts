import { defineConfig } from "vite";
import { sitio } from "./scripts/sitio.mjs";

// La raíz de web/ (sin tipos de Node: import.meta.dirname existe en Node 24, que es el que corre Vite)
const raiz = (import.meta as unknown as { dirname: string }).dirname;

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
