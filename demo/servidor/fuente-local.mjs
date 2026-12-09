// La fuente de las funciones del borde en local: hace lo que en producción hacen el Worker publicador + KV,
// pero en el momento. Lee la base con el mismo rol `publicador` (solo mapa_publico y medios_publicos) y agenda
// visitas con el rol `anon`, como la RPC pública de Supabase. Implementa la interfaz Fuente de borde/lib/tipos.ts.
import { ErrorDeDatos } from '../../borde/lib/tipos.ts';
import { argumentosVisita } from '../../borde/lib/fuente.ts';

export function fuenteLocal({ publicador, api }) {
  // Como el Worker: pregunta solo la revisión (unos bytes) y arma el JSON únicamente si cambió.
  const copias = new Map();
  async function mapa(proyecto) {
    const { rows: [fila] } = await publicador.query('select public.mapa_publico($1, true) as r', [proyecto]);
    if (!fila?.r) {
      copias.delete(proyecto);
      return null;
    }
    const copia = copias.get(proyecto);
    if (copia && copia.revision === fila.r.revision) return copia.texto;
    const { rows: [completo] } = await publicador.query('select public.mapa_publico($1)::text as t', [proyecto]);
    if (!completo?.t) return null;
    copias.set(proyecto, { revision: JSON.parse(completo.t).revision, texto: completo.t });
    return completo.t;
  }
  async function medios(proyecto) {
    const { rows: [fila] } = await publicador.query('select public.medios_publicos($1) as m', [proyecto]);
    return fila?.m ?? null;
  }
  async function agendarVisita(visita) {
    const a = argumentosVisita(visita);
    return api.usar(async cliente => {
      try {
        await cliente.query('begin');
        await cliente.query('set local role anon');
        const { rows: [fila] } = await cliente.query(
          `select public.agendar_visita(p_proyecto => $1, p_lote => $2, p_nombre => $3, p_contacto => $4,
             p_fecha => $5::date, p_mensaje => $6) as id`,
          [a.p_proyecto, a.p_lote, a.p_nombre, a.p_contacto, a.p_fecha, a.p_mensaje]);
        await cliente.query('commit');
        return { id: Number(fila.id) };
      } catch (error) {
        await cliente.query('rollback').catch(() => {});
        if (error.code === '22023') throw new ErrorDeDatos(error.message);
        throw error;
      }
    });
  }
  return { mapa, medios, agendarVisita };
}
