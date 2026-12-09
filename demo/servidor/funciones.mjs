// Adaptador local de Pages Functions: lee borde/functions con las mismas reglas de rutas de Cloudflare Pages
// (carpetas = segmentos, `[param]` = un segmento, `[[param]]` = el resto, `index` = la carpeta) y llama a
// `onRequest<Método>` u `onRequest` con { request, env, params, waitUntil } y objetos Request/Response estándar.
import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const METODOS = ['Get', 'Post', 'Put', 'Patch', 'Delete', 'Head', 'Options'];

function archivos(dir) {
  return readdirSync(dir).flatMap(nombre => {
    const ruta = join(dir, nombre);
    return statSync(ruta).isDirectory() ? archivos(ruta) : /\.(ts|js|mjs)$/.test(nombre) ? [ruta] : [];
  });
}

function patron(segmentos) {
  let fuente = '^';
  const nombres = [];
  for (const segmento of segmentos) {
    const resto = /^\[\[(\w+)\]\]$/.exec(segmento);
    const uno = /^\[(\w+)\]$/.exec(segmento);
    if (resto) { nombres.push([resto[1], true]); fuente += '(?:/(.*))?'; }
    else if (uno) { nombres.push([uno[1], false]); fuente += '/([^/]+)'; }
    else fuente += '/' + segmento.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return { regex: new RegExp(fuente + '/?$'), nombres };
}

/** Carga las rutas una vez. Devuelve `atender(request, env)`: una Response, o null si ninguna ruta coincide. */
export async function cargarFunciones(carpeta) {
  const rutas = [];
  for (const archivo of archivos(carpeta)) {
    const segmentos = relative(carpeta, archivo).replace(/\.(ts|js|mjs)$/, '').split(sep);
    if (segmentos.at(-1) === 'index') segmentos.pop();
    const modulo = await import(pathToFileURL(archivo).href);
    // Las rutas fijas ganan a las de parámetros, y las de un segmento a las de resto (como Pages).
    const peso = segmentos.reduce((p, s) => p + (s.startsWith('[[') ? 0 : s.startsWith('[') ? 1 : 2), 0) * 10 + segmentos.length;
    rutas.push({ ...patron(segmentos), modulo, peso, archivo });
  }
  rutas.sort((a, b) => b.peso - a.peso);

  return async function atender(request, env) {
    const { pathname } = new URL(request.url);
    for (const ruta of rutas) {
      const m = ruta.regex.exec(pathname);
      if (!m) continue;
      const params = {};
      ruta.nombres.forEach(([nombre, resto], i) => {
        const valor = m[i + 1] === undefined ? '' : decodeURIComponent(m[i + 1]);
        params[nombre] = resto ? valor.split('/').filter(Boolean) : valor;
      });
      const metodo = request.method[0] + request.method.slice(1).toLowerCase();
      const manejador = ruta.modulo[`onRequest${metodo}`] ?? ruta.modulo.onRequest;
      if (!manejador) {
        const permitidos = METODOS.filter(x => ruta.modulo[`onRequest${x}`]).map(x => x.toUpperCase());
        return new Response(JSON.stringify({ error: 'METODO_NO_PERMITIDO', mensaje: 'Método no permitido.' }), {
          status: 405, headers: { allow: permitidos.join(', '), 'content-type': 'application/json; charset=utf-8' },
        });
      }
      const pendientes = [];
      const respuesta = await manejador({ request, env, params, waitUntil: p => pendientes.push(p), data: {} });
      Promise.allSettled(pendientes);
      return respuesta;
    }
    return null;
  };
}
