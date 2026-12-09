// Junta los medios del build (web/public/datos/medios.json, de la pieza marca) con los subidos desde el panel.
import type { Entorno, Medio, Medios } from './tipos.ts';

const VACIO: Medios = { v: 1, revision: 0, proyecto: [], lotes: {}, lugares: {} };

function lista(valor: unknown): Medio[] {
  return Array.isArray(valor) ? valor.filter(m => m && typeof m.url === 'string') : [];
}

function normalizar(valor: unknown): Medios {
  if (!valor || typeof valor !== 'object') return VACIO;
  const m = valor as Partial<Medios>;
  const lotes: Record<string, Medio[]> = {};
  for (const [codigo, medios] of Object.entries(m.lotes ?? {})) lotes[codigo] = lista(medios);
  const lugares: Record<string, Medio> = {};
  for (const [id, medio] of Object.entries(m.lugares ?? {})) {
    if (medio && typeof medio.url === 'string') lugares[id] = medio;
  }
  return {
    v: 1,
    revision: Number.isSafeInteger(m.revision) && (m.revision as number) >= 0 ? m.revision as number : 0,
    proyecto: lista(m.proyecto),
    lotes,
    lugares,
  };
}

/** Los del build, leídos del propio sitio. Si no hay archivo (o no hay ASSETS), no hay base. */
export async function mediosDelBuild(env: Entorno, urlPeticion: string): Promise<Medios> {
  if (!env.ASSETS) return VACIO;
  try {
    const respuesta = await env.ASSETS.fetch(new URL('/datos/medios.json', urlPeticion).toString());
    if (!respuesta.ok) return VACIO;
    return normalizar(await respuesta.json());
  } catch {
    return VACIO;
  }
}

/**
 * Lo subido va primero (es lo más nuevo) y, en lugares, reemplaza a la foto del build.
 * La revisión es la suma: las dos crecen (la del build con cada despliegue, la subida con cada cambio),
 * así que la suma nunca baja y cambia cuando cambia cualquiera de las dos.
 */
export function juntarMedios(build: Medios, subidos: Medios): Medios {
  const lotes: Record<string, Medio[]> = { ...build.lotes };
  for (const [codigo, medios] of Object.entries(subidos.lotes)) lotes[codigo] = [...medios, ...(lotes[codigo] ?? [])];
  return {
    v: 1,
    revision: build.revision + subidos.revision,
    proyecto: [...subidos.proyecto, ...build.proyecto],
    lotes,
    lugares: { ...build.lugares, ...subidos.lugares },
  };
}

export { normalizar as normalizarMedios };
