// Un Postgres 17 real para las pruebas de db/ (binarios fijos del paquete embedded-postgres).
// Cada archivo de pruebas levanta su propio servidor en un puerto local libre, con los datos en
// .tmp/ (en la raíz, ignorado por git) y lo apaga y borra al terminar, también si algo falla.
// No usa sockets Unix (nada en /tmp) y solo escucha en 127.0.0.1.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR_BASE = fileURLToPath(new URL('../../.tmp/', import.meta.url));
export const MIGRACION = fileURLToPath(new URL('../esquema.sql', import.meta.url));

// Como PGlite: bigint y numeric llegan como número de JS (los importes tienen tope de 13 cifras enteras).
const tipos = {
  getTypeParser(oid, formato) {
    if (oid === 20 || oid === 1700) return valor => Number(valor);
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

const clave = () => randomBytes(18).toString('base64url');

/** Levanta un Postgres 17 vacío. Devuelve cómo conectarse y `apagar()`. */
export async function levantarPostgres17() {
  await mkdir(DIR_BASE, { recursive: true });
  const port = await puertoLibre();
  const temporal = await mkdtemp(join(DIR_BASE, 'cluster-'));
  const datos = join(temporal, 'datos');
  const password = clave();
  const servidor = new EmbeddedPostgres({
    databaseDir: datos,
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
      '-c', 'shared_buffers=16MB',
      '-c', 'max_connections=30',
      '-c', 'timezone=UTC',
    ],
    onLog: () => {},
    onError: error => console.error(error),
  });
  const abiertos = new Set();
  let apagado = false;
  async function apagar() {
    if (apagado) return;
    apagado = true;
    await Promise.allSettled([...abiertos].map(c => c.end()));
    try { await servidor.stop(); } finally { await rm(temporal, { recursive: true, force: true }); }
  }
  try {
    // embedded-postgres usa os.tmpdir() para el archivo efímero de initdb.
    const tmpPrevio = process.env.TMPDIR;
    process.env.TMPDIR = temporal;
    try { await servidor.initialise(); }
    finally {
      if (tmpPrevio === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = tmpPrevio;
    }
    await servidor.start();
  } catch (error) {
    await apagar();
    throw new Error('No se pudo levantar Postgres 17 de prueba', { cause: error });
  }

  /** Un cliente de `pg` (conexión TCP real). Se cierra solo al apagar. */
  async function conectar({ user = 'postgres', password: secreto = password, database = 'postgres' } = {}) {
    const cliente = new pg.Client({ host: '127.0.0.1', port, user, password: secreto, database, types: tipos });
    cliente.on('error', error => { if (!apagado) console.error(error); });
    await cliente.connect();
    abiertos.add(cliente);
    const end = cliente.end.bind(cliente);
    cliente.end = async () => { abiertos.delete(cliente); await end(); };
    return cliente;
  }
  return { port, conectar, apagar };
}

/**
 * Crea una base que imita lo que Supabase trae antes de nuestra migración y aplica `esquema.sql`
 * como un propietario SIN superusuario (como el rol `postgres` de Supabase: CREATEROLE y BYPASSRLS).
 * Devuelve un cliente superusuario conectado a esa base (para cambiar de rol en las pruebas).
 */
export async function baseConMigracion(srv) {
  const su = await srv.conectar();
  const claveDueno = clave();
  const claveApi = clave();
  await su.query(`
    create role anon nologin noinherit;
    create role authenticated nologin noinherit;
    create role service_role nologin noinherit bypassrls;
    create role authenticator login noinherit password ${su.escapeLiteral(claveApi)};
    grant anon, authenticated, service_role to authenticator;
    create role propietario login createrole bypassrls password ${su.escapeLiteral(claveDueno)};
  `);
  await su.query(`create database plano owner propietario`);
  await su.end();
  const db = await srv.conectar({ database: 'plano' });
  await db.query(`
    create schema auth;
    create table auth.users (id uuid primary key);
    -- La definición de Supabase: el sub del JWT, por GUC suelto o dentro de request.jwt.claims.
    create function auth.uid() returns uuid language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''),
        (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub'))::uuid
    $$;
    grant usage on schema auth to anon, authenticated, service_role, propietario;
    grant select, references on auth.users to propietario;
    grant usage on schema public to anon, authenticated, service_role;
    -- Supabase concede por defecto todo lo nuevo de public a los roles de su API: la migración lo revoca.
    alter default privileges for role propietario in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges for role propietario in schema public grant all on functions to anon, authenticated, service_role;
    alter default privileges for role propietario in schema public grant all on sequences to anon, authenticated, service_role;
  `);
  const dueno = await srv.conectar({ user: 'propietario', password: claveDueno, database: 'plano' });
  try {
    await dueno.query(await readFile(MIGRACION, 'utf8'));
  } finally {
    await dueno.end();
  }
  return {
    db,
    conectarApi: () => srv.conectar({user:'authenticator',password:claveApi,database:'plano'}),
  };
}

/** Pone contraseña al publicador (en Supabase se hace a mano) y devuelve la clave. */
export async function claveDelPublicador(db) {
  const secreto = clave();
  await db.query(`alter role publicador password ${db.escapeLiteral(secreto)}`);
  return secreto;
}
