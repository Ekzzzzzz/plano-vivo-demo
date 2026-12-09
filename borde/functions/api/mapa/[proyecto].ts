// GET /api/mapa/<proyecto>: contrato público v2 (db/contrato-v2.md) con ETag y 304.
import { conEtag, error, SLUG } from '../../../lib/http.ts';
import { fuenteDe } from '../../../lib/fuente.ts';
import type { Funcion } from '../../../lib/tipos.ts';

export const onRequestGet: Funcion = async ({ request, env, params }) => {
  const proyecto = String(params.proyecto ?? '');
  if (!SLUG.test(proyecto) || proyecto.length > 64) return error(404, 'PROYECTO_DESCONOCIDO', 'El proyecto no existe.');
  let texto: string | null;
  try {
    texto = await fuenteDe(env).mapa(proyecto);
  } catch {
    // La web se queda con su última copia válida (o con la del build): nunca recibe un mapa vacío.
    return error(503, 'FUENTE_NO_DISPONIBLE', 'No se pudo leer el mapa. Intenta de nuevo en unos segundos.');
  }
  if (texto === null) return error(404, 'PROYECTO_DESCONOCIDO', 'El proyecto no existe.');
  return conEtag(request, texto);
};
