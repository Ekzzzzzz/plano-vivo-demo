import { validarVisita } from '../../borde/lib/visita.ts';
import type { Imagen, MapaPublico, Medios, TuplaV2 } from '../../web/src/tipos.ts';
import { almacenDemo, type AlmacenDemo, type EstadoDemo, type UrlsFotos } from './almacen.ts';

export function mapaDelNavegador(base: MapaPublico, estado: EstadoDemo): MapaPublico {
  if (!estado.revisionMapa) return base;
  const lotes = { ...base.lotes };
  for (const l of Object.values(estado.lotes)) {
    if (!Object.hasOwn(base.lotes, l.codigo)) continue;
    const campos = base.campos[l.estado] ?? [];
    const tupla: TuplaV2 = [
      l.estado,
      campos.includes('area_m2') ? l.area_m2 : null,
      campos.includes('precio_contado') ? l.precio_contado : null,
      campos.includes('planes') ? l.planes.map(p => [p.meses, p.inicial, p.cuota]) : null,
    ];
    lotes[l.codigo] = tupla;
  }
  return { ...base, revision: base.revision + estado.revisionMapa, lotes };
}

export function mediosDelNavegador(base: Medios, estado: EstadoDemo, urls: UrlsFotos): Medios {
  urls.retirarAusentes(estado.fotos);
  if (!estado.revisionMedios) return base;
  const proyecto: Imagen[] = [];
  const lotes: Medios['lotes'] = {};
  const lugares = { ...base.lugares };
  const lugaresActualizados = new Set<string>();
  for (const f of estado.fotos) {
    const imagen: Imagen = { url: urls.url(f), titulo: f.titulo, ancho: f.ancho ?? undefined, alto: f.alto ?? undefined };
    if (f.destino === 'proyecto') proyecto.push(imagen);
    if (f.destino === 'lote' && f.clave) (lotes[f.clave] ??= []).push(imagen);
    if (f.destino === 'lugar' && f.clave && !lugaresActualizados.has(f.clave)) {
      lugares[f.clave] = imagen;
      lugaresActualizados.add(f.clave);
    }
  }
  for (const [codigo, imagenes] of Object.entries(base.lotes)) (lotes[codigo] ??= []).push(...imagenes);
  return { ...base, revision: base.revision + estado.revisionMedios, proyecto: [...proyecto, ...base.proyecto], lotes, lugares };
}

export async function agendarEnNavegador(entrada: unknown, almacen: AlmacenDemo = almacenDemo): Promise<{ id: number }> {
  const resultado = validarVisita(entrada);
  if ('errores' in resultado) throw new Error(resultado.errores[0].mensaje);
  return almacen.guardar(estado => {
    const id = ++estado.secuencia;
    estado.visitas.unshift({ ...resultado.visita, id, creado_en: new Date().toISOString() });
    return { id };
  });
}
