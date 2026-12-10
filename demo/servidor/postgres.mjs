// El Postgres 17 embebido de la demo: el mismo de las pruebas de db/ (binarios fijos de embedded-postgres),
// con la imitación de Supabase de db/apoyo/postgres17.mjs, la migración db/esquema.sql y el añadido
// borde/sql/medios-y-visitas.sql. Todo en .tmp/demo/ (disco, no /tmp); `apagar()` lo detiene y lo borra.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { baseConMigracion, claveDelPublicador } from '../../db/apoyo/postgres17.mjs';

const RAIZ = fileURLToPath(new URL('../../', import.meta.url));
const DIR_DEMO = join(RAIZ, '.tmp', 'demo');
const ANADIDO = join(RAIZ, 'borde', 'sql', 'medios-y-visitas.sql');
const SEMILLA_REAL = join(RAIZ, 'demo', 'semilla');
const SEMILLA_MINIMA = fileURLToPath(new URL('./semilla-minima.json', import.meta.url));

/** Usuario ficticio, solo para la demo local (el emulador de Auth vive en supabase-local.mjs). */
export const USUARIO_DEMO = {
  id: '00000000-0000-4000-8000-00000000a001',
  correo: 'asesora@arenisca.demo',
  clave: 'brisas-demo',
};

// Como en db/apoyo: bigint y numeric llegan como número de JS.
const tipos = {
  getTypeParser(oid, formato) {
    if (oid === 20 || oid === 1700) return valor => Number(valor);
    if (oid === 1082) return valor => valor; // date: 'AAAA-MM-DD', como lo devuelve PostgREST (sin zona horaria)
    return pg.types.getTypeParser(oid, formato);
  },
};

function puertoLibre() {
  return new Promise((resolve, reject) => {
    const servidor = createServer();
    servidor.unref();
    servidor.on('error', reject);
    servidor.listen(0, '127.0.0.1', () => {
      const { port } = servidor.address();
      servidor.close(() => resolve(port));
    });
  });
}

export async function crearTemporal() {
  await mkdir(DIR_DEMO, { recursive: true });
  const ruta = await mkdtemp(join(DIR_DEMO, 'instancia-'));
  return { ruta, borrar: () => rm(ruta, { force: true, recursive: true }) };
}

