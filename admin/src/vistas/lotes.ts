// Lista, búsqueda y edición de lotes (estado, precio, cuotas y nota) con el control de revisión de guardar_lote.
import { nombreEtapa, type Contexto } from '../contexto.ts';
import type { Cambios, Estado, Lote, Plan } from '../datos/tipos.ts';
import { aviso, enNumero, enSoles, h, leerImporte, NOMBRE_ESTADO } from '../dom.ts';

const ESTADOS: Estado[] = ['disponible', 'separado', 'vendido'];
const PLAZOS = [12, 24, 36, 48];

function etiquetaEstado(estado: Estado) {
  return h('span', { class: `estado estado-${estado}` }, NOMBRE_ESTADO[estado]);
}

function normalizarBusqueda(texto: string): string {
  return texto.toUpperCase().replace(/\s+/g, '').replace(/^MZ/, '').replace(/LOTE/g, '-').replace(/-+/g, '-');
}

export function vistaLotes(ctx: Contexto): HTMLElement {
  const filtros = { texto: '', estado: '' as '' | Estado, sector: '' };
  const conteos = h('div', { class: 'conteos', role: 'group', 'aria-label': 'Filtrar por estado' });
  const lista = h('ul', { class: 'lista-lotes', 'aria-live': 'polite' });
  const pie = h('p', { class: 'nota-chica' });
  const sectores = [...new Set(ctx.lotes.map(l => l.sector))].sort();

  const buscador = h('input', {
    type: 'search', id: 'buscar-lote', placeholder: 'Buscar: S1-A-7, A-7 o 7', autocomplete: 'off', 'aria-label': 'Buscar lote',
    oninput: (e: Event) => { filtros.texto = (e.target as HTMLInputElement).value; pintar(); },
  });
  const selectorSector = h('select', {
    'aria-label': 'Etapa', onchange: (e: Event) => { filtros.sector = (e.target as HTMLSelectElement).value; pintar(); },
  }, h('option', { value: '' }, 'Todas las etapas'), sectores.map(s => h('option', { value: s }, nombreEtapa(s))));

  function coincide(lote: Lote): boolean {
    if (filtros.estado && lote.estado !== filtros.estado) return false;
    if (filtros.sector && lote.sector !== filtros.sector) return false;
    const buscado = normalizarBusqueda(filtros.texto);
    if (!buscado) return true;
    const codigo = lote.codigo.toUpperCase();
    return codigo.includes(buscado) || `${lote.manzana}-${lote.lote}` === buscado || lote.lote === buscado;
  }

  function pintar() {
    const base = ctx.lotes.filter(l => !filtros.sector || l.sector === filtros.sector);
    conteos.replaceChildren(
      ...([['', 'Todos', base.length], ...ESTADOS.map(e => [e, NOMBRE_ESTADO[e], base.filter(l => l.estado === e).length])] as [string, string, number][])
        .map(([estado, nombre, cantidad]) => h('button', {
          type: 'button', class: `conteo ${estado ? 'conteo-' + estado : ''}`, 'aria-pressed': String(filtros.estado === estado),
          onclick: () => { filtros.estado = estado as '' | Estado; pintar(); },
        }, h('strong', {}, cantidad), ' ', nombre)),
    );
    const visibles = ctx.lotes.filter(coincide);
    lista.replaceChildren(...visibles.slice(0, 300).map(lote => h('li', {},
      h('button', { type: 'button', class: 'fila-lote', 'data-codigo': lote.codigo, onclick: () => abrirEditor(ctx, lote.codigo, pintar) },
        h('span', { class: 'fila-codigo' }, h('strong', {}, lote.codigo), h('small', {}, `${nombreEtapa(lote.sector)} · Mz ${lote.manzana} · Lote ${lote.lote}`)),
        etiquetaEstado(lote.estado),
        h('span', { class: 'fila-dato' }, `${enNumero(lote.area_m2)} m²`),
        h('span', { class: 'fila-dato fila-precio' }, enSoles(lote.precio_contado)),
      ),
    )));
    if (!visibles.length) lista.append(h('li', { class: 'vacio' }, 'Ningún lote coincide con la búsqueda.'));
    pie.textContent = visibles.length > 300 ? `Se muestran 300 de ${visibles.length}. Afina la búsqueda.` : `${visibles.length} lotes.`;
  }
  pintar();

  return h('section', { class: 'vista vista-lotes', 'aria-labelledby': 'titulo-lotes' },
    h('div', { class: 'vista-cabecera' },
      h('h2', { id: 'titulo-lotes' }, 'Lotes'),
      h('p', { class: 'nota-chica' }, 'Toca un lote para cambiar su estado o su precio. La web pública lo muestra en segundos.'),
    ),
    conteos,
    h('div', { class: 'filtros' }, buscador, sectores.length > 1 ? selectorSector : null),
    lista,
    pie,
  );
}

