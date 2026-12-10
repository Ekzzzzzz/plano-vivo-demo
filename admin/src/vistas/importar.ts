// Excel: descargar la plantilla con los datos de hoy, subirla editada, ver la vista previa y confirmar.
import type { Contexto } from '../contexto.ts';
import type { CambioImportacion, Carga, Comercial } from '../datos/tipos.ts';
import { aviso, enNumero, enSoles, h, NOMBRE_ESTADO } from '../dom.ts';
import { plantillaDeExportacion } from '../excel/escribir-xlsx.ts';
import { marcas, resumen, validarArchivo, type Marca } from '../excel/importar.ts';

const TEXTO_MARCA: Record<Marca, string> = {
  conflicto: 'Cambiado por otra persona después de tu descarga',
  vendido: 'Pasa a Vendido',
  reabierto: 'Vuelve a Disponible',
  'baja-precio': 'Baja de precio',
  'sin-precio': 'Queda sin precio',
  'planes-quitados': 'Pierde cuotas',
  area: 'Cambia el área',
};

function hoy(): string {
  return new Date().toISOString().slice(0, 10);
}

function descargar(bytes: Uint8Array, nombre: string, tipo: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: tipo }));
  const enlace = h('a', { href: url, download: nombre });
  document.body.append(enlace);
  enlace.click();
  enlace.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function planesTexto(c: Comercial): string {
  if (!c.planes.length) return 'sin cuotas';
  return c.planes.map(p => `${p.meses}m: ${p.inicial === null ? '—' : enNumero(p.inicial)} + ${p.cuota === null ? '—' : enNumero(p.cuota)}`).join(' · ');
}

function diferencias(cambio: CambioImportacion): HTMLElement[] {
  const { anterior: a, nuevo: n } = cambio;
  const filas: HTMLElement[] = [];
  const fila = (campo: string, antes: string, despues: string) =>
    filas.push(h('div', { class: 'diferencia' }, h('span', { class: 'campo-nombre' }, campo), h('del', {}, antes), ' → ', h('ins', {}, despues)));
  if (a.estado !== n.estado) fila('Estado', NOMBRE_ESTADO[a.estado], NOMBRE_ESTADO[n.estado]);
  if (a.precio_contado !== n.precio_contado) fila('Precio', enSoles(a.precio_contado), enSoles(n.precio_contado));
  if (a.area_m2 !== n.area_m2) fila('Área', `${enNumero(a.area_m2)} m²`, `${enNumero(n.area_m2)} m²`);
  if (JSON.stringify(a.planes) !== JSON.stringify(n.planes)) fila('Cuotas', planesTexto(a), planesTexto(n));
  if ((a.nota ?? '') !== (n.nota ?? '')) fila('Nota', a.nota || '(vacía)', n.nota || '(vacía)');
  return filas;
}