// La biblioteca toma el directorio del archivo de initdb de TMPDIR, que es global al proceso.
let ultimoInit = Promise.resolve();
function inicializar(servidor, temporal) {
  const inicio = ultimoInit.then(async () => {
    const anterior = process.env.TMPDIR;
    process.env.TMPDIR = temporal;
    try { await servidor.initialise(); } finally {
      if (anterior === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = anterior;
    }
  });
  ultimoInit = inicio.catch(() => {});
  return inicio;
}

/** Levanta el cluster dentro de la carpeta exclusiva de esta instancia. */
async function levantarCluster(temporal, registro) {
  const port = await puertoLibre();
  const password = randomBytes(18).toString('base64url');
  const servidor = new EmbeddedPostgres({
    databaseDir: join(temporal, 'datos'),
    port,
    user: 'postgres',
    password,
    authMethod: 'scram-sha-256',
    persistent: false,
    initdbFlags: ['--encoding=UTF8', '--locale=C', '--no-sync'],
    postgresFlags: [
      '-c', 'listen_addresses=127.0.0.1',
      '-c', 'unix_socket_directories=',
      '-c', 'fsync=off',
      '-c', 'synchronous_commit=off',
      '-c', 'full_page_writes=off',
      '-c', 'shared_buffers=32MB',
      '-c', 'max_connections=40',
      '-c', 'timezone=UTC',
    ],
    onLog: () => {},
    onError: mensaje => registro(`postgres: ${mensaje}`),
  });
  const abiertos = new Set();
  let apagado = false;
  async function apagar() {
    if (apagado) return;
    apagado = true;
    await Promise.allSettled([...abiertos].map(c => c.end()));
    try { await servidor.stop(); } catch { /* ya estaba detenido */ }
  }
  try {
    await inicializar(servidor, temporal);
    await servidor.start();
  } catch (error) {
    await apagar();
    throw new Error('No se pudo levantar Postgres 17', { cause: error });
  }
  async function conectar({ user = 'postgres', password: secreto = password, database = 'postgres' } = {}) {
    const cliente = new pg.Client({ host: '127.0.0.1', port, user, password: secreto, database, types: tipos });
    cliente.on('error', error => { if (!apagado) registro(`pg: ${error.message}`); });
    await cliente.connect();
    abiertos.add(cliente);
    const end = cliente.end.bind(cliente);
    cliente.end = async () => { abiertos.delete(cliente); await end(); };
    return cliente;
  }
  return { port, conectar, apagar };
}

/** Un grupo chico de conexiones; cada uso tiene la suya (las transacciones no se mezclan). */
async function grupo(conectar, cantidad) {
  const libres = [];
  const esperando = [];
  for (let i = 0; i < cantidad; i++) libres.push(await conectar());
  return {
    async usar(fn) {
      const cliente = libres.pop() ?? await new Promise(resolve => esperando.push(resolve));
      try {
        return await fn(cliente);
      } finally {
        const siguiente = esperando.shift();
        if (siguiente) siguiente(cliente); else libres.push(cliente);
      }
    },
  };
}

async function cargarJson(db, semilla) {
  const { sectores = [], lotes = [] } = semilla;
  // La pieza datos escribe el proyecto plano ({ proyecto: 'slug', nombre, campos }); se aceptan las dos formas.
  const proyecto = typeof semilla.proyecto === 'string'
    ? { proyecto: semilla.proyecto, nombre: semilla.nombre, campos: semilla.campos }
    : semilla.proyecto;
  await db.query('insert into public.proyectos (proyecto, nombre, campos) values ($1, $2, coalesce($3::jsonb, $4::jsonb))', [
    proyecto.proyecto, proyecto.nombre, proyecto.campos ? JSON.stringify(proyecto.campos) : null,
    '{"disponible":["estado"],"separado":["estado"],"vendido":["estado"]}',
  ]);
  for (const s of sectores) {
    await db.query('insert into public.sectores (proyecto, sector, aprobado) values ($1, $2, $3)', [proyecto.proyecto, s.sector, s.aprobado ?? true]);
  }
  // Una sola sentencia: la revisión del proyecto sube una vez.
  await db.query(`insert into public.lotes (proyecto, sector, manzana, lote, estado, area_m2, precio_contado, planes, nota)
    select $1, x.sector, x.manzana, x.lote, coalesce(x.estado, 'disponible')::public.estado_lote, x.area_m2, x.precio_contado,
      coalesce(x.planes, '[]'), x.nota
    from jsonb_to_recordset($2::jsonb) as x(sector text, manzana text, lote text, estado text, area_m2 numeric,
      precio_contado numeric, planes jsonb, nota text)`, [proyecto.proyecto, JSON.stringify(lotes)]);
}

/**
 * La semilla: `demo/semilla/` (de la pieza datos) si existe; si no, la mínima de esta carpeta.
 * Acepta archivos `.sql` (se ejecutan en orden de nombre, como superusuario) o `.json` con
 * `{ proyecto: { proyecto, nombre, campos }, sectores: [{ sector, aprobado }], lotes: [{ sector, manzana, lote,
 * estado, area_m2, precio_contado, planes, nota }] }`.
 */
async function sembrar(db, ruta, registro) {
  let archivos = [];
  if (ruta && existsSync(ruta)) {
    const nombres = (await readdir(ruta)).filter(n => /\.(sql|json)$/.test(n)).sort();
    // La pieza datos escribe la misma semilla en .sql y .json: si están las dos, se carga solo el .sql.
    archivos = nombres.filter(n => !(n.endsWith('.json') && nombres.includes(n.replace(/\.json$/, '.sql')))).map(n => join(ruta, n));
  }
  if (!archivos.length) {
    registro(`Sin semilla en ${ruta ?? '(ninguna)'}: uso la mínima de demo/servidor (80 lotes).`);
    archivos = [SEMILLA_MINIMA];
  }
  for (const archivo of archivos) {
    const texto = await readFile(archivo, 'utf8');
    if (archivo.endsWith('.sql')) await db.query(texto);
    else await cargarJson(db, JSON.parse(texto));
    registro(`Semilla cargada: ${archivo.slice(RAIZ.length)}`);
  }
}

/**
 * Postgres listo para la demo. Devuelve:
 * - `db`: superusuario en la base `plano` (solo para preparar y para las pruebas);
 * - `api`: grupo de conexiones del rol `authenticator` (como PostgREST: cambia a anon/authenticated por petición);
 * - `publicador`: la conexión del Worker (solo puede ejecutar mapa_publico y medios_publicos);
 * - `apagar()`.
 */
export async function levantarBase({ semilla = SEMILLA_REAL, registro = console.log } = {}) {
  const temporal = await crearTemporal();
  let cluster;
  async function apagar() {
    try { await cluster?.apagar(); } finally { await temporal.borrar(); }
  }
  try {
    cluster = await levantarCluster(temporal.ruta, registro);
    const { db, conectarApi } = await baseConMigracion(cluster);
    await db.query('set role propietario');
    await db.query("set plano.origen_medios = '/supabase'");
    await db.query(await readFile(ANADIDO, 'utf8'));
    await db.query('reset role');
    await sembrar(db, semilla, registro);
    await db.query('insert into auth.users (id) values ($1) on conflict do nothing', [USUARIO_DEMO.id]);
    await db.query(`insert into public.editores_proyecto (usuario, proyecto)
      select $1, proyecto from public.proyectos on conflict do nothing`, [USUARIO_DEMO.id]);
    const clave = await claveDelPublicador(db);
    const publicador = await cluster.conectar({ user: 'publicador', password: clave, database: 'plano' });
    const api = await grupo(conectarApi, 6);
    return { db, api, publicador, temporal: temporal.ruta, apagar };
  } catch (error) {
    await apagar();
    throw error;
  }
}
