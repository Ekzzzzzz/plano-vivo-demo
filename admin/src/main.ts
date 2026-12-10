// El panel: entrar, elegir proyecto y moverse entre Lotes, Excel, Imágenes y Visitas.
import './estilos.css';
import type { Contexto } from './contexto.ts';
import { DatosSupabase } from './datos/supabase.ts';
import { ErrorDatos, type Datos, type Proyecto, type Sesion } from './datos/tipos.ts';
import { aviso, h } from './dom.ts';
import { vistaImagenes } from './vistas/imagenes.ts';
import { vistaImportar } from './vistas/importar.ts';
import { vistaLotes } from './vistas/lotes.ts';
import { vistaVisitas } from './vistas/visitas.ts';

// La marca la pone la pieza marca en src/marca/ (copia de web/src/marca/). Si todavía no está, el panel usa
// los valores de respaldo de estilos.css.
import.meta.glob('./marca/*.css', { eager: true });
const logos = import.meta.glob<string>('./marca/logo.svg', { eager: true, query: '?url', import: 'default' });
const LOGO = Object.values(logos)[0];

// Configuración: sin variables, apunta al emulador local de la demo. Para Supabase: VITE_SUPABASE_URL y
// VITE_SUPABASE_ANON_KEY al construir (ver admin/README.md).
const URL_SUPABASE = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const MODO_PAGES = import.meta.env.MODE === 'pages';
const MODO_LOCAL = !MODO_PAGES && !URL_SUPABASE;
const moduloNavegador = MODO_PAGES ? await import('./datos/navegador.ts') : null;
const navegador = MODO_PAGES ? new moduloNavegador!.DatosNavegador() : null;
const usuarioDemo = moduloNavegador?.USUARIO_NAVEGADOR;
const datos: Datos = MODO_PAGES ? navegador! : new DatosSupabase({
  url: URL_SUPABASE ?? '/supabase',
  claveAnon: (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? 'clave-anon-local-de-la-demo',
});
const CLAVE_SESION = MODO_PAGES ? 'plano-vivo-panel-demo-navegador' : 'plano-vivo-panel-sesion';
const AVISO_NAVEGADOR = 'Los cambios, las imágenes y las visitas de esta demo se guardan solo en este navegador.';
const app = document.getElementById('app')!;
const avisos = h('div', { class: 'tostada', role: 'status', 'aria-live': 'polite' });
document.body.append(avisos);

function avisar(texto: string, tipo: 'ok' | 'error' = 'ok') {
  avisos.textContent = texto;
  avisos.className = `tostada visible tostada-${tipo}`;
  clearTimeout(Number(avisos.dataset.temporizador));
  avisos.dataset.temporizador = String(setTimeout(() => avisos.classList.remove('visible'), 4000));
}

function guardarSesion(sesion: Sesion | null) {
  try {
    if (sesion) sessionStorage.setItem(CLAVE_SESION, JSON.stringify(sesion));
    else sessionStorage.removeItem(CLAVE_SESION);
  } catch { /* navegación privada: la sesión dura lo que la pestaña */ }
}

function leerSesion(): Sesion | null {
  try {
    const texto = sessionStorage.getItem(CLAVE_SESION);
    return texto ? JSON.parse(texto) as Sesion : null;
  } catch {
    return null;
  }
}

function marca() {
  return h('div', { class: 'marca' },
    LOGO ? h('img', { src: LOGO, alt: '', class: 'logo', width: 40, height: 40 }) : h('span', { class: 'logo logo-texto', 'aria-hidden': 'true' }, 'A'),
    h('span', {}, h('strong', {}, 'Arenisca Inmobiliaria'), h('small', {}, 'Panel de ventas')),
  );
}

function pantallaEntrar(mensaje?: string) {
  const correoDemo = MODO_PAGES ? usuarioDemo!.correo : MODO_LOCAL ? 'asesora@arenisca.demo' : '';
  const correo = h('input', { type: 'email', id: 'correo', name: 'correo', autocomplete: 'username', required: true, value: correoDemo });
  const clave = h('input', { type: 'password', id: 'clave', name: 'clave', autocomplete: 'current-password', required: true });
  const mensajes = h('div', { class: 'mensajes' });
  const boton = h('button', { type: 'submit', class: 'boton boton-principal', id: 'entrar' }, 'Entrar');
  const formulario = h('form', { class: 'tarjeta-entrar' },
    marca(),
    h('h1', {}, 'Entra para actualizar tus lotes'),
    h('label', { class: 'campo', for: 'correo' }, 'Correo', correo),
    h('label', { class: 'campo', for: 'clave' }, 'Clave', clave),
    mensajes,
    boton,
    MODO_PAGES ? h('p', { class: 'nota-chica demo-local' },
      AVISO_NAVEGADOR, ' Usuario: ', h('code', {}, usuarioDemo!.correo), ' · clave: ', h('code', {}, usuarioDemo!.clave)) : null,
    MODO_LOCAL ? h('p', { class: 'nota-chica demo-local' },
      'Demo local con datos ficticios. Usuario: ', h('code', {}, 'asesora@arenisca.demo'), ' · clave: ', h('code', {}, 'brisas-demo')) : null,
  );
  if (mensaje) aviso(mensajes, 'error', mensaje);
  formulario.addEventListener('submit', async evento => {
    evento.preventDefault();
    boton.disabled = true;
    boton.textContent = 'Entrando…';
    try {
      const sesion = await datos.entrar(correo.value, clave.value);
      guardarSesion(sesion);
      await abrirPanel();
    } catch (error) {
      aviso(mensajes, 'error', error instanceof Error ? error.message : 'No se pudo entrar.');
      boton.disabled = false;
      boton.textContent = 'Entrar';
    }
  });
  app.replaceChildren(h('main', { class: 'pantalla-entrar' }, formulario));
  (correoDemo ? clave : correo).focus();
}

function sesionVencida(error: unknown): boolean {
  return error instanceof ErrorDatos && error.estado === 401;
}

const PESTANAS = [
  ['lotes', 'Lotes', vistaLotes],
  ['excel', 'Excel', vistaImportar],
  ['imagenes', 'Imágenes', vistaImagenes],
  ['visitas', 'Visitas', vistaVisitas],
] as const;

async function abrirPanel() {
  app.replaceChildren(h('main', { class: 'cargando' }, h('p', {}, 'Cargando lotes…')));
  let proyectos: Proyecto[];
  let lotes: Awaited<ReturnType<typeof datos.lotes>> = [];
  try {
    proyectos = await datos.proyectos();
    if (proyectos.length) lotes = await datos.lotes(proyectos[0].proyecto);
  } catch (error) {
    guardarSesion(null);
    pantallaEntrar(error instanceof Error ? error.message : 'No se pudo cargar el panel.');
    return;
  }
  if (!proyectos.length) {
    app.replaceChildren(h('main', { class: 'pantalla-entrar' }, h('div', { class: 'tarjeta-entrar' }, marca(),
      h('p', {}, 'Tu usuario no tiene proyectos asignados. Pide acceso a quien administra el panel.'),
      h('button', { type: 'button', class: 'boton', onclick: salir }, 'Salir'))));
    return;
  }
  const proyecto = proyectos[0];
  const ctx: Contexto = {
    datos,
    proyecto,
    lotes,
    excelEjemplo: MODO_PAGES ? '/admin/ejemplos/demo-importacion-10-cambios.xlsx' : undefined,
    async recargarLotes() { ctx.lotes = await datos.lotes(proyecto.proyecto); },
    avisar,
    fallar(error, donde) {
      if (sesionVencida(error)) {
        guardarSesion(null);
        pantallaEntrar('Tu sesión venció. Vuelve a entrar.');
        return;
      }
      const texto = error instanceof Error ? error.message : 'Algo falló. Intenta de nuevo.';
      if (donde) aviso(donde, 'error', texto); else avisar(texto, 'error');
    },
  };

  const contenido = h('div', { class: 'contenido', id: 'contenido' });
  const pestanas = PESTANAS.map(([id, nombre]) => h('a', { href: `#${id}`, class: 'pestana', 'data-pestana': id }, nombre));
  function mostrar() {
    const actual = PESTANAS.find(([id]) => `#${id}` === location.hash) ?? PESTANAS[0];
    pestanas.forEach(p => p.setAttribute('aria-current', String(p.dataset.pestana === actual[0])));
    const vista = actual[2](ctx);
    contenido.replaceChildren(vista);
    if (MODO_PAGES) vista.before(h('p', { class: 'nota-chica', role: 'note', id: 'aviso-demo-navegador' }, AVISO_NAVEGADOR));
    document.title = `${actual[1]} · Panel · ${proyecto.nombre}`;
  }
  window.onhashchange = mostrar;

  const reiniciar = navegador ? h('button', { type: 'button', class: 'boton boton-chico', id: 'reiniciar-demo' }, 'Reiniciar demo') : null;
  reiniciar?.addEventListener('click', async () => {
    if (!confirm('¿Reiniciar la demo? Se borrarán los cambios, las imágenes y las visitas de este navegador.')) return;
    reiniciar.disabled = true;
    try {
      await navegador?.reiniciar();
      await ctx.recargarLotes();
      mostrar();
      avisar('Demo reiniciada.');
    } catch (error) {
      ctx.fallar(error);
    } finally {
      reiniciar.disabled = false;
    }
  });

  app.replaceChildren(
    h('header', { class: 'cabecera' },
      marca(),
      h('div', { class: 'cabecera-proyecto' }, h('strong', {}, proyecto.nombre), MODO_LOCAL ? h('span', { class: 'chip' }, 'Demo local') : null),
      h('div', { class: 'cabecera-acciones' },
        h('a', { href: '/', target: '_blank', rel: 'noopener', class: 'boton boton-chico' }, 'Ver la web'),
        reiniciar,
        h('button', { type: 'button', class: 'boton boton-chico', id: 'salir', onclick: salir }, 'Salir'),
      ),
    ),
    h('nav', { class: 'pestanas', 'aria-label': 'Secciones' }, pestanas),
    h('main', {}, contenido),
  );
  mostrar();
}

async function salir() {
  try { await datos.salir(); } catch { /* sin red: igual se cierra en este equipo */ }
  guardarSesion(null);
  window.onhashchange = null;
  pantallaEntrar();
}

const guardada = leerSesion();
if (guardada) {
  datos.retomar(guardada);
  void abrirPanel();
} else {
  pantallaEntrar();
}
