// Ayudas chicas para armar la interfaz sin framework. El texto siempre entra como texto (nunca como HTML).

type Hijo = Node | string | number | null | undefined | false;
type Atributos = Record<string, string | number | boolean | null | undefined | EventListener>;

export function h<K extends keyof HTMLElementTagNameMap>(etiqueta: K, atributos: Atributos = {}, ...hijos: (Hijo | Hijo[])[]): HTMLElementTagNameMap[K] {
  const elemento = document.createElement(etiqueta);
  for (const [clave, valor] of Object.entries(atributos)) {
    if (valor === null || valor === undefined || valor === false) continue;
    if (typeof valor === 'function') elemento.addEventListener(clave.replace(/^on/, ''), valor);
    else if (valor === true) elemento.setAttribute(clave, '');
    else elemento.setAttribute(clave, String(valor));
  }
  for (const hijo of hijos.flat()) {
    if (hijo === null || hijo === undefined || hijo === false) continue;
    elemento.append(hijo instanceof Node ? hijo : String(hijo));
  }
  return elemento;
}

const soles = new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN', maximumFractionDigits: 2 });
const numero = new Intl.NumberFormat('es-PE', { maximumFractionDigits: 2 });

export function enSoles(valor: number | null | undefined): string {
  return valor === null || valor === undefined ? 'A consultar' : soles.format(valor);
}

export function enNumero(valor: number | null | undefined): string {
  return valor === null || valor === undefined ? '—' : numero.format(valor);
}

export function enFecha(texto: string): string {
  const fecha = new Date(texto.length === 10 ? `${texto}T12:00:00` : texto);
  return Number.isNaN(fecha.getTime()) ? texto : fecha.toLocaleDateString('es-PE', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** "35000", "35000,50" o "35000.50" → número; "" → null; otra cosa → NaN. Las mismas reglas que la plantilla. */
export function leerImporte(texto: string): number | null {
  const limpio = texto.trim();
  if (!limpio) return null;
  const partes = /^(\d{1,13})(?:[.,](\d{1,2}))?$/.exec(limpio);
  return partes ? Number(`${partes[1]}.${partes[2] ?? '0'}`) : Number.NaN;
}

export const NOMBRE_ESTADO = { disponible: 'Disponible', separado: 'Separado', vendido: 'Vendido' } as const;

export function aviso(contenedor: HTMLElement, tipo: 'ok' | 'error' | 'info', ...contenido: Hijo[]): HTMLElement {
  const caja = h('div', { class: `aviso aviso-${tipo}`, role: tipo === 'error' ? 'alert' : 'status' }, ...contenido);
  contenedor.replaceChildren(caja);
  return caja;
}
