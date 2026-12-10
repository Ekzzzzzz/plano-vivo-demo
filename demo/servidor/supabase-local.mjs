// Emulador mínimo de Supabase SOLO para la demo local (como `supabase start`, pero sin Docker).
// Imita lo justo que usa el panel (admin/src/datos/supabase.ts), con las mismas rutas y formatos:
//   POST /auth/v1/token?grant_type=password · POST /auth/v1/logout · GET /auth/v1/user
//   POST /rest/v1/rpc/<función>            (RPC con argumentos con nombre, como PostgREST)
//   GET  /rest/v1/<tabla>?select=…&col=eq.…&order=col.asc   (lectura con RLS)
//   POST /storage/v1/object/medios/<proyecto>/<archivo>.webp · GET /storage/v1/object/public/medios/…
// Cada petición corre en su transacción con el rol `anon` o `authenticated` y `request.jwt.claims`, como
// PostgREST: los permisos, la RLS y las funciones de la base son los reales. No es un servidor de la
// arquitectura: en producción todo esto lo hace Supabase.
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { link, mkdir, readFile, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const RPC = {
  exportar_lotes: { p_proyecto: 'text' },
  importar_lotes: { documento: 'jsonb', solo_revisar: 'boolean', cambios_revisados: 'jsonb' },
  guardar_lote: { p_proyecto: 'text', p_codigo: 'text', p_revision: 'bigint', p_cambios: 'jsonb' },
  registrar_medio: { p_proyecto: 'text', p_destino: 'text', p_clave: 'text', p_url: 'text', p_titulo: 'text', p_ancho: 'integer', p_alto: 'integer' },
  preparar_baja_medio: { p_proyecto: 'text', p_id: 'bigint' },
  quitar_medio: { p_proyecto: 'text', p_id: 'bigint' },
  agendar_visita: { p_proyecto: 'text', p_lote: 'text', p_nombre: 'text', p_contacto: 'text', p_fecha: 'date', p_mensaje: 'text' },
};
const TABLAS = {
  proyectos: ['proyecto', 'nombre', 'campos', 'revision', 'publicado_en'],
  sectores: ['proyecto', 'sector', 'aprobado'],
  editores_proyecto: ['usuario', 'proyecto'],
  lotes: ['proyecto', 'sector', 'manzana', 'lote', 'codigo', 'estado', 'area_m2', 'precio_contado', 'planes', 'nota', 'revision'],
  medios: ['id', 'proyecto', 'destino', 'clave', 'url', 'titulo', 'ancho', 'alto', 'creado_en'],
  visitas: ['id', 'proyecto', 'lote', 'nombre', 'contacto', 'fecha', 'mensaje', 'creado_en'],
};
const BUCKET = 'medios';
const MAXIMO_IMAGEN = 5 * 1024 * 1024;
const SESION_MS = 8 * 3600_000;

function responder(estado, cuerpo, cabeceras = {}) {
  return new Response(cuerpo === undefined ? null : JSON.stringify(cuerpo), {
    status: estado,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cabeceras },
  });
}
const errorPg = (estado, code, message) => responder(estado, { code, message, details: null, hint: null });