function abrirEditor(ctx: Contexto, codigo: string, alGuardar: () => void) {
  let lote = ctx.lotes.find(l => l.codigo === codigo);
  if (!lote) return;
  const mensajes = h('div', { class: 'mensajes' });
  const estadoElegido = { valor: lote.estado };
  const botonesEstado = ESTADOS.map(e => h('label', { class: `opcion-estado opcion-${e}` },
    h('input', { type: 'radio', name: 'estado', value: e, checked: e === lote!.estado, onchange: () => { estadoElegido.valor = e; } }),
    h('span', {}, NOMBRE_ESTADO[e]),
  ));
  const precio = h('input', { id: 'precio', name: 'precio', inputmode: 'decimal', autocomplete: 'off', value: lote.precio_contado ?? '', placeholder: 'Vacío = a consultar' });
  const nota = h('textarea', { id: 'nota', name: 'nota', rows: 2, maxlength: 1000 }, lote.nota ?? '');
  const cuotas = PLAZOS.map(meses => {
    const plan = lote!.planes.find(p => p.meses === meses);
    return {
      meses,
      inicial: h('input', { inputmode: 'decimal', 'aria-label': `Inicial ${meses} meses`, value: plan?.inicial ?? '' }),
      cuota: h('input', { inputmode: 'decimal', 'aria-label': `Cuota ${meses} meses`, value: plan?.cuota ?? '' }),
    };
  });
  const titulo = h('h2', { id: 'titulo-editor' }, `Lote ${lote.codigo}`);
  const detalle = h('p', { class: 'nota-chica' });
  const pintarDetalle = () => {
    detalle.textContent = `${nombreEtapa(lote!.sector)} · Mz ${lote!.manzana} · Lote ${lote!.lote} · ${enNumero(lote!.area_m2)} m² · revisión ${lote!.revision}`;
  };
  pintarDetalle();
  const guardar = h('button', { type: 'submit', class: 'boton boton-principal', id: 'guardar-lote' }, 'Guardar');

  function leerFormulario(): Cambios | string {
    const cambios: Cambios = {};
    if (estadoElegido.valor !== lote!.estado) cambios.estado = estadoElegido.valor;
    const nuevoPrecio = leerImporte(precio.value);
    if (Number.isNaN(nuevoPrecio)) return 'Escribe el precio como 35000 o 35000,50 (sin S/, puntos de miles ni espacios).';
    if (nuevoPrecio !== lote!.precio_contado) cambios.precio_contado = nuevoPrecio;
    const planes: Plan[] = [];
    for (const c of cuotas) {
      const inicial = leerImporte(c.inicial.value);
      const cuota = leerImporte(c.cuota.value);
      if (Number.isNaN(inicial) || Number.isNaN(cuota)) return `Revisa los importes de ${c.meses} meses (ejemplo: 4500 o 4500,50).`;
      if (inicial !== null || cuota !== null) planes.push({ meses: c.meses, inicial, cuota });
    }
    if (JSON.stringify(planes) !== JSON.stringify(lote!.planes.map(p => ({ meses: p.meses, inicial: p.inicial, cuota: p.cuota })))) cambios.planes = planes;
    const textoNota = nota.value.trim() ? nota.value : null;
    if (textoNota !== (lote!.nota ?? null)) cambios.nota = textoNota;
    return cambios;
  }

  const formulario = h('form', { method: 'dialog', class: 'editor', 'aria-labelledby': 'titulo-editor' },
    h('div', { class: 'editor-cabecera' }, titulo, detalle),
    h('fieldset', { class: 'grupo-estado' }, h('legend', {}, 'Estado'), botonesEstado),
    h('label', { class: 'campo', for: 'precio' }, 'Precio al contado (S/)', precio),
    h('details', { class: 'cuotas', open: lote.planes.length > 0 },
      h('summary', {}, 'Cuotas'),
      h('table', {},
        h('thead', {}, h('tr', {}, h('th', {}, 'Plazo'), h('th', {}, 'Inicial (S/)'), h('th', {}, 'Cuota (S/)'))),
        h('tbody', {}, cuotas.map(c => h('tr', {}, h('th', { scope: 'row' }, `${c.meses} meses`), h('td', {}, c.inicial), h('td', {}, c.cuota)))),
      ),
      h('p', { class: 'nota-chica' }, 'Deja las dos casillas vacías para quitar ese plazo.'),
    ),
    h('label', { class: 'campo', for: 'nota' }, 'Nota interna (no sale en la web)', nota),
    mensajes,
    h('div', { class: 'acciones' },
      h('button', { type: 'button', class: 'boton', onclick: () => dialogo.close() }, 'Cerrar'),
      guardar,
    ),
  );
  const dialogo = h('dialog', { class: 'dialogo-lote' }, formulario);

  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    const cambios = leerFormulario();
    if (typeof cambios === 'string') { aviso(mensajes, 'error', cambios); return; }
    if (!Object.keys(cambios).length) { aviso(mensajes, 'info', 'No hay cambios que guardar.'); return; }
    guardar.disabled = true;
    guardar.textContent = 'Guardando…';
    try {
      const resultado = await ctx.datos.guardarLote(ctx.proyecto.proyecto, lote!.codigo, lote!.revision, cambios);
      const { vigente } = resultado;
      const actualizado: Lote = { ...lote!, estado: vigente.estado, area_m2: vigente.area_m2, precio_contado: vigente.precio_contado,
        planes: vigente.planes, nota: vigente.nota, revision: vigente.revision };
      ctx.lotes = ctx.lotes.map(l => l.codigo === actualizado.codigo ? actualizado : l);
      lote = actualizado;
      pintarDetalle();
      alGuardar();
      if (resultado.conflicto) {
        aviso(mensajes, 'error',
          h('strong', {}, 'Otra persona cambió este lote mientras lo editabas. '),
          `Ahora está ${NOMBRE_ESTADO[vigente.estado]}, con precio ${enSoles(vigente.precio_contado)}. `,
          'Tus cambios siguen en el formulario: revísalos y guarda otra vez.');
      } else {
        dialogo.close();
        ctx.avisar(`Lote ${actualizado.codigo} guardado. La web lo muestra en segundos.`);
      }
    } catch (error) {
      ctx.fallar(error, mensajes);
    } finally {
      guardar.disabled = false;
      guardar.textContent = 'Guardar';
    }
  });
  dialogo.addEventListener('close', () => dialogo.remove());
  document.body.append(dialogo);
  dialogo.showModal();
}
