// `npm run demo`: construye web y admin, levanta Postgres 17 embebido con la migración y la semilla, y sirve
// en http://localhost:8080 la web (/), el panel (/admin/) y las funciones del borde (/api/*), más el
// emulador local de Supabase (/supabase/*). Ctrl+C, una señal o un error lo apagan todo y borran la carpeta de esa instancia.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { levantarBase, USUARIO_DEMO } from './postgres.mjs';
import { emuladorSupabase } from './supabase-local.mjs';
import { fuenteLocal } from './fuente-local.mjs';
import { cargarFunciones } from './funciones.mjs';
import { servidorEstatico, servidorPanel } from './estaticos.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
/** La "clave anon" del emulador local. No es un secreto: en Supabase la clave anon también es pública. */
export const CLAVE_ANON_LOCAL = 'clave-anon-local-de-la-demo';
const MAXIMO_CUERPO = 6 * 1024 * 1024;

function construir(espacio, registro) {
  return new Promise((resolve, reject) => {
    registro(`Construyendo ${espacio}…`);
    const proceso = spawn('npm', ['run', 'build', '-w', espacio], { cwd: RAIZ, stdio: 'inherit' });
    proceso.on('error', reject);
    proceso.on('exit', codigo => codigo === 0 ? resolve() : reject(new Error(`Falló el build de ${espacio} (código ${codigo})`)));
  });
}

async function aPeticion(req, origen) {
  const cabeceras = new Headers();
  for (const [nombre, valor] of Object.entries(req.headers)) {
    if (Array.isArray(valor)) valor.forEach(v => cabeceras.append(nombre, v));
    else if (valor !== undefined) cabeceras.set(nombre, valor);
  }
  let cuerpo;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    // La Function limita la lectura a 4 KiB. Cancelar el iterador permite responder 413
    // antes de cerrar la conexión, sin que Node destruya el socket al dejar de leer.
    const url = new URL(req.url, origen);
    if (/^\/api\/visitas\/?$/.test(url.pathname)) {
      return new Request(url, { method: req.method, headers: cabeceras, duplex: 'half',
        body: req.iterator({ destroyOnReturn: false }) });
    }
    const partes = [];
    let total = 0;
    for await (const parte of req) {
      total += parte.length;
      if (total > MAXIMO_CUERPO) throw Object.assign(new Error('Cuerpo demasiado grande'), { estado: 413 });
      partes.push(parte);
    }
    cuerpo = Buffer.concat(partes);
  }
  return new Request(new URL(req.url, origen), { method: req.method, headers: cabeceras, body: cuerpo });
}

async function escribir(res, respuesta) {
  const cabeceras = {};
  respuesta.headers.forEach((valor, nombre) => { cabeceras[nombre] = valor; });
  res.writeHead(respuesta.status, cabeceras);
  res.end(respuesta.body ? Buffer.from(await respuesta.arrayBuffer()) : undefined);
}

/**
 * Levanta la demo y devuelve { url, apagar, base }. Las pruebas la usan con `construir: false` y `puerto: 0`.
 * @param {{ puerto?: number, construir?: boolean, semilla?: string, registro?: Function }} opciones
 */
