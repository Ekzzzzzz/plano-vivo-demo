// El árbol se publica tal cual: cada imagen, video, modelo, fuente o tesela tiene su fila en CREDITOS.md, el sitio
// construido avisa que el proyecto es ficticio y no quedan referencias al equipo que lo hizo ni a su máquina.
// Corre con `npm test`, después del build.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const SALTAR = new Set(['node_modules', '.git', '.tmp', '.vite', 'dist']);
const MEDIOS = /\.(png|webp|jpe?g|avif|gif|svg|mp4|webm|glb|gltf|pbf|woff2?|ttf|otf)$/i;

function archivos(dir) {
  const lista = [];
  for (const nombre of readdirSync(dir)) {
    if (SALTAR.has(nombre)) continue;
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) lista.push(...archivos(ruta));
    else lista.push(relative(raiz, ruta).split(sep).join('/'));
  }
  return lista;
}

test('cada medio del árbol tiene su origen y licencia en CREDITOS.md', () => {
  const creditos = readFileSync(join(raiz, 'CREDITOS.md'), 'utf8');
  // Las rutas de la columna "Dónde": lo que va entre comillas invertidas en las filas de la tabla
  const rutas = [...creditos.matchAll(/^\|[^|\n]*\|([^|\n]*)\|/gm)].flatMap(m => [...m[1].matchAll(/`([^`]+)`/g)].map(r => r[1].replace(/^\.\//, '')));
  assert.ok(rutas.length > 0, 'CREDITOS.md no tiene filas con rutas');
  const sinCredito = archivos(raiz)
    .filter(rel => MEDIOS.test(rel) && !rel.startsWith('compartido/plantilla/pruebas/'))
    .filter(rel => !rutas.some(r => rel === r || rel.startsWith(r.endsWith('/') ? r : `${r}/`)));
  assert.deepEqual(sinCredito, []);
});

test('el sitio construido avisa a la vista que el proyecto es ficticio', { skip: !existsSync(join(raiz, 'web/dist/index.html')) && 'falta el build' }, () => {
  const html = readFileSync(join(raiz, 'web/dist/index.html'), 'utf8');
  assert.match(html, /<p class="aviso-demo"[^>]*>[\s\S]*Proyecto ficticio/);
  assert.match(readFileSync(join(raiz, 'web/dist/404.html'), 'utf8'), /ficticio/i);
});

test('el build trae el fondo del mapa y el relieve del 3D (no quedan en null)', { skip: !existsSync(join(raiz, 'web/dist/assets')) && 'falta el build' }, () => {
  const js = readdirSync(join(raiz, 'web/dist/assets')).filter(n => n.endsWith('.js'))
    .map(n => readFileSync(join(raiz, 'web/dist/assets', n), 'utf8')).join('\n');
  assert.match(js, /relieve\/\{z\}\/\{x\}\/\{y\}\.png/, 'el relieve no llegó al build (virtual:recursos)');
  assert.match(js, /suelo:\/\/\{z\}\/\{x\}\/\{y\}|\/suelo\//, 'el fondo del mapa no llegó al build');
});

test('ningún archivo de texto trae rutas de la máquina ni nombres del equipo interno', () => {
  // partidos para que la prueba no se encuentre a sí misma
  const PROHIBIDO = [
    ['ruta de la máquina', new RegExp('/ho' + 'me/[a-z]')],
    ['carpeta del equipo', new RegExp('\\bofi' + 'cina\\b', 'i')],
    ['carpeta de tareas', new RegExp('\\btar' + 'eas/20\\d\\d')],
    ['asistente de IA', new RegExp('\\b(Cla' + 'ude|Co' + 'dex|Anth' + 'ropic|Open' + 'AI)\\b')],
  ];
  const hallazgos = [];
  for (const rel of archivos(raiz)) {
    if (MEDIOS.test(rel) || /\.(xlsx|pyc|lock)$/.test(rel) || rel === 'package-lock.json') continue;
    const texto = readFileSync(join(raiz, rel), 'utf8');
    if (texto.includes('\u0000')) continue;
    for (const [motivo, patron] of PROHIBIDO) {
      const m = texto.match(patron);
      if (m) hallazgos.push(`${rel}: ${motivo} («${m[0]}»)`);
    }
  }
  assert.deepEqual(hallazgos, []);
});
