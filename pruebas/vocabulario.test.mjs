// El proyecto se vende como un barrio verde en la ciudad: ningún texto visible, en ningún idioma, habla de desierto,
// dunas o médanos. Revisa los catálogos de textos (todos los idiomas que haya), los nombres y textos del plano y de
// los medios, las páginas HTML, los README y, si existen, los builds (web/dist y dist/pages: portada, fichas y 404
// de cada idioma).
// Corre con `npm test`, después del build.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const normalizar = t => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// es: desierto, desértico, duna, médano, arenal · en: desert, dune · pt: deserto, desértico, duna · zh: 沙漠, 荒漠, 沙丘
const PALABRAS = [
  /\b(desiert|desert)\w*/,
  /\b(duna|dune)s?\b/,
  /\bmedanos?\b/,
  /\barenal(es)?\b/,
  /沙漠|荒漠|沙丘/,
];

/** Las palabras de desierto que aparecen en un texto */
export function desierto(texto) {
  const normal = normalizar(texto);
  return PALABRAS.map(p => normal.match(p)?.[0]).filter(Boolean);
}

/** Todos los textos (hojas) de un valor JSON */
const hojas = v => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(hojas) : v && typeof v === 'object' ? Object.values(v).flatMap(hojas) : []);
/** El texto que se ve de una página: sin scripts ni estilos, sin etiquetas, con los atributos que se leen */
const textoHtml = html => [
  html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]*>/g, ' '),
  ...[...html.matchAll(/\b(?:content|alt|title|aria-label|placeholder)="([^"]*)"/g)].map(m => m[1]),
].join(' ');

function paginas(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap(n => {
    const ruta = join(dir, n);
    return statSync(ruta).isDirectory() ? paginas(ruta) : n.endsWith('.html') ? [ruta] : [];
  });
}

test('el detector reconoce el vocabulario de desierto en los cuatro idiomas y no confunde otras palabras', () => {
  for (const t of ['Costa desértica del Perú', 'Parque Las Dunas', 'Parque Los Médanos', 'un desierto', 'Desert coast',
    'sand dunes', 'Litoral desértico', 'deserto', '秘鲁沙漠海岸', '荒漠', '沙丘公园', 'el arenal']) {
    assert.ok(desierto(t).length, t);
  }
  for (const t of ['3D 沙盘', 'dessert', 'Plaza central', 'Parque Los Ficus', 'avenida', 'arena de juegos', 'Dunedin']) {
    assert.deepEqual(desierto(t), [], t);
  }
});

test('los textos visibles de la demo no hablan de desierto en ningún idioma', async () => {
  const hallazgos = [];
  const revisar = (donde, textos) => {
    for (const t of textos) for (const p of desierto(t)) hallazgos.push(`${donde}: «${p}» en «${t.slice(0, 80)}»`);
  };
  const carpeta = join(raiz, 'web/src/textos/idiomas');
  const idiomas = readdirSync(carpeta).filter(n => n.endsWith('.ts'));
  assert.ok(idiomas.length >= 4, 'faltan catálogos de idiomas');
  for (const n of idiomas) {
    const { default: catalogo } = await import(join(carpeta, n));
    revisar(`textos/${n}`, hojas(catalogo.textos));
  }
  for (const rel of ['web/public/datos/plano.json', 'web/public/datos/medios.json', 'web/public/datos/mapa-publico.json']) {
    const datos = JSON.parse(readFileSync(join(raiz, rel), 'utf8'));
    // del plano se ven los nombres y los textos (lugares, calles, parques, áreas, etapas), no los ids ni los tipos internos
    revisar(rel, hojas(datos).filter(t => /\s/.test(t) || /^[A-ZÁÉÍÓÚ]/.test(t)));
  }
  for (const rel of ['web/index.html', 'web/public/404.html', 'admin/index.html']) revisar(rel, [textoHtml(readFileSync(join(raiz, rel), 'utf8'))]);
  for (const n of readdirSync(raiz).filter(n => /^README(\.\w+)?\.md$/.test(n))) revisar(n, readFileSync(join(raiz, n), 'utf8').split('\n'));
  for (const ruta of [...paginas(join(raiz, 'web/dist')), ...paginas(join(raiz, 'dist/pages'))]) {
    revisar(relative(raiz, ruta), [textoHtml(readFileSync(ruta, 'utf8'))]);
  }
  assert.deepEqual(hallazgos, []);
});
