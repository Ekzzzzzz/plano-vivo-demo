// Del archivo elegido a la carga validada, y el resumen de la vista previa (lo que pide el plan §3.4:
// resaltar bajas de precio, pasos a Vendido, planes que desaparecen, reaperturas y conflictos).
import { leerCsv } from '../../../compartido/plantilla/leer-csv.ts';
import { validarTabla, type Diagnostico, type Fila } from '../../../compartido/plantilla/reglas.ts';
import { leerXlsx } from './leer-xlsx.ts';

export const MAXIMO_ARCHIVO = 10 * 1024 * 1024;

export type Plan = { meses: number; inicial: number | null; cuota: number | null };
export type Comercial = {
  estado: 'disponible' | 'separado' | 'vendido';
  area_m2: number;
  precio_contado: number | null;
  planes: Plan[];
  nota: string | null;
};
export type CambioImportacion = { fila: number; codigo: string; anterior: Comercial; nuevo: Comercial; conflicto: boolean };
export type Carga = NonNullable<ReturnType<typeof validarTabla>['datos']>;

function diagnostico(codigo: string, mensaje: string): Diagnostico {
  return { nivel: 'error', codigo, fila: null, columna: null, mensaje };
}

export async function leerArchivo(nombre: string, bytes: Uint8Array): Promise<{ filas: Fila[]; diagnosticos: Diagnostico[] }> {
  const extension = nombre.toLowerCase().match(/\.[^.]+$/)?.[0];
  if (extension !== '.xlsx' && extension !== '.csv') {
    return { filas: [], diagnosticos: [diagnostico('TIPO_ARCHIVO', 'Elige un archivo con extensión .xlsx o .csv.')] };
  }
  if (bytes.length > MAXIMO_ARCHIVO) {
    return { filas: [], diagnosticos: [diagnostico('ARCHIVO_LIMITE', 'El archivo supera 10 MiB. Divide la carga.')] };
  }
  return extension === '.csv' ? leerCsv(bytes) : leerXlsx(bytes);
}

/** Lee y valida con las reglas del plan. Con un solo error, `datos` es null y no se manda nada a la base. */
export async function validarArchivo(nombre: string, bytes: Uint8Array, proyecto: string, catalogo: ReadonlySet<string>) {
  const lectura = await leerArchivo(nombre, bytes);
  if (lectura.diagnosticos.length) return { datos: null, diagnosticos: lectura.diagnosticos };
  return validarTabla(lectura.filas, proyecto, catalogo);
}

export type Marca = 'conflicto' | 'vendido' | 'baja-precio' | 'sin-precio' | 'planes-quitados' | 'reabierto' | 'area';

/** Lo que merece atención en un cambio. */
export function marcas(cambio: CambioImportacion): Marca[] {
  const { anterior: a, nuevo: n } = cambio;
  const lista: Marca[] = [];
  if (cambio.conflicto) lista.push('conflicto');
  if (n.estado === 'vendido' && a.estado !== 'vendido') lista.push('vendido');
  if (a.estado !== 'disponible' && n.estado === 'disponible') lista.push('reabierto');
  if (a.precio_contado !== null && n.precio_contado !== null && n.precio_contado < a.precio_contado) lista.push('baja-precio');
  if (a.precio_contado !== null && n.precio_contado === null) lista.push('sin-precio');
  if (a.planes.some(p => !n.planes.some(q => q.meses === p.meses))) lista.push('planes-quitados');
  if (a.area_m2 !== n.area_m2) lista.push('area');
  return lista;
}

export function resumen(cambios: CambioImportacion[]) {
  const cuenta = (m: Marca) => cambios.filter(c => marcas(c).includes(m)).length;
  return {
    total: cambios.length,
    conflictos: cuenta('conflicto'),
    aVendido: cuenta('vendido'),
    reabiertos: cuenta('reabierto'),
    bajasPrecio: cuenta('baja-precio'),
    sinPrecio: cuenta('sin-precio'),
    planesQuitados: cuenta('planes-quitados'),
    areas: cuenta('area'),
  };
}
