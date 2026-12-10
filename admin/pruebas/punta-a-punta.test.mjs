// De punta a punta, sin navegador: levanta la demo (Postgres 17 + funciones del borde + emulador de Supabase),
// y con la MISMA clase de datos que usa el panel (DatosSupabase) entra, cambia estado y precio, importa un
// Excel (válido, con error y con conflicto), sube imágenes y agenda una visita; luego comprueba que
// /api/mapa y /api/medios lo reflejan. Corre con `npm run prueba -w admin`.
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { iniciarDemo, CLAVE_ANON_LOCAL } from '../../demo/servidor/iniciar.mjs';
import { USUARIO_DEMO } from '../../demo/servidor/postgres.mjs';
import { DatosSupabase } from '../src/datos/supabase.ts';
import { ErrorDatos } from '../src/datos/tipos.ts';
import { escribirXlsx, filasDePlantilla } from '../src/excel/escribir-xlsx.ts';
import { marcas, validarArchivo } from '../src/excel/importar.ts';

const PROYECTO = 'brisas-de-arenisca';
// WebP de 1 × 1 px (sin pérdida), hecho a mano para la prueba.
const WEBP = Buffer.from('UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==', 'base64');

let demo;
let datos;
const mensajes = [];

before(async () => {
  demo = await iniciarDemo({ puerto: 0, construir: false, registro: m => mensajes.push(m) });
  datos = new DatosSupabase({ url: `${demo.url}/supabase`, publico: '/supabase', claveAnon: CLAVE_ANON_LOCAL });
});
after(async () => { await demo?.apagar(); });

async function mapa(etag) {
  const r = await fetch(`${demo.url}/api/mapa/${PROYECTO}`, { headers: etag ? { 'if-none-match': etag } : {} });
  return { estado: r.status, etag: r.headers.get('etag'), cuerpo: r.status === 200 ? await r.json() : null };
}
async function medios() {
  const r = await fetch(`${demo.url}/api/medios/${PROYECTO}`);
  assert.equal(r.status, 200);
  return r.json();
}
const precioVisible = (m, estado) => m.campos[estado].includes('precio_contado');

test('entrar: clave mala se rechaza; la buena da los proyectos del usuario', async () => {
  await assert.rejects(datos.entrar(USUARIO_DEMO.correo, 'otra'), e => e instanceof ErrorDatos && /incorrectos/.test(e.message));
  const sesion = await datos.entrar(USUARIO_DEMO.correo, USUARIO_DEMO.clave);
  assert.equal(sesion.usuario.correo, USUARIO_DEMO.correo);
  const proyectos = await datos.proyectos();
  assert.ok(proyectos.some(p => p.proyecto === PROYECTO), JSON.stringify(proyectos));
});

test('cambiar estado y precio desde el panel: /api/mapa lo refleja y cambia su ETag; revisión vieja = conflicto', async () => {
  const lotes = await datos.lotes(PROYECTO);
  assert.ok(lotes.length > 0);
  const antes = await mapa();
  assert.equal(antes.estado, 200);
  assert.equal((await mapa(antes.etag)).estado, 304);
  const lote = lotes.find(l => l.estado === 'disponible' && antes.cuerpo.lotes[l.codigo]);
  assert.ok(lote, 'hace falta un lote disponible publicado');

  const uno = await datos.guardarLote(PROYECTO, lote.codigo, lote.revision, { estado: 'separado', precio_contado: 51234.5 });
  assert.equal(uno.conflicto, false);
  assert.equal(uno.vigente.estado, 'separado');
  const despues = await mapa(antes.etag);
  assert.equal(despues.estado, 200, 'el ETag viejo ya no vale');
  assert.equal(despues.cuerpo.lotes[lote.codigo][0], 'separado');
  assert.ok(despues.cuerpo.revision > antes.cuerpo.revision);
  assert.equal(despues.cuerpo.lotes[lote.codigo][2], precioVisible(despues.cuerpo, 'separado') ? 51234.5 : null);

  const dos = await datos.guardarLote(PROYECTO, lote.codigo, uno.vigente.revision, { estado: 'disponible', precio_contado: 52000 });
  assert.equal(dos.conflicto, false);
  const final = await mapa();
  assert.equal(final.cuerpo.lotes[lote.codigo][0], 'disponible');
  assert.equal(final.cuerpo.lotes[lote.codigo][2], precioVisible(final.cuerpo, 'disponible') ? 52000 : null);

  // Otra persona guardó antes: la base no aplica el cambio y devuelve lo vigente.
  const viejo = await datos.guardarLote(PROYECTO, lote.codigo, lote.revision, { estado: 'vendido' });
  assert.equal(viejo.conflicto, true);
  assert.equal(viejo.vigente.estado, 'disponible');
  assert.equal(viejo.vigente.precio_contado, 52000);
  assert.equal((await mapa(final.etag)).estado, 304, 'un conflicto no publica nada');

  await assert.rejects(datos.guardarLote(PROYECTO, lote.codigo, dos.vigente.revision, { precio_contado: -5 }), ErrorDatos);
});

