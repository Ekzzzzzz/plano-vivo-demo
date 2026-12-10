// POST /api/visitas: { proyecto, lote, nombre, contacto, fecha, mensaje } → 201 { id }.
import { error, json } from '../../lib/http.ts';
import { fuenteDe } from '../../lib/fuente.ts';
import { validarVisita } from '../../lib/visita.ts';
import { ErrorDeDatos, type Funcion } from '../../lib/tipos.ts';

const MAXIMO_BYTES = 4096;

export const onRequestPost: Funcion = async ({ request, env }) => {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') ?? '')) {
    return error(415, 'TIPO_NO_ADMITIDO', 'Envía el formulario como JSON.');
  }
  const lector = request.body?.getReader();
  if (!lector) return error(400, 'JSON_INVALIDO', 'Falta el formulario.');
  const bytes = new Uint8Array(MAXIMO_BYTES);
  let usados = 0;
  let entrada: unknown;
  try {
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      if (value.byteLength > bytes.length - usados) {
        void lector.cancel().catch(() => {});
        return error(413, 'DEMASIADO_GRANDE', 'El formulario es demasiado largo.');
      }
      bytes.set(value, usados);
      usados += value.byteLength;
    }
    entrada = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, usados)));
  } catch {
    return error(400, 'JSON_INVALIDO', 'No se pudo leer el formulario.');
  } finally {
    lector.releaseLock();
  }
  const resultado = validarVisita(entrada);
  if ('errores' in resultado) return error(400, 'VISITA_INVALIDA', 'Revisa los datos del formulario.', { errores: resultado.errores });
  try {
    const { id } = await fuenteDe(env).agendarVisita(resultado.visita);
    return json({ id }, 201);
  } catch (e) {
    if (e instanceof ErrorDeDatos) return error(400, 'VISITA_INVALIDA', e.message);
    return error(503, 'FUENTE_NO_DISPONIBLE', 'No se pudo agendar la visita. Intenta de nuevo en unos minutos.');
  }
};
