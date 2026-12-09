// GET /api/medios/<proyecto>: las imágenes del build más las subidas desde el panel, con ETag y 304.
import { conEtag, error, SLUG } from '../../../lib/http.ts';
import { fuenteDe } from '../../../lib/fuente.ts';
import { juntarMedios, mediosDelBuild, normalizarMedios } from '../../../lib/medios.ts';
import type { Funcion, Medios } from '../../../lib/tipos.ts';

export const onRequestGet: Funcion = async ({ request, env, params }) => {
  const proyecto = String(params.proyecto ?? '');
  if (!SLUG.test(proyecto) || proyecto.length > 64) return error(404, 'PROYECTO_DESCONOCIDO', 'El proyecto no existe.');
  let subidos: Medios | null;
  try {
    subidos = await fuenteDe(env).medios(proyecto);
  } catch {
    return error(503, 'FUENTE_NO_DISPONIBLE', 'No se pudieron leer las imágenes. Intenta de nuevo en unos segundos.');
  }
  if (subidos === null) return error(404, 'PROYECTO_DESCONOCIDO', 'El proyecto no existe.');
  const todos = juntarMedios(await mediosDelBuild(env, request.url), normalizarMedios(subidos));
  return conEtag(request, JSON.stringify(todos));
};