export function vistaImportar(ctx: Contexto): HTMLElement {
  const zonaDescarga = h('div', { class: 'mensajes' });
  const zonaArchivo = h('div', { class: 'mensajes', id: 'resultado-importacion' });
  const entrada = h('input', { type: 'file', id: 'archivo-excel', accept: '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv' });

  const botonDescarga = h('button', { type: 'button', class: 'boton', id: 'descargar-plantilla' }, 'Descargar plantilla (.xlsx)');
  botonDescarga.addEventListener('click', async () => {
    botonDescarga.disabled = true;
    try {
      const exportacion = await ctx.datos.exportar(ctx.proyecto.proyecto);
      const bytes = await plantillaDeExportacion(exportacion);
      descargar(bytes, `${ctx.proyecto.proyecto}-lotes-${hoy()}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      aviso(zonaDescarga, 'ok', `Descargada con ${exportacion.filas.length} lotes. Edítala en Excel y súbela abajo.`);
    } catch (error) {
      ctx.fallar(error, zonaDescarga);
    } finally {
      botonDescarga.disabled = false;
    }
  });

  entrada.addEventListener('change', async () => {
    const archivo = entrada.files?.[0];
    if (!archivo) return;
    aviso(zonaArchivo, 'info', `Revisando ${archivo.name}…`);
    try {
      const bytes = new Uint8Array(await archivo.arrayBuffer());
      await ctx.recargarLotes();
      const catalogo = new Set(ctx.lotes.map(l => l.codigo));
      const { datos, diagnosticos } = await validarArchivo(archivo.name, bytes, ctx.proyecto.proyecto, catalogo);
      const errores = diagnosticos.filter(d => d.nivel === 'error');
      if (!datos || errores.length) {
        mostrarErrores(zonaArchivo, archivo.name, errores);
        return;
      }
      const vista = await ctx.datos.importar(datos, true);
      mostrarVistaPrevia(ctx, zonaArchivo, archivo.name, datos, vista.cambios, diagnosticos.filter(d => d.nivel === 'aviso'));
    } catch (error) {
      ctx.fallar(error, zonaArchivo);
    } finally {
      entrada.value = '';
    }
  });

  return h('section', { class: 'vista vista-importar', 'aria-labelledby': 'titulo-importar' },
    h('div', { class: 'vista-cabecera' },
      h('h2', { id: 'titulo-importar' }, 'Actualizar con Excel'),
      h('p', { class: 'nota-chica' }, 'Para cambiar muchos lotes a la vez. Nada se guarda hasta que confirmes la vista previa.'),
    ),
    h('ol', { class: 'pasos' },
      h('li', {}, h('h3', {}, 'Descarga la plantilla con los lotes de hoy'), botonDescarga, zonaDescarga,
        ctx.excelEjemplo ? h('p', { class: 'nota-chica' },
          h('a', { href: ctx.excelEjemplo, download: true }, 'Descargar Excel de ejemplo (10 cambios)')) : null),
      h('li', {},
        h('h3', {}, 'Súbela con tus cambios'),
        h('label', { class: 'boton boton-principal subir', for: 'archivo-excel' }, 'Elegir archivo .xlsx o .csv'),
        entrada,
        h('p', { class: 'nota-chica' }, 'Si hay un error, se rechaza el archivo entero y te decimos la fila y la columna.'),
      ),
      h('li', {}, h('h3', {}, 'Revisa y confirma'), zonaArchivo),
    ),
  );
}

function mostrarErrores(zona: HTMLElement, nombre: string, errores: { codigo: string; fila: number | null; columna: string | null; mensaje: string }[]) {
  zona.replaceChildren(
    h('div', { class: 'aviso aviso-error', role: 'alert' },
      h('strong', {}, `${nombre}: ${errores.length === 1 ? 'hay 1 error' : `hay ${errores.length} errores`}. `),
      'No se cambió nada. Corrige el archivo y vuelve a subirlo.'),
    h('table', { class: 'tabla errores' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Fila'), h('th', {}, 'Columna'), h('th', {}, 'Qué corregir'))),
      h('tbody', {}, errores.slice(0, 200).map(e => h('tr', {},
        h('td', {}, e.fila ?? '—'), h('td', {}, e.columna ?? '—'), h('td', {}, e.mensaje, ' ', h('code', {}, e.codigo)),
      ))),
    ),
  );
}

function mostrarVistaPrevia(ctx: Contexto, zona: HTMLElement, nombre: string, carga: Carga, cambios: CambioImportacion[],
  avisos: { mensaje: string; fila: number | null }[]) {
  const r = resumen(cambios);
  if (!r.total) {
    aviso(zona, 'info', `${nombre} no cambia ningún lote: todo coincide con lo que hay hoy.`);
    return;
  }
  const mensajes = h('div', { class: 'mensajes' });
  const confirmar = h('button', { type: 'button', class: 'boton boton-principal', id: 'confirmar-importacion', disabled: r.conflictos > 0 || avisos.length > 0 },
    `Aplicar ${r.total} ${r.total === 1 ? 'cambio' : 'cambios'}`);
  const casilla = avisos.length ? h('label', { class: 'confirmar-avisos' },
    h('input', { type: 'checkbox', onchange: (e: Event) => { confirmar.disabled = r.conflictos > 0 || !(e.target as HTMLInputElement).checked; } }),
    ` Revisé ${avisos.length === 1 ? 'el aviso' : `los ${avisos.length} avisos`} y quiero seguir.`) : null;

  const chips = ([
    ['vendido', r.aVendido], ['reabierto', r.reabiertos], ['baja-precio', r.bajasPrecio], ['sin-precio', r.sinPrecio],
    ['planes-quitados', r.planesQuitados], ['area', r.areas], ['conflicto', r.conflictos],
  ] as [Marca, number][]).filter(([, n]) => n > 0).map(([m, n]) => h('span', { class: `chip chip-${m}` }, `${TEXTO_MARCA[m]}: ${n}`));

  confirmar.addEventListener('click', async () => {
    confirmar.disabled = true;
    confirmar.textContent = 'Aplicando…';
    try {
      const final = await ctx.datos.importar(carga, false, cambios);
      await ctx.recargarLotes();
      aviso(zona, 'ok', h('strong', {}, `Listo: ${final.cambios.length} lotes actualizados`),
        ` (importación n.º ${final.importacion_id}). La web pública los muestra en segundos.`);
      ctx.avisar(`Importación aplicada: ${final.cambios.length} lotes.`);
    } catch (error) {
      ctx.fallar(error, mensajes);
      confirmar.textContent = `Aplicar ${r.total} cambios`;
    }
  });

  zona.replaceChildren(h('div', { class: 'vista-previa-importacion' },
    h('div', { class: 'aviso aviso-info', role: 'status' },
      h('strong', {}, `${nombre}: ${r.total} ${r.total === 1 ? 'lote cambia' : 'lotes cambian'}. `),
      `Proyecto ${ctx.proyecto.nombre}, ${carga.filas.length} filas leídas.`),
    chips.length ? h('div', { class: 'chips' }, chips) : null,
    r.conflictos ? h('div', { class: 'aviso aviso-error', role: 'alert' },
      'Alguien cambió algunos de estos lotes después de que descargaste el archivo. Descarga la plantilla de nuevo y repite tus cambios.') : null,
    avisos.length ? h('ul', { class: 'avisos' }, avisos.map(a => h('li', {}, a.fila ? `Fila ${a.fila}: ` : '', a.mensaje))) : null,
    h('ul', { class: 'lista-cambios' }, cambios.map(c => {
      const m = marcas(c);
      return h('li', { class: m.map(x => `marca-${x}`).join(' ') },
        h('div', { class: 'cambio-cabecera' }, h('strong', {}, c.codigo), h('small', {}, `fila ${c.fila}`),
          m.filter(x => x !== 'area').map(x => h('span', { class: `chip chip-${x}` }, TEXTO_MARCA[x]))),
        diferencias(c),
      );
    })),
    casilla,
    mensajes,
    h('div', { class: 'acciones' }, confirmar),
  ));
}
