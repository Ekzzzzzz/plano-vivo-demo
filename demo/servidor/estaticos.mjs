// Archivos estáticos (web/dist y admin/dist) con los encabezados de caché del plan técnico §2.3 y brotli.
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { brotliCompressSync, constants } from 'node:zlib';

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.pbf': 'application/x-protobuf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.csv': 'text/csv; charset=utf-8', '.glb': 'model/gltf-binary', '.webmanifest': 'application/manifest+json',
};
const COMPRIMIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.pbf', '.txt', '.xml', '.csv', '.webmanifest']);

function cacheDe(ruta) {
  if (/^\/(admin\/)?assets\//.test(ruta)) return 'public, max-age=31536000, immutable';
  if (/^\/(fuentes|marca|relieve|suelo|media)\//.test(ruta)) return 'public, max-age=2592000';
  return 'public, max-age=0, must-revalidate';
}

/** El build y la demo aplican el mismo bloque de Pages al panel. */
export async function servidorPanel(directorio) {
  const archivo = join(directorio, '_headers');
  const contenido = await readFile(archivo, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return readFile(new URL('../../admin/_headers', import.meta.url), 'utf8');
  });
  const [ruta, ...lineas] = contenido.trim().split(/\r?\n/);
  if (ruta !== '/admin/*') throw new Error('Falta la regla de cabeceras del panel');
  const extra = Object.fromEntries(lineas.map(linea => {
    const i = linea.indexOf(':');
    return [linea.slice(0, i).trim().toLowerCase(), linea.slice(i + 1).trim()];
  }));
  const servir = servidorEstatico(join(directorio, 'admin'), { prefijo: '/admin/', spa: true, extra });
  return async request => {
    const respuesta = await servir(request) ?? new Response('No encontrado', { status: 404 });
    for (const [nombre, valor] of Object.entries(extra)) respuesta.headers.set(nombre, valor);
    return respuesta;
  };
}

/**
 * Sirve `raiz` bajo `prefijo`. Una carpeta sirve su index.html; con `spa`, lo que no existe sirve el
 * index.html de la raíz (el panel es una sola página). Devuelve null si el archivo no existe.
 */
export function servidorEstatico(raiz, { prefijo = '/', spa = false, extra = {} } = {}) {
  const comprimidos = new Map();
  return async function servir(request) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefijo)) return null;
    let relativa;
    try { relativa = decodeURIComponent(url.pathname.slice(prefijo.length)); } catch { return new Response(null, { status: 400 }); }
    let archivo = normalize(join(raiz, relativa));
    if (archivo !== raiz && !archivo.startsWith(raiz.replace(/\/$/, '') + '/')) return new Response(null, { status: 403 });
    let info = await stat(archivo).catch(() => null);
    if (info?.isDirectory()) {
      archivo = join(archivo, 'index.html');
      info = await stat(archivo).catch(() => null);
    }
    if (!info && spa && !extname(relativa)) {
      archivo = join(raiz, 'index.html');
      info = await stat(archivo).catch(() => null);
    }
    if (!info?.isFile()) return null;
    const ext = extname(archivo).toLowerCase();
    let datos = await readFile(archivo);
    const etag = `"${info.size.toString(16)}-${Math.round(info.mtimeMs).toString(16)}"`;
    const cabeceras = {
      'content-type': TIPOS[ext] ?? 'application/octet-stream',
      'cache-control': cacheDe(url.pathname),
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
      etag,
      ...extra,
    };
    if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: cabeceras });
    if (COMPRIMIBLE.has(ext) && /\bbr\b/.test(request.headers.get('accept-encoding') ?? '')) {
      const clave = `${archivo}:${etag}`;
      if (!comprimidos.has(clave)) comprimidos.set(clave, brotliCompressSync(datos, { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } }));
      datos = comprimidos.get(clave);
      cabeceras['content-encoding'] = 'br';
      cabeceras.vary = 'accept-encoding';
    }
    return new Response(request.method === 'HEAD' ? null : datos, { status: 200, headers: cabeceras });
  };
}
