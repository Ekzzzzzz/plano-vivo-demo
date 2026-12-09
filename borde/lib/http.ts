// Respuestas JSON, ETag y 304, iguales en Cloudflare y en el adaptador local.

export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Lo vivo (mapa y medios) se revalida siempre: la web pregunta cada 5 s con If-None-Match y un 304 cuesta
 * unos bytes. Con max-age=15 (lo del plan técnico, pensado para ≤ 90 s) la caché del navegador podía
 * esconder un cambio hasta 15 s más y romper la meta de la demo (≤ 15 s). Si la Function falla, el
 * navegador puede usar la copia vieja hasta un día.
 */
export const CACHE_VIVO = 'public, max-age=0, must-revalidate, stale-if-error=86400';

const BASE: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'x-content-type-options': 'nosniff',
};

export function json(cuerpo: unknown, estado = 200, cabeceras: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(cuerpo), {
    status: estado,
    headers: { ...BASE, 'cache-control': 'no-store', ...cabeceras },
  });
}

export function error(estado: number, codigo: string, mensaje: string, extra: Record<string, unknown> = {}): Response {
  return json({ error: codigo, mensaje, ...extra }, estado);
}

async function huella(texto: string): Promise<string> {
  const digesto = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(digesto).slice(0, 16)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** ¿Alguna etiqueta de If-None-Match coincide? (comparación débil, como pide RFC 9110 para If-None-Match). */
export function coincide(cabecera: string | null, etag: string): boolean {
  if (!cabecera) return false;
  const limpia = (e: string) => e.trim().replace(/^W\//, '');
  return cabecera.split(',').some(e => e.trim() === '*' || limpia(e) === limpia(etag));
}

/** 200 con el cuerpo y su ETag (hash del cuerpo), o 304 si el cliente ya lo tiene. */
export async function conEtag(peticion: Request, texto: string, cacheControl = CACHE_VIVO): Promise<Response> {
  const etag = `"${await huella(texto)}"`;
  const cabeceras = { ...BASE, 'cache-control': cacheControl, etag };
  if (coincide(peticion.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers: cabeceras });
  }
  return new Response(texto, { status: 200, headers: cabeceras });
}
