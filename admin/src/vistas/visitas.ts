// Visitas agendadas desde la web pública (POST /api/visitas). Datos personales: solo los ve el equipo.
import type { Contexto } from '../contexto.ts';
import { paginar } from '../paginacion.ts';
import type { Visita } from '../datos/tipos.ts';
import { enFecha, h } from '../dom.ts';

export function vistaVisitas(ctx: Contexto): HTMLElement {
  const lista = h('ul', { class: 'lista-visitas', 'aria-live': 'polite' });
  const estado = h('p', { class: 'nota-chica' });
  const actualizar = h('button', { type: 'button', class: 'boton', id: 'actualizar-visitas' }, 'Actualizar');

  let hoy = '';
  const paginas = paginar<Visita>(lista, v => h('li', { class: v.fecha < hoy ? 'pasada' : '' },
    h('div', { class: 'visita-fecha' }, enFecha(v.fecha)),
    h('div', {},
      h('strong', {}, v.nombre),
      h('span', { class: 'visita-contacto' }, v.contacto),
      v.lote ? h('span', { class: 'chip' }, `Lote ${v.lote}`) : h('span', { class: 'chip' }, 'Proyecto'),
      v.mensaje ? h('p', {}, v.mensaje) : null,
      h('small', {}, `Pedida el ${enFecha(v.creado_en)}`),
    ),
  ), 'Todavía no hay visitas agendadas.');

  async function pintar() {
    actualizar.disabled = true;
    try {
      const visitas = await ctx.datos.visitas(ctx.proyecto.proyecto);
      hoy = new Date().toISOString().slice(0, 10);
      const proximas = visitas.filter(v => v.fecha >= hoy);
      estado.textContent = `${proximas.length} próximas · ${visitas.length} en total.`;
      paginas.mostrar(visitas);
    } catch (error) {
      ctx.fallar(error, estado);
    } finally {
      actualizar.disabled = false;
    }
  }
  actualizar.addEventListener('click', () => void pintar());
  void pintar();

  return h('section', { class: 'vista vista-visitas', 'aria-labelledby': 'titulo-visitas' },
    h('div', { class: 'vista-cabecera fila-titulo' },
      h('div', {}, h('h2', { id: 'titulo-visitas' }, 'Visitas agendadas'), estado),
      actualizar,
    ),
    lista, paginas.controles,
  );
}
