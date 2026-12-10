// Muestra una página del catálogo cargado sin crear miles de elementos en el DOM.
import { h } from './dom.ts';

export function paginar<T>(lista: HTMLElement, fila: (dato: T) => HTMLElement, vacio: string) {
  const tamano = 100;
  let datos: T[] = [];
  let pagina = 0;
  const anterior = h('button', { type: 'button', class: 'boton boton-chico', onclick: () => { pagina--; pintar(); } }, 'Anterior');
  const siguiente = h('button', { type: 'button', class: 'boton boton-chico', onclick: () => { pagina++; pintar(); } }, 'Siguiente');
  const estado = h('span', { 'aria-live': 'polite' });
  const controles = h('nav', { class: 'acciones', 'aria-label': 'Páginas del catálogo' }, anterior, estado, siguiente);
  function pintar() {
    const paginas = Math.ceil(datos.length / tamano);
    pagina = Math.max(0, Math.min(pagina, paginas - 1));
    const desde = pagina * tamano;
    lista.replaceChildren(...datos.slice(desde, desde + tamano).map(fila));
    if (!datos.length) lista.append(h('li', { class: 'vacio' }, vacio));
    anterior.disabled = pagina === 0;
    siguiente.disabled = pagina + 1 >= paginas;
    estado.textContent = `Página ${pagina + 1} de ${paginas}`;
    controles.hidden = paginas < 2;
  }
  controles.hidden = true;
  return { controles, mostrar(nuevos: T[], desdeInicio = false) {
    datos = nuevos;
    if (desdeInicio) pagina = 0;
    pintar();
  } };
}