export async function iniciarDemo({ puerto = 8080, construir: conBuild = true, semilla, registro = console.log } = {}) {
  if (conBuild) {
    await construir('web', registro);
    await construir('admin', registro);
  }
  const base = await levantarBase({ semilla, registro });
  let servidor;
  let apagado = false;
  async function apagar() {
    if (apagado) return;
    apagado = true;
    if (servidor) {
      servidor.closeAllConnections?.();
      await new Promise(resolve => servidor.close(() => resolve()));
    }
    await base.apagar();
  }
  try {
    const web = servidorEstatico(join(RAIZ, 'web', 'dist'));
    const admin = await servidorPanel(join(RAIZ, 'admin', 'dist'));
    const minima = servidorEstatico(fileURLToPath(new URL('./minima/', import.meta.url)), { prefijo: '/minima/' });
    const supabase = emuladorSupabase({
      api: base.api, usuarios: [USUARIO_DEMO], claveAnon: CLAVE_ANON_LOCAL, dirMedios: join(base.temporal, 'medios'), registro,
    });
    const atenderFuncion = await cargarFunciones(join(RAIZ, 'borde', 'functions'));
    const env = {
      FUENTE: fuenteLocal(base),
      ASSETS: { fetch: async entrada => (await web(new Request(entrada))) ?? new Response('No encontrado', { status: 404 }) },
    };

    servidor = createServer(async (req, res) => {
      try {
        const peticion = await aPeticion(req, `http://${req.headers.host ?? 'localhost'}`);
        const ruta = new URL(peticion.url).pathname;
        let respuesta;
        if (ruta.startsWith('/api/')) {
          respuesta = await atenderFuncion(peticion, env)
            ?? new Response(JSON.stringify({ error: 'NO_ENCONTRADO', mensaje: 'Ruta desconocida.' }), { status: 404, headers: { 'content-type': 'application/json; charset=utf-8' } });
        } else if (ruta.startsWith('/supabase/')) {
          respuesta = await supabase(peticion);
        } else if (ruta === '/admin') {
          respuesta = new Response(null, { status: 308, headers: { location: '/admin/' } });
        } else if (ruta.startsWith('/admin/')) {
          respuesta = await admin(peticion);
        } else if (ruta.startsWith('/minima/')) {
          respuesta = await minima(peticion);
        } else {
          respuesta = await web(peticion);
          if (!respuesta && peticion.headers.get('accept')?.includes('text/html')) {
            const pagina = await web(new Request(new URL('/404.html', peticion.url), peticion));
            if (pagina) respuesta = new Response(pagina.body, { status: 404, headers: pagina.headers });
          }
        }
        if (ruta.startsWith('/api/visitas') && respuesta?.status === 413) res.setHeader('connection', 'close');
        await escribir(res, respuesta ?? new Response('No encontrado', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } }));
      } catch (error) {
        registro(`Error en ${req.method} ${req.url}: ${error.message}`);
        if (!res.headersSent) res.writeHead(error.estado ?? 500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(error.estado ? error.message : 'Error interno');
      }
    });
    await new Promise((resolve, reject) => {
      servidor.once('error', reject);
      servidor.listen(puerto, '127.0.0.1', resolve);
    });
    const url = `http://localhost:${servidor.address().port}`;
    if (!existsSync(join(RAIZ, 'web', 'dist'))) registro('Aviso: falta web/dist (corre sin --sin-build para construirlo).');
    if (!existsSync(join(RAIZ, 'admin', 'dist'))) registro('Aviso: falta admin/dist (corre sin --sin-build para construirlo).');
    return { url, apagar, base };
  } catch (error) {
    await apagar();
    throw error;
  }
}

// ---------------------------------------------------------------- uso desde la terminal
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const valor = nombre => { const i = args.indexOf(nombre); return i === -1 ? undefined : args[i + 1]; };
  const registro = mensaje => console.log(`[demo] ${mensaje}`);
  let arranque;
  let demo;
  let saliendo = false;
  async function salir(codigo) {
    if (saliendo) return;
    saliendo = true;
    registro('Apagando Postgres y el servidor, y borrando los archivos de esta instancia…');
    try { await (await arranque)?.apagar(); } catch (error) { console.error(error); }
    process.exit(codigo);
  }
  process.on('SIGINT', () => salir(130));
  process.on('SIGTERM', () => salir(143));
  process.on('SIGHUP', () => salir(129));
  process.on('uncaughtException', error => { console.error(error); salir(1); });
  process.on('unhandledRejection', error => { console.error(error); salir(1); });
  try {
    arranque = iniciarDemo({
      puerto: Number(valor('--puerto') ?? 8080),
      construir: !args.includes('--sin-build'),
      semilla: valor('--semilla'),
      registro,
    });
    demo = await arranque;
    registro(`Lista en ${demo.url}`);
    registro(`  Web pública: ${demo.url}/`);
    registro(`  Panel:       ${demo.url}/admin/   (usuario ficticio, solo local: ${USUARIO_DEMO.correo} / ${USUARIO_DEMO.clave})`);
    registro(`  Funciones:   ${demo.url}/api/mapa/brisas-de-arenisca · /api/medios/brisas-de-arenisca · POST /api/visitas`);
    registro('Ctrl+C para apagar.');
  } catch (error) {
    console.error(error);
    await salir(1);
  }
}
