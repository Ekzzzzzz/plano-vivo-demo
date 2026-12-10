// Lista, búsqueda y edición de lotes (estado, precio, cuotas y nota) con el control de revisión de guardar_lote.
import { nombreEtapa, type Contexto } from '../contexto.ts';
import type { Cambios, Estado, Lote, Plan } from '../datos/tipos.ts';
import { paginar } from '../paginacion.ts';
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
    oninput: (e: Event) => { filtros.texto = (e.target as HTMLInputElement).value; pintar(true); },
  });
  const selectorSector = h('select', {
    'aria-label': 'Etapa', onchange: (e: Event) => { filtros.sector = (e.target as HTMLSelectElement).value; pintar(true); },
  }, h('option', { value: '' }, 'Todas las etapas'), sectores.map(s => h('option', { value: s }, nombreEtapa(s))));

  function coincide(lote: Lote): boolean {
    if (filtros.estado && lote.estado !== filtros.estado) return false;
    if (filtros.sector && lote.sector !== filtros.sector) return false;
    const buscado = normalizarBusqueda(filtros.texto);
    if (!buscado) return true;
    const codigo = lote.codigo.toUpperCase();
    return codigo.includes(buscado) || `${lote.manzana}-${lote.lote}` === buscado || lote.lote === buscado;
  }

  const paginas = paginar<Lote>(lista, lote => h('li', {},
    h('button', { type: 'button', class: 'fila-lote', 'data-codigo': lote.codigo, onclick: () => abrirEditor(ctx, lote.codigo, pintar) },
      h('span', { class: 'fila-codigo' }, h('strong', {}, lote.codigo), h('small', {}, `${nombreEtapa(lote.sector)} · Mz ${lote.manzana} · Lote ${lote.lote}`)),
      etiquetaEstado(lote.estado),
      h('span', { class: 'fila-dato' }, `${enNumero(lote.area_m2)} m²`),
      h('span', { class: 'fila-dato fila-precio' }, enSoles(lote.precio_contado)),
    ),
  ), 'Ningún lote coincide con la búsqueda.');

  function pintar(desdeInicio = false) {
    const base = ctx.lotes.filter(l => !filtros.sector || l.sector === filtros.sector);
    conteos.replaceChildren(
      ...([['', 'Todos', base.length], ...ESTADOS.map(e => [e, NOMBRE_ESTADO[e], base.filter(l => l.estado === e).length])] as [string, string, number][])
        .map(([estado, nombre, cantidad]) => h('button', {
          type: 'button', class: `conteo ${estado ? 'conteo-' + estado : ''}`, 'aria-pressed': String(filtros.estado === estado),
          onclick: () => { filtros.estado = estado as '' | Estado; pintar(true); },
        }, h('strong', {}, cantidad), ' ', nombre)),
    );
    const visibles = ctx.lotes.filter(coincide);
    paginas.mostrar(visibles, desdeInicio);
    pie.textContent = `${visibles.length} lotes.`;
  }
  pintar();

  return h('section', { class: 'vista vista-lotes', 'aria-labelledby': 'titulo-lotes' },
    h('div', { class: 'vista-cabecera' },
      h('h2', { id: 'titulo-lotes' }, 'Lotes'),
      h('p', { class: 'nota-chica' }, 'Toca un lote para cambiar su estado o su precio. La web pública lo muestra en segundos.'),
    ),
    conteos,
    h('div', { class: 'filtros' }, buscador, sectores.length > 1 ? selectorSector : null),
    lista, paginas.controles,
    pie,
  );
}

