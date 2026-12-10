// Subir fotos del proyecto, de un lote o de un lugar (achicadas a WebP en el navegador) y quitarlas.
import type { Contexto } from '../contexto.ts';
import type { Destino, Medio } from '../datos/tipos.ts';
import { paginar } from '../paginacion.ts';
import { aviso, h } from '../dom.ts';
import { achicarAWebp, nombreArchivo, type ImagenLista } from '../imagenes.ts';

/** Los lugares del plano (plan.md): cada uno tiene una foto en la web. */
const LUGARES: [string, string][] = [
  ['portico', 'Pórtico de ingreso'], ['plaza', 'Plaza central'], ['parque-los-ficus', 'Parque Los Ficus'],
  ['parque-las-jacarandas', 'Parque Las Jacarandas'], ['club', 'Club'], ['mirador', 'Mirador'],
];
const NOMBRE_DESTINO: Record<Destino, string> = { proyecto: 'Galería del proyecto', lote: 'Lote', lugar: 'Lugar' };

export function vistaImagenes(ctx: Contexto): HTMLElement {
  const mensajes = h('div', { class: 'mensajes', id: 'mensajes-imagen' });
  const galeria = h('ul', { class: 'galeria', 'aria-live': 'polite' });
  const vistaPrevia = h('div', { class: 'vista-previa' });
  let lista: ImagenLista | null = null;

  const destino = h('select', { id: 'destino', name: 'destino' },
    (Object.keys(NOMBRE_DESTINO) as Destino[]).map(d => h('option', { value: d }, NOMBRE_DESTINO[d])));
  const codigos = h('datalist', { id: 'codigos-lote' }, ctx.lotes.map(l => h('option', { value: l.codigo })));
  const lote = h('input', { id: 'clave-lote', list: 'codigos-lote', placeholder: 'S1-A-7', autocomplete: 'off', 'aria-label': 'Código de lote' });
  const lugar = h('select', { id: 'clave-lugar', 'aria-label': 'Lugar' }, LUGARES.map(([id, nombre]) => h('option', { value: id }, nombre)));
  const campoLote = h('label', { class: 'campo', for: 'clave-lote', hidden: true }, 'Código del lote', lote, codigos);
  const campoLugar = h('label', { class: 'campo', for: 'clave-lugar', hidden: true }, 'Lugar', lugar);
  const titulo = h('input', { id: 'titulo-imagen', maxlength: 120, placeholder: 'Ej.: Vista del parque al atardecer' });
  const archivo = h('input', { type: 'file', id: 'archivo-imagen', accept: 'image/*' });
  const subir = h('button', { type: 'submit', class: 'boton boton-principal', id: 'subir-imagen', disabled: true }, 'Subir imagen');

  destino.addEventListener('change', () => {
    campoLote.hidden = destino.value !== 'lote';
    campoLugar.hidden = destino.value !== 'lugar';
  });

  archivo.addEventListener('change', async () => {
    const elegido = archivo.files?.[0];
    lista = null;
    subir.disabled = true;
    vistaPrevia.replaceChildren();
    if (!elegido) return;
    aviso(mensajes, 'info', 'Preparando la imagen…');
    try {
      lista = await achicarAWebp(elegido);
      const url = URL.createObjectURL(lista.blob);
      vistaPrevia.replaceChildren(
        h('img', { src: url, alt: 'Vista previa', width: lista.ancho, height: lista.alto, onload: () => URL.revokeObjectURL(url) }),
        h('p', { class: 'nota-chica' }, `${lista.ancho} × ${lista.alto} px · ${Math.round(lista.blob.size / 1024)} KB en WebP (original: ${Math.round(elegido.size / 1024)} KB)`),
      );
      mensajes.replaceChildren();
      subir.disabled = false;
    } catch (error) {
      aviso(mensajes, 'error', error instanceof Error ? error.message : 'No se pudo preparar la imagen.');
    }
  });

  const paginas = paginar(galeria, tarjeta, 'Todavía no subiste imágenes. La web usa las fotos de fábrica.');

  async function pintarGaleria() {
    try {
      const medios = await ctx.datos.medios(ctx.proyecto.proyecto);
      paginas.mostrar(medios);
    } catch (error) {
      ctx.fallar(error, mensajes);
    }
  }

  function tarjeta(m: Medio): HTMLElement {
    const nombreLugar = LUGARES.find(([id]) => id === m.clave)?.[1];
    const quitar = h('button', { type: 'button', class: 'boton boton-chico' }, 'Quitar');
    quitar.addEventListener('click', async () => {
      if (!confirm('¿Quitar esta imagen de la web?')) return;
      quitar.disabled = true;
      try {
        await ctx.datos.quitarMedio(ctx.proyecto.proyecto, m.id);
        ctx.avisar('Imagen quitada de la web.');
        await pintarGaleria();
      } catch (error) {
        ctx.fallar(error, mensajes);
        quitar.disabled = false;
      }
    });
    return h('li', { class: 'tarjeta-medio' },
      h('img', { src: m.url, alt: m.titulo || 'Imagen subida', loading: 'lazy', width: m.ancho ?? 320, height: m.alto ?? 200 }),
      h('div', {},
        h('strong', {}, m.destino === 'proyecto' ? 'Galería' : m.destino === 'lote' ? `Lote ${m.clave}` : nombreLugar ?? m.clave),
        m.titulo ? h('p', {}, m.titulo) : null,
        quitar,
      ),
    );
  }

  const formulario = h('form', { class: 'formulario-imagen' },
    h('label', { class: 'campo', for: 'destino' }, '¿Dónde va?', destino),
    campoLote,
    campoLugar,
    h('label', { class: 'campo', for: 'titulo-imagen' }, 'Título (opcional)', titulo),
    h('label', { class: 'boton subir', for: 'archivo-imagen' }, 'Elegir foto'),
    archivo,
    vistaPrevia,
    mensajes,
    h('div', { class: 'acciones' }, subir),
  );
  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    if (!lista) return;
    const tipo = destino.value as Destino;
    const clave = tipo === 'lote' ? lote.value.trim().toUpperCase() : tipo === 'lugar' ? lugar.value : null;
    if (tipo === 'lote' && !ctx.lotes.some(l => l.codigo === clave)) {
      aviso(mensajes, 'error', 'Escribe un código de lote del proyecto (por ejemplo, S1-A-7).');
      return;
    }
    subir.disabled = true;
    subir.textContent = 'Subiendo…';
    try {
      const url = await ctx.datos.subirImagen(ctx.proyecto.proyecto, nombreArchivo(tipo, clave), lista.blob);
      await ctx.datos.registrarMedio(ctx.proyecto.proyecto, tipo, clave, url, titulo.value.trim(), lista.ancho, lista.alto);
      aviso(mensajes, 'ok', 'Imagen subida. La web la muestra en segundos.');
      ctx.avisar('Imagen subida.');
      formulario.reset();
      campoLote.hidden = true;
      campoLugar.hidden = true;
      vistaPrevia.replaceChildren();
      lista = null;
      await pintarGaleria();
    } catch (error) {
      ctx.fallar(error, mensajes);
      subir.disabled = false;
    } finally {
      subir.textContent = 'Subir imagen';
    }
  });
  void pintarGaleria();

  return h('section', { class: 'vista vista-imagenes', 'aria-labelledby': 'titulo-imagenes' },
    h('div', { class: 'vista-cabecera' },
      h('h2', { id: 'titulo-imagenes' }, 'Imágenes'),
      h('p', { class: 'nota-chica' }, 'Fotos de la galería, de un lote o de un lugar. Se achican en tu equipo antes de subir (WebP, máx. 1600 px).'),
    ),
    formulario,
    h('h3', {}, 'Subidas'),
    galeria, paginas.controles,
  );
}