function iguales(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function estadoHttp(codigo, autenticado) {
  if (codigo === '42501') return autenticado ? 403 : 401;
  if (codigo === '23505') return 409;
  if (/^(P0001|P0002|22|23|42883|42P01)/.test(codigo ?? '')) return 400;
  return 500;
}

/**
 * @param {{ api: { usar: Function }, usuarios: { id: string, correo: string, clave: string }[],
 *   claveAnon: string, dirMedios: string, registro?: Function }} opciones
 */
export function emuladorSupabase({ api, usuarios, claveAnon, dirMedios, registro = () => {} }) {
  const sesiones = new Map();

  function sesionDe(request) {
    const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token || iguales(token, claveAnon)) return { rol: 'anon' };
    const sesion = sesiones.get(token);
    if (!sesion || sesion.vence < Date.now()) return null;
    return { rol: 'authenticated', usuario: sesion.usuario };
  }

  async function comoRol(sesion, fn) {
    return api.usar(async cliente => {
      try {
        await cliente.query('begin');
        await cliente.query(`set local role ${sesion.rol === 'authenticated' ? 'authenticated' : 'anon'}`);
        const claims = sesion.usuario ? { sub: sesion.usuario.id, role: 'authenticated' } : { role: 'anon' };
        await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
        const resultado = await fn(cliente);
        await cliente.query('commit');
        return resultado;
      } catch (error) {
        await cliente.query('rollback').catch(() => {});
        throw error;
      }
    });
  }

  async function rpc(request, sesion, nombre) {
    const firma = RPC[nombre];
    if (!firma) return errorPg(404, 'PGRST202', `Could not find the function public.${nombre}`);
    let cuerpo;
    try { cuerpo = await request.json(); } catch { return errorPg(400, 'PGRST102', 'Empty or invalid json'); }
    if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) return errorPg(400, 'PGRST102', 'Invalid body');
    const argumentos = [];
    const valores = [];
    for (const [clave, valor] of Object.entries(cuerpo)) {
      const tipo = firma[clave];
      if (!tipo) return errorPg(404, 'PGRST202', `Could not find the function public.${nombre}(${Object.keys(cuerpo).join(', ')})`);
      valores.push(valor === null ? null : tipo === 'jsonb' ? JSON.stringify(valor) : String(valor));
      argumentos.push(`${clave} => $${valores.length}::${tipo}`);
    }
    try {
      const { rows: [fila] } = await comoRol(sesion, c => c.query(`select public.${nombre}(${argumentos.join(', ')}) as r`, valores));
      return responder(200, fila.r);
    } catch (error) {
      return errorPg(estadoHttp(error.code, sesion.rol === 'authenticated'), error.code ?? 'XX000', error.message);
    }
  }

  async function tabla(request, sesion, nombre) {
    const columnas = TABLAS[nombre];
    if (!columnas) return errorPg(404, '42P01', `relation "public.${nombre}" does not exist`);
    const url = new URL(request.url);
    const elegidas = (url.searchParams.get('select') ?? '*').split(',').map(s => s.trim()).filter(Boolean);
    const lista = elegidas.includes('*') ? columnas : elegidas;
    if (lista.some(c => !columnas.includes(c))) return errorPg(400, '42703', 'column does not exist');
    const condiciones = [];
    const valores = [];
    let orden = '';
    let limite = '';
    for (const [clave, valor] of url.searchParams) {
      if (clave === 'select') continue;
      if (clave === 'order') {
        const partes = valor.split(',').map(p => p.split('.'));
        if (partes.some(([c, d]) => !columnas.includes(c) || (d && d !== 'asc' && d !== 'desc'))) return errorPg(400, 'PGRST100', 'bad order');
        orden = ' order by ' + partes.map(([c, d]) => `"${c}" ${d === 'desc' ? 'desc' : 'asc'}`).join(', ');
      } else if (clave === 'limit') {
        if (!/^\d{1,5}$/.test(valor)) return errorPg(400, 'PGRST100', 'bad limit');
        limite = ` limit ${Math.min(Number(valor), 1000)}`;
      } else {
        const filtro = /^(eq|gt|lt)\.(.*)$/.exec(valor);
        if (!columnas.includes(clave) || !filtro) return errorPg(400, 'PGRST100', `filtro no admitido: ${clave}`);
        valores.push(filtro[2]);
        const operador = { eq: '=', gt: '>', lt: '<' }[filtro[1]];
        condiciones.push(`"${clave}" ${operador} $${valores.length}`);
      }
    }
    const sql = `select ${lista.map(c => `"${c}"`).join(', ')} from public."${nombre}"`
      + (condiciones.length ? ` where ${condiciones.join(' and ')}` : '') + orden + (limite || ' limit 1000');
    try {
      const { rows } = await comoRol(sesion, c => c.query(sql, valores));
      return responder(200, rows);
    } catch (error) {
      return errorPg(estadoHttp(error.code, sesion.rol === 'authenticated'), error.code ?? 'XX000', error.message);
    }
  }

  async function modificarObjeto(request, sesion, ruta) {
    if (sesion.rol !== 'authenticated') return responder(401, { statusCode: '403', error: 'Unauthorized', message: 'Entra con tu usuario' });
    const [proyecto, archivo, ...resto] = ruta.split('/');
    if (resto.length || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(proyecto ?? '') || !/^[A-Za-z0-9._-]{1,100}\.webp$/.test(archivo ?? '') || archivo.startsWith('.')) {
      return responder(400, { statusCode: '400', error: 'InvalidKey', message: 'Ruta inválida' });
    }
    const { rows: [permiso] } = await comoRol(sesion, c =>
      c.query('select exists (select 1 from public.editores_proyecto where proyecto = $1) as ok', [proyecto]));
    if (!permiso.ok) return responder(403, { statusCode: '403', error: 'Unauthorized', message: 'Sin permiso de edición en el proyecto' });
    const carpeta = join(dirMedios, proyecto);
    const destino = join(carpeta, archivo);
    if (request.method === 'DELETE') {
      try { await unlink(destino); } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      return responder(200, { message: 'Objeto borrado' });
    }
    if (!/^image\/webp$/i.test(request.headers.get('content-type') ?? '')) {
      return responder(415, { statusCode: '415', error: 'invalid_mime_type', message: 'Solo image/webp' });
    }
    const datos = new Uint8Array(await request.arrayBuffer());
    if (datos.length > MAXIMO_IMAGEN) return responder(413, { statusCode: '413', error: 'Payload too large', message: 'Máximo 5 MB' });
    const cabecera = Buffer.from(datos.subarray(0, 12)).toString('latin1');
    if (!(cabecera.startsWith('RIFF') && cabecera.slice(8, 12) === 'WEBP')) {
      return responder(415, { statusCode: '415', error: 'invalid_mime_type', message: 'El archivo no es WebP' });
    }
    await mkdir(carpeta, { recursive: true });
    const temporal = join(carpeta, '.' + randomUUID());
    try {
      if (request.method === 'PUT') await stat(destino);
      await writeFile(temporal, datos, { flag: 'wx' });
      if (request.method === 'PUT' || request.headers.get('x-upsert') === 'true') {
        await rename(temporal, destino);
      } else {
        // Publica el archivo completo solo si la clave sigue libre.
        await link(temporal, destino);
      }
    } catch (error) {
      if (error.code === 'ENOENT') return errorPg(404, 'NoSuchKey', 'El objeto no existe');
      if (error.code === 'EEXIST') return errorPg(409, 'Duplicate', 'El objeto ya existe');
      throw error;
    } finally {
      await rm(temporal, { force: true });
    }
    registro(`Imagen subida: ${proyecto}/${archivo} (${Math.round(datos.length / 1024)} KB)`);
    return responder(200, { Key: `${BUCKET}/${proyecto}/${archivo}`, Id: randomUUID() });
  }

  async function servirPublico(ruta) {
    const [proyecto, archivo, ...resto] = ruta.split('/');
    if (resto.length || !/^[a-z0-9-]+$/.test(proyecto ?? '') || !/^[A-Za-z0-9._-]+\.webp$/.test(archivo ?? '') || archivo.startsWith('.')) {
      return responder(400, { statusCode: '400', error: 'InvalidKey', message: 'Ruta inválida' });
    }
    try {
      const datos = await readFile(join(dirMedios, proyecto, archivo));
      return new Response(datos, { status: 200, headers: {
        'content-type': 'image/webp', 'cache-control': 'public, max-age=0, must-revalidate', 'x-content-type-options': 'nosniff',
      } });
    } catch {
      return responder(404, { statusCode: '404', error: 'not_found', message: 'Object not found' });
    }
  }

  async function entrar(request) {
    let cuerpo;
    try { cuerpo = await request.json(); } catch { cuerpo = {}; }
    const usuario = usuarios.find(u => iguales(u.correo, String(cuerpo?.email ?? '').trim().toLowerCase()));
    if (!usuario || !iguales(usuario.clave, String(cuerpo?.password ?? ''))) {
      return responder(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    const token = randomBytes(24).toString('base64url');
    sesiones.set(token, { usuario, vence: Date.now() + SESION_MS });
    registro(`Entró ${usuario.correo}`);
    return responder(200, {
      access_token: token, token_type: 'bearer', expires_in: SESION_MS / 1000,
      refresh_token: randomBytes(24).toString('base64url'),
      user: { id: usuario.id, email: usuario.correo, role: 'authenticated' },
    });
  }

  /** Atiende `request` si su ruta empieza con `prefijo`; si no, devuelve null. */
  return async function atender(request, prefijo = '/supabase') {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(prefijo + '/')) return null;
    const ruta = url.pathname.slice(prefijo.length);
    const metodo = request.method;

    const publico = /^\/storage\/v1\/object\/public\/medios\/(.+)$/.exec(ruta);
    if (publico && (metodo === 'GET' || metodo === 'HEAD')) return servirPublico(decodeURIComponent(publico[1]));

    if (!iguales(request.headers.get('apikey') ?? '', claveAnon)) {
      return responder(401, { message: 'No API key found in request', hint: 'No `apikey` request header or url param was found.' });
    }
    if (ruta === '/auth/v1/token' && metodo === 'POST') {
      if (url.searchParams.get('grant_type') !== 'password') return responder(400, { error_code: 'unsupported_grant_type', msg: 'Solo grant_type=password en local' });
      return entrar(request);
    }
    const sesion = sesionDe(request);
    if (!sesion) return responder(401, { code: 'PGRST301', message: 'JWT expired', details: null, hint: null });
    if (ruta === '/auth/v1/logout' && metodo === 'POST') {
      const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
      if (token) sesiones.delete(token);
      return new Response(null, { status: 204 });
    }
    if (ruta === '/auth/v1/user' && metodo === 'GET') {
      if (!sesion.usuario) return responder(401, { msg: 'Sin sesión' });
      return responder(200, { id: sesion.usuario.id, email: sesion.usuario.correo, role: 'authenticated' });
    }
    const funcion = /^\/rest\/v1\/rpc\/([a-z_]+)$/.exec(ruta);
    if (funcion && metodo === 'POST') return rpc(request, sesion, funcion[1]);
    const nombreTabla = /^\/rest\/v1\/([a-z_]+)$/.exec(ruta);
    if (nombreTabla && metodo === 'GET') return tabla(request, sesion, nombreTabla[1]);
    const objeto = new RegExp(`^/storage/v1/object/${BUCKET}/(.+)$`).exec(ruta);
    if (objeto && ['POST', 'PUT', 'DELETE'].includes(metodo)) return modificarObjeto(request, sesion, decodeURIComponent(objeto[1]));
    return responder(404, { message: 'Ruta no emulada en local' });
  };
}
