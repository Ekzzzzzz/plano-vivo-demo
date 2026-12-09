import { defineConfig } from 'vite';

// El panel se sirve en /admin/ (en local, desde demo/servidor; en producción, su propio proyecto de Pages).
export default defineConfig({
  base: '/admin/',
  build: { modulePreload: { polyfill: false }, target: 'es2022' },
  server: { proxy: { '/supabase': 'http://localhost:8080', '/api': 'http://localhost:8080' } },
});