function abrirEditor(ctx: Contexto, codigo: string, alGuardar: () => void) {
  let lote = ctx.lotes.find(l => l.codigo === codigo);
  if (!lote) return;
  const mensajes = h('div', { class: 'mensajes' });

  const conflicto = h('div', { class: 'mensajes' });
  const botonesEstado = ESTADOS.map(e => h('label', { class: `opcion-estado opcion-${e}` },
    h('input', { type: 'radio', name: 'estado', value: e, checked: e === lote!.estado }),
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
    const estado = ESTADOS.find((_, i) => botonesEstado[i].querySelector('input')!.checked)!;
    if (estado !== lote!.estado) cambios.estado = estado;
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
    if (nota.value !== (lote!.nota ?? '') && textoNota !== (lote!.nota ?? null)) cambios.nota = textoNota;
    return cambios;
  }

  function mostrarConflicto(original: Lote, borrador: Lote, vigente: Lote) {
    const caja = aviso(conflicto, 'error', 'Otra persona cambió el lote. Revisa los valores vigentes antes de guardar.');
    function campo<T extends string | number | null>(nombre: string, antes: T, mio: T, actual: T, escribir: (v: T) => void) {
      if (antes === actual) {
        escribir(mio);
        return;
      }
      escribir(actual);
      const texto = (v: T) => v === null || v === '' ? '(vacío)' : String(v);
      const fila = h('div', {}, `${nombre} vigente: ${texto(actual)}.`);
      if (mio !== antes && mio !== actual) {
        const recuperar = h('button', { type: 'button', class: 'boton boton-chico', onclick: () => {
          escribir(mio);
          recuperar.disabled = true;
        } }, `Usar mi valor: ${texto(mio)}`);
        fila.append(` Antes: ${texto(antes)}. `, recuperar);
      }
      caja.append(fila);
    }
    campo('Estado', original.estado, borrador.estado, vigente.estado, e => {
      botonesEstado.forEach((b, i) => { b.querySelector('input')!.checked = ESTADOS[i] === e; });
    });
    campo('Precio', original.precio_contado, borrador.precio_contado, vigente.precio_contado,
      v => { precio.value = String(v ?? ''); });
    campo('Nota', original.nota ?? null, borrador.nota ?? null, vigente.nota ?? null, v => { nota.value = v ?? ''; });
    for (const c of cuotas) {
      for (const tipo of ['inicial', 'cuota'] as const) {
        const valor = (l: Lote) => l.planes.find(p => p.meses === c.meses)?.[tipo] ?? null;
        campo(`${tipo} a ${c.meses} meses`, valor(original), valor(borrador), valor(vigente),
          v => { c[tipo].value = String(v ?? ''); });
      }
    }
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
    conflicto, mensajes,
    h('div', { class: 'acciones' },
      h('button', { type: 'button', class: 'boton', onclick: () => dialogo.close() }, 'Cerrar'),
      guardar,
    ),
  );
  const dialogo = h('dialog', { class: 'dialogo-lote' }, formulario);

  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (guardar.disabled) return;
    const cambios = leerFormulario();
    if (typeof cambios === 'string') { aviso(mensajes, 'error', cambios); return; }
    if (!Object.keys(cambios).length) { aviso(mensajes, 'info', 'No hay cambios que guardar.'); return; }
    mensajes.replaceChildren();
    formulario.inert = true;
    guardar.disabled = true;
    guardar.textContent = 'Guardando…';
    try {
      const resultado = await ctx.datos.guardarLote(ctx.proyecto.proyecto, lote!.codigo, lote!.revision, cambios);
      const { vigente } = resultado;
      const actualizado: Lote = { ...lote!, estado: vigente.estado, area_m2: vigente.area_m2, precio_contado: vigente.precio_contado,
        planes: vigente.planes, nota: vigente.nota, revision: vigente.revision };
      ctx.lotes = ctx.lotes.map(l => l.codigo === actualizado.codigo ? actualizado : l);
      const original = lote!;
      lote = actualizado;
      pintarDetalle();
      alGuardar();
      if (resultado.conflicto) {
        mostrarConflicto(original, { ...original, ...cambios }, actualizado);
      } else {
        dialogo.close();
        ctx.avisar(`Lote ${actualizado.codigo} guardado. La web lo muestra en segundos.`);
      }
    } catch (error) {
      ctx.fallar(error, mensajes);
    } finally {
      formulario.inert = false;
      guardar.disabled = false;
      guardar.textContent = 'Guardar';
    }
  });
  dialogo.addEventListener('close', () => dialogo.remove());
  document.body.append(dialogo);
  dialogo.showModal();
}