test('Excel: plantilla descargada → vista previa → confirmar; con error no se manda; re-subir la vieja = conflicto', async () => {
  const exportacion = await datos.exportar(PROYECTO);
  const filas = filasDePlantilla(exportacion);
  const [titulos] = filas;
  const publicado = (await mapa()).cuerpo;
  const elegibles = filas.slice(1).filter(f => f[1] !== 'Vendido' && publicado.lotes[f[0]]);
  assert.ok(elegibles.length >= 2);
  const [a, b] = elegibles;
  const nuevaA = [...a];
  nuevaA[1] = 'Vendido';
  const nuevaB = [...b];
  nuevaB[1] = 'Disponible';
  nuevaB[3] = '61000,50';
  const archivo = await escribirXlsx([titulos, nuevaA, nuevaB]);
  const catalogo = new Set((await datos.lotes(PROYECTO)).map(l => l.codigo));

  // Con un error: el validador lo frena antes de la base.
  const conError = [...nuevaB];
  conError[1] = 'Vendio';
  const malo = await validarArchivo('malo.xlsx', await escribirXlsx([titulos, nuevaA, conError]), PROYECTO, catalogo);
  assert.equal(malo.datos, null);
  assert.deepEqual(malo.diagnosticos.map(d => [d.codigo, d.fila, d.columna]), [['ESTADO_INVALIDO', 3, 'Estado']]);

  const { datos: carga, diagnosticos } = await validarArchivo('lotes.xlsx', archivo, PROYECTO, catalogo);
  assert.deepEqual(diagnosticos, []);
  const vista = await datos.importar(carga, true);
  assert.equal(vista.solo_revisar, true);
  assert.deepEqual(vista.cambios.map(c => c.codigo).sort(), [a[0], b[0]].sort());
  assert.ok(marcas(vista.cambios.find(c => c.codigo === a[0])).includes('vendido'));
  assert.equal((await mapa()).cuerpo.lotes[a[0]][0], publicado.lotes[a[0]][0], 'la vista previa no cambia nada');

  const aplicado = await datos.importar(carga, false, vista.cambios);
  assert.equal(aplicado.cambios.length, 2);
  assert.ok(aplicado.importacion_id > 0);
  const ahora = (await mapa()).cuerpo;
  assert.equal(ahora.lotes[a[0]][0], 'vendido');
  assert.equal(ahora.lotes[b[0]][0], 'disponible');
  assert.equal(ahora.lotes[b[0]][2], precioVisible(ahora, 'disponible') ? 61000.5 : null);
  assert.ok(ahora.revision > publicado.revision);

  // El mismo archivo otra vez: esos lotes cambiaron después de la descarga.
  const otraVez = await datos.importar(carga, true);
  assert.ok(otraVez.cambios.every(c => c.conflicto) || otraVez.cambios.length === 0);
  const mezcla = [...nuevaA];
  mezcla[1] = 'Separado';
  const { datos: cargaVieja } = await validarArchivo('viejo.xlsx', await escribirXlsx([titulos, mezcla]), PROYECTO, catalogo);
  const conflicto = await datos.importar(cargaVieja, true);
  assert.equal(conflicto.cambios[0].conflicto, true);
  await assert.rejects(datos.importar(cargaVieja, false, conflicto.cambios), /conflicto/i);
});

test('imágenes: subir (solo WebP y con sesión), registrar y quitar; /api/medios lo refleja', async () => {
  const lote = (await datos.lotes(PROYECTO))[0].codigo;
  const antes = await medios();
  const url = await datos.subirImagen(PROYECTO, 'prueba-lote.webp', new Blob([WEBP], { type: 'image/webp' }));
  assert.equal(url, `/supabase/storage/v1/object/public/medios/${PROYECTO}/prueba-lote.webp`);
  const archivo = await fetch(demo.url + url);
  assert.equal(archivo.status, 200);
  assert.equal(archivo.headers.get('content-type'), 'image/webp');
  assert.deepEqual(Buffer.from(await archivo.arrayBuffer()), WEBP);
  await assert.rejects(datos.subirImagen(PROYECTO, 'prueba-lote.webp', new Blob([WEBP], { type: 'image/webp' })), e => e.estado === 409);
  await assert.rejects(datos.subirImagen(PROYECTO, 'otra.webp', new Blob(['<svg/>'], { type: 'image/webp' })), e => e.estado === 415);

  const enLote = await datos.registrarMedio(PROYECTO, 'lote', lote, url, 'Vista del lote', 1, 1);
  const enLugar = await datos.registrarMedio(PROYECTO, 'lugar', 'plaza', url, 'Plaza al atardecer', 1, 1);
  const galeria = await datos.registrarMedio(PROYECTO, 'proyecto', null, url, 'Galería', 1, 1);
  await assert.rejects(datos.registrarMedio(PROYECTO, 'proyecto', null, 'https://otro-sitio.test/x.webp', '', 1, 1), ErrorDatos);
  await assert.rejects(datos.registrarMedio(PROYECTO, 'lote', 'S9-Z-9', url, '', 1, 1), /no existe/);

  const despues = await medios();
  assert.ok(despues.revision > antes.revision);
  assert.equal(despues.lotes[lote][0].url, url);
  assert.equal(despues.lugares.plaza.url, url);
  assert.equal(despues.lugares.plaza.titulo, 'Plaza al atardecer');
  assert.equal(despues.proyecto[0].titulo, 'Galería');
  assert.equal((await datos.medios(PROYECTO)).length, 3);

  assert.equal(await datos.quitarMedio(PROYECTO, enLote.id), true);
  assert.equal(await datos.quitarMedio(PROYECTO, enLugar.id), true);
  const final = await medios();
  assert.equal(final.lotes[lote], undefined);
  assert.notEqual(final.lugares.plaza?.url, url);
  assert.equal((await fetch(demo.url + url)).status, 200);
  assert.equal(await datos.quitarMedio(PROYECTO, galeria.id), true);
  assert.equal((await fetch(demo.url + url)).status, 404);
});

