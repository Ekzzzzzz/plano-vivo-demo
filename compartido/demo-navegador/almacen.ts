// Una transacción por operación para que dos pestañas no se pisen. Los datos y las fotos se quedan en el origen.
import type { Lote, Medio, Visita } from '../../admin/src/datos/tipos.ts';

export type FotoDemo = Omit<Medio, 'url'> & { imagen: Blob };
export type EstadoDemo = {
  secuencia: number;
  reinicio: number;
  revisionMapa: number;
  revisionMedios: number;
  lotes: Record<string, Lote>;
  exportaciones: Record<string, Record<string, number>>;
  fotos: FotoDemo[];
  visitas: Visita[];
};

export function estadoInicial(): EstadoDemo {
  return { secuencia: 0, reinicio: 0, revisionMapa: 0, revisionMedios: 0, lotes: {}, exportaciones: {}, fotos: [], visitas: [] };
}

export interface AlmacenDemo {
  leer(): Promise<EstadoDemo>;
  guardar<T>(editar: (estado: EstadoDemo) => T): Promise<T>;
}

const NOMBRE = 'plano-vivo-demo-navegador';
let conexion: Promise<IDBDatabase> | undefined;
let canal: BroadcastChannel | undefined;

function abrir(): Promise<IDBDatabase> {
  conexion ??= new Promise<IDBDatabase>((resolver, rechazar) => {
    const solicitud = indexedDB.open(NOMBRE, 1);
    solicitud.onupgradeneeded = () => solicitud.result.createObjectStore('demo');
    solicitud.onsuccess = () => resolver(solicitud.result);
    solicitud.onerror = () => rechazar(solicitud.error);
  }).catch(() => {
    conexion = undefined;
    throw new Error('El navegador no permite abrir el almacenamiento de la demo.');
  });
  return conexion;
}

function avisos(): BroadcastChannel | undefined {
  if (typeof BroadcastChannel !== 'undefined') canal ??= new BroadcastChannel(NOMBRE);
  return canal;
}

export function alCambiarDemo(recargar: () => void): void {
  avisos()?.addEventListener('message', recargar);
}

async function usar<T>(editar: (estado: EstadoDemo) => T, escribir: boolean): Promise<T> {
  const db = await abrir();
  return new Promise((resolver, rechazar) => {
    const tx = db.transaction('demo', escribir ? 'readwrite' : 'readonly');
    const tabla = tx.objectStore('demo');
    const pedido = tabla.get('estado');
    let resultado: T;
    tx.oncomplete = () => resolver(resultado);
    tx.onabort = () => rechazar(new Error('No se pudo guardar la demo en este navegador. Puede que falte espacio.'));
    pedido.onsuccess = () => {
      const estado: EstadoDemo = pedido.result ?? estadoInicial();
      try {
        resultado = editar(estado);
        if (escribir) tabla.put(estado, 'estado');
      } catch (error) {
        rechazar(error);
        tx.abort();
      }
    };
  });
}

export const almacenDemo: AlmacenDemo = {
  leer: () => usar(estado => estado, false),
  async guardar(editar) {
    const resultado = await usar(editar, true);
    avisos()?.postMessage('cambio');
    return resultado;
  },
};

/** Una URL de objeto pertenece al documento. Cada pestaña genera sus propias URLs para las fotos guardadas. */
export class UrlsFotos {
  private urls = new Map<number, string>();

  url(foto: FotoDemo): string {
    let url = this.urls.get(foto.id);
    if (!url) {
      url = URL.createObjectURL(foto.imagen);
      this.urls.set(foto.id, url);
    }
    return url;
  }

  retirarAusentes(fotos: FotoDemo[]): void {
    const ids = new Set(fotos.map(foto => foto.id));
    for (const [id, url] of this.urls) {
      if (ids.has(id)) continue;
      URL.revokeObjectURL(url);
      this.urls.delete(id);
    }
  }
}
