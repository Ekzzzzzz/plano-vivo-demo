// Construye la demo estática en su propia carpeta, aparte de los builds que usa el servidor local.
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'vite';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const salida = join(raiz, 'dist', 'pages');
const web = join(raiz, 'web');
const admin = join(raiz, 'admin');
const tsc = join(raiz, 'node_modules', 'typescript', 'bin', 'tsc');

for (const cwd of [web, admin]) {
  execFileSync(process.execPath, [tsc, '--noEmit'], { cwd, stdio: 'inherit' });
}

await build({ root: web, mode: 'pages', envDir: false, logLevel: 'warn', build: { outDir: salida, emptyOutDir: true } });
execFileSync(process.execPath, ['scripts/presupuesto.mjs', salida], { cwd: web, stdio: 'inherit' });
rmSync(join(salida, '.vite'), { recursive: true });
await build({ root: admin, mode: 'pages', envDir: false, logLevel: 'warn', build: { outDir: salida, emptyOutDir: false } });
console.log('Demo para Cloudflare Pages construida en dist/pages.');