test('visitas: la web agenda (POST /api/visitas) y el panel la lista; el público no puede leerlas', async () => {
  const lote = Object.keys((await mapa()).cuerpo.lotes)[0];
  const fecha = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
  const pedir = cuerpo => fetch(`${demo.url}/api/visitas`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
  const ok = await pedir({ proyecto: PROYECTO, lote, nombre: 'Rosa Quispe', contacto: 'rosa@ejemplo.test', fecha, mensaje: 'Sábado en la mañana' });
  assert.equal(ok.status, 201);
  const { id } = await ok.json();
  assert.ok(id > 0);
  const malo = await pedir({ proyecto: PROYECTO, lote: 'S9-Z-9', nombre: 'Rosa', contacto: 'rosa@ejemplo.test', fecha });
  assert.equal(malo.status, 400);
  assert.equal((await pedir({ proyecto: 'no-existe', nombre: 'Rosa', contacto: 'rosa@ejemplo.test', fecha })).status, 400);
  assert.equal((await fetch(`${demo.url}/api/visitas`)).status, 405);

  const lista = await datos.visitas(PROYECTO);
  assert.ok(lista.some(v => v.id === id && v.lote === lote && v.fecha === fecha && v.nombre === 'Rosa Quispe'));

  const anonimo = new DatosSupabase({ url: `${demo.url}/supabase`, claveAnon: CLAVE_ANON_LOCAL });
  await assert.rejects(anonimo.visitas(PROYECTO), e => e.estado === 401);
  await assert.rejects(anonimo.guardarLote(PROYECTO, lote, 0, { estado: 'vendido' }), e => e.estado === 401);
  const sinClave = await fetch(`${demo.url}/supabase/rest/v1/lotes`);
  assert.equal(sinClave.status, 401);
});

test('solicitudes de visita simultáneas reciben el mismo id en Postgres 17', async () => {
  const fecha = new Date(Date.now() + 86400_000).toISOString().slice(0, 10);
  const cuerpo = { proyecto: PROYECTO, lote: null, nombre: 'Ejemplo', contacto: 'grupo@example.test', fecha };
  const ids = await Promise.all(Array.from({ length: 8 }, async () => {
    const respuesta = await fetch(demo.url + '/api/visitas', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo) });
    assert.equal(respuesta.status, 201);
    return (await respuesta.json()).id;
  }));
  assert.equal(new Set(ids).size, 1);
  assert.equal((await datos.visitas(PROYECTO)).filter(v => v.contacto === cuerpo.contacto).length, 1);
});

test('rutas: 404 de proyecto desconocido, la página mínima y salir', async () => {
  assert.equal((await fetch(`${demo.url}/api/mapa/no-existe`)).status, 404);
  assert.equal((await fetch(`${demo.url}/api/medios/no-existe`)).status, 404);
  assert.equal((await fetch(`${demo.url}/api/otra`)).status, 404);
  const minima = await fetch(`${demo.url}/minima/`);
  assert.equal(minima.status, 200);
  assert.match(await minima.text(), /planoVivo/);
  await datos.salir();
  await assert.rejects(datos.registrarMedio(PROYECTO, 'proyecto', null, '/x.webp', '', 1, 1), e => e.estado === 401);
});

test('apagar una segunda demo conserva los archivos y el servidor de la primera', async t => {
  const archivo = join(demo.base.temporal, 'testigo');
  await writeFile(archivo, 'primera');
  const segunda = await iniciarDemo({ puerto: 0, construir: false, registro: () => {} });
  t.after(() => segunda.apagar());
  assert.notEqual(demo.base.temporal, segunda.base.temporal);
  await segunda.apagar();
  await assert.rejects(stat(segunda.base.temporal), { code: 'ENOENT' });
  assert.equal(await readFile(archivo, 'utf8'), 'primera');
  assert.equal((await mapa()).estado, 200);
});
