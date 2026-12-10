import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  const pages = mode === 'pages';
  const { VITE_SUPABASE_URL } = pages ? {} : loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)));
  let cabeceras = readFileSync(new URL('./_headers', import.meta.url), 'utf8');
  if (VITE_SUPABASE_URL && VITE_SUPABASE_URL !== '/supabase') {
    const url = new URL(VITE_SUPABASE_URL);
    if (url.protocol !== 'https:' || !/^[a-z0-9.-]+$/.test(url.hostname)
      || url.origin !== VITE_SUPABASE_URL.replace(/\/$/, '')) {
      throw new Error('Configura el origen HTTPS de Supabase sin rutas ni credenciales.');
    }
    cabeceras = cabeceras.replace("img-src 'self'", `img-src 'self' ${url.origin}`)
      .replace("connect-src 'self'", `connect-src 'self' ${url.origin}`);
  }
  return {
    base: command === 'build' ? '/' : '/admin/',
    build: { assetsDir: 'admin/assets', modulePreload: { polyfill: false }, target: 'es2022' },
    plugins: [{
      name: 'publicar-panel',
      enforce: 'post',
      generateBundle(_, archivos) {
        const pagina = archivos['index.html'];
        delete archivos['index.html'];
        this.emitFile({ type: 'asset', fileName: 'admin/index.html', source: pagina.source });
        this.emitFile({ type: 'asset', fileName: '_headers', source: cabeceras });
        if (pages) {
          const ejemplo = 'demo-importacion-10-cambios.xlsx';
          const ruta = new URL(`../compartido/plantilla/ejemplos/${ejemplo}`, import.meta.url);
          this.emitFile({ type: 'asset', fileName: `admin/ejemplos/${ejemplo}`, source: readFileSync(ruta) });
        }
      },
    }],
    server: { proxy: { '/supabase': 'http://localhost:8080', '/api': 'http://localhost:8080' } },
  };
});
