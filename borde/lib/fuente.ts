// Elige de dónde leen las funciones. En Cloudflare: KV (lo publica el Worker) + la RPC pública de Supabase.
// En local o en pruebas: la fuente que inyecta el adaptador en `env.FUENTE`.
import { ErrorDeDatos, type Entorno, type Fuente, type Medios, type Visita } from './tipos.ts';

export function fuenteDe(env: Entorno): Fuente {
  return env.FUENTE ?? fuenteCloudflare(env);
}

const MEDIOS_VACIOS: Medios = { v: 1, revision: 0, proyecto: [], lotes: {}, lugares: {} };

/**
 * Producción. Claves de KV (las escribe el Worker publicador, T06):
 * - `mapa:<proyecto>`: el texto de `mapa_publico(proyecto)`;
 * - `medios:<proyecto>`: el texto de `medios_publicos(proyecto)` (borde/sql/medios-y-visitas.sql).
 * Las visitas van a la RPC `agendar_visita`, que la base concede al rol `anon` (la clave anon es pública).
 */
export function fuenteCloudflare(env: Entorno): Fuente {
  function kv() {
    if (!env.MAPAS) throw new Error('Falta el binding de KV MAPAS en la configuración de Pages');
    return env.MAPAS;
  }
  return {
    async mapa(proyecto) {
      return kv().get(`mapa:${proyecto}`);
    },
    async medios(proyecto) {
      const texto = await kv().get(`medios:${proyecto}`);
      if (texto !== null) return JSON.parse(texto) as Medios;
      // Un proyecto publicado sin fotos subidas todavía no tiene clave de medios.
      return (await kv().get(`mapa:${proyecto}`)) === null ? null : MEDIOS_VACIOS;
    },
    async agendarVisita(visita: Visita) {
      if (!env.SUPABASE_URL || !env.SUPABASE_ANON_KEY) throw new Error('Faltan SUPABASE_URL y SUPABASE_ANON_KEY');
      const respuesta = await fetch(`${env.SUPABASE_URL.replace(/\/+$/, '')}/rest/v1/rpc/agendar_visita`, {
        method: 'POST',
        headers: {
          apikey: env.SUPABASE_ANON_KEY,
          authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(argumentosVisita(visita)),
      });
      if (respuesta.ok) return { id: Number(await respuesta.json()) };
      const detalle = await respuesta.json().catch(() => ({})) as { code?: string; message?: string };
      // 22023 = dato inválido (lo lanza agendar_visita): es culpa de la petición, no del servicio.
      if (respuesta.status === 400 && detalle.code === '22023') throw new ErrorDeDatos(detalle.message ?? 'Datos inválidos');
      throw new Error(`Supabase respondió ${respuesta.status}`);
    },
  };
}

/** Los argumentos con nombre de `public.agendar_visita` (los mismos en local y en Supabase). */
export function argumentosVisita(v: Visita) {
  return { p_proyecto: v.proyecto, p_lote: v.lote, p_nombre: v.nombre, p_contacto: v.contacto, p_fecha: v.fecha, p_mensaje: v.mensaje };
}
