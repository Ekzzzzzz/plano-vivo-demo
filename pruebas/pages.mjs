import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
import { before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DatosNavegador, USUARIO_NAVEGADOR } from '../admin/src/datos/navegador.ts';
import { validarArchivo } from '../admin/src/excel/importar.ts';
import { filasDePlantilla, escribirXlsx } from '../admin/src/excel/escribir-xlsx.ts';
import { estadoInicial, UrlsFotos } from '../compartido/demo-navegador/almacen.ts';
import { agendarEnNavegador, mapaDelNavegador, mediosDelNavegador } from '../compartido/demo-navegador/publico.ts';
import { servidorEstatico } from '../demo/servidor/estaticos.mjs';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const salida = join(raiz, 'dist', 'pages');
const ejemplo = '/admin/ejemplos/demo-importacion-10-cambios.xlsx';
const leer = ruta => readFileSync(join(salida, ruta));
const leerJson = ruta => JSON.parse(leer(ruta));
const servir = servidorEstatico(salida);

before(() => {
  // El modo estático debe ignorar tanto la configuración de Supabase como los ajustes del build local.
  execFileSync(process.execPath, ['demo/build-pages.mjs'], {
    cwd: raiz, stdio: 'inherit',
    env: { ...process.env, VITE_SUPABASE_URL: 'CANARIO_SUPABASE_URL', VITE_SUPABASE_ANON_KEY: 'CANARIO_SUPABASE_KEY',
      SITIO_URL: 'CANARIO_SITIO_URL', PLANO_SUSTITUTO: '1' },
  });
});

function inventario(dir = salida) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entrada => {
    const ruta = join(dir, entrada.name);
    if (entrada.isDirectory()) return inventario(ruta);
    assert.ok(entrada.isFile(), `Se esperaba un archivo estático: ${entrada.name}`);
    return [{ ruta: ruta.slice(salida.length + 1).split(sep).join('/'), bytes: lstatSync(ruta).size }];
  });
}

test('la carpeta se sirve como estáticos y cabe en el plan gratis de Pages', async t => {
  const archivos = inventario();
  const mayor = archivos.reduce((a, b) => a.bytes >= b.bytes ? a : b);
  const total = archivos.reduce((a, b) => a + b.bytes, 0);
  t.diagnostic(`${archivos.length} archivos, ${total} bytes en total, mayor: ${mayor.ruta} (${mayor.bytes} bytes)`);
  assert.ok(archivos.length <= 20_000);
  assert.ok(mayor.bytes <= 25 * 1024 * 1024);

  const request = ruta => new Request(new URL(ruta, 'https://demo.invalid'));
  const abrir = async ruta => {
    const r = await servir(request(ruta));
    assert.equal(r?.status, 200, ruta);
    return r;
  };
  const portada = await (await abrir('/')).text();
  assert.match(portada, /href="\/admin\/"[^>]*>Probar el panel/);
  assert.match(portada, /solo en este navegador/);
  const panel = await (await abrir('/admin/')).text();
  assert.match(await (await abrir('/404.html')).text(), /No encontramos esta página/);
  assert.match(await (await abrir('/_headers')).text(), /\/admin\/\*[\s\S]*Content-Security-Policy:[^\n]*img-src 'self' blob:/);
  assert.deepEqual(Buffer.from(await (await abrir(ejemplo)).arrayBuffer()),
    readFileSync(join(raiz, 'compartido/plantilla/ejemplos/demo-importacion-10-cambios.xlsx')));

  for (const html of [portada, panel]) {
    const recursos = [...html.matchAll(/<(?:script|link)[^>]*\b(?:src|href)="(\/(?:admin\/)?assets\/[^"]+)"/g)].map(m => m[1]);
    assert.ok(recursos.length >= 2);
    for (const ruta of recursos) await abrir(ruta);
  }
  const plano = await (await abrir('/datos/plano.json')).json();
  assert.ok(plano.lotes.length > 0);
  assert.equal(archivos.filter(a => a.ruta.startsWith('lote/')).length, plano.lotes.length);
  for (const { id } of plano.lotes) {
    assert.ok((await (await abrir(`/lote/${id}/`)).text()).includes(`/#lote=${id}`), id);
  }
  for (const ruta of ['/api/mapa/brisas-de-arenisca', '/api/medios/brisas-de-arenisca', '/api/visitas', '/admin/inexistente/']) {
    assert.equal(await servir(request(ruta)), null, ruta);
  }
});

test('el despliegue no incluye rutas de API, variables privadas ni fuentes del servidor', () => {
  const rutasPrivadas = /^(?:api\/|supabase\/|functions\/|_worker\.js(?:\/|$)|\.vite\/|.*\.map$|.*(?:^|\/)\.env(?:\.|$))/;
  const codigoServidor = /(?:\/api\/(?:mapa|medios|visitas)\b|\/supabase\b|\/(?:auth|rest)\/v1\/|clave-anon-local-de-la-demo)/;
  const datosPrivados = new RegExp([
    'CANARIO_(?:SUPABASE|SITIO)', '/ho' + 'me/[a-z]', '/Users/[A-Za-z]', '[A-Za-z]:\\\\Users\\\\',
    'sb_secret_[A-Za-z0-9_-]{16,}', '-----BEGIN [A-Z ]*PRIVATE KEY-----', 'postgres(?:ql)?://[^ ]+@',
  ].join('|'));
  for (const { ruta } of inventario()) {
    assert.doesNotMatch(ruta, rutasPrivadas);
    if (!/\.(?:html|js|css|json|svg|txt|xml)$/.test(ruta) && ruta !== '_headers') continue;
    const contenido = leer(ruta).toString();
    assert.doesNotMatch(contenido, datosPrivados, ruta);
    assert.doesNotMatch(contenido, codigoServidor, ruta);
  }
});

function memoria() {
  let actual = estadoInicial();
  return {
    async leer() { return structuredClone(actual); },
    async guardar(editar) {
      const siguiente = structuredClone(actual);
      const resultado = editar(siguiente);
      actual = siguiente;
      return structuredClone(resultado);
    },
  };
}

async function abrirPanel(almacen) {
  const datos = new DatosNavegador(almacen);
  await datos.entrar(USUARIO_NAVEGADOR.correo, USUARIO_NAVEGADOR.clave);
  return datos;
}

test('el Excel publicado valida, previsualiza y aplica diez cambios de forma atómica', async () => {
  const base = leerJson('/datos/mapa-publico.json');
  const proyecto = base.proyecto;
  const almacen = memoria();
  const sinSesion = new DatosNavegador(almacen);
  await assert.rejects(sinSesion.proyectos(), /sesión venció/);
  await assert.rejects(sinSesion.entrar(USUARIO_NAVEGADOR.correo, ''), /Correo o clave/);

  const datos = await abrirPanel(almacen);
  const lotes = await datos.lotes(proyecto);
  const catalogo = new Set(lotes.map(l => l.codigo));
  assert.deepEqual(catalogo, new Set(Object.keys(base.lotes)));
  assert.deepEqual(base.lotes, mapaDelNavegador(base, { ...estadoInicial(), revisionMapa: 1,
    lotes: Object.fromEntries(lotes.map(l => [l.codigo, l])) }).lotes);

  const { datos: carga, diagnosticos } = await validarArchivo(ejemplo, leer(ejemplo), proyecto, catalogo);
  assert.deepEqual(diagnosticos, []);
  assert.equal(carga.filas.length, 10);
  const vista = await datos.importar(carga, true);
  assert.equal(vista.cambios.length, 10);
  assert.deepEqual(await almacen.leer(), estadoInicial());
  const confirmada = await datos.importar(carga, false, vista.cambios);
  assert.ok(confirmada.importacion_id > 0);
  const mapa = mapaDelNavegador(base, await almacen.leer());
  for (const { codigo, nuevo } of confirmada.cambios) {
    assert.equal(mapa.lotes[codigo][0], nuevo.estado);
    assert.equal(mapa.lotes[codigo][2], nuevo.estado === 'disponible' ? nuevo.precio_contado : null);
  }

  // La plantilla del panel conserva la revisión que se vio al exportar.
  const [titulos, fila] = filasDePlantilla(await datos.exportar(proyecto));
  fila[3] = '61234,5';
  const exportada = await validarArchivo('editada.xlsx', await escribirXlsx([titulos, fila]), proyecto, catalogo);
  assert.deepEqual(exportada.diagnosticos, []);
  const cod = exportada.datos.filas[0].codigo;
  const actual = (await datos.lotes(proyecto)).find(l => l.codigo === cod);
  const otraPestana = await abrirPanel(almacen);
  const previa = await datos.importar(exportada.datos, true);
  assert.equal(previa.cambios[0].conflicto, false);
  assert.equal((await otraPestana.guardarLote(proyecto, cod, actual.revision, { precio_contado: 70000 })).conflicto, false);
  assert.equal((await datos.guardarLote(proyecto, cod, actual.revision, { precio_contado: 80000 })).conflicto, true);
  const antesDelConflicto = await almacen.leer();
  await assert.rejects(datos.importar(exportada.datos, false, previa.cambios), /vista previa cambió/);
  assert.deepEqual(await almacen.leer(), antesDelConflicto);
});

test('las fotos y visitas sobreviven al abrir de nuevo, y reiniciar devuelve la semilla', async () => {
  const base = leerJson('/datos/mapa-publico.json');
  const medios = leerJson('/datos/medios.json');
  const almacen = memoria();
  const datos = await abrirPanel(almacen);
  const { proyecto } = base;
  const lote = (await datos.lotes(proyecto)).find(l => l.estado === 'disponible');
  const visita = { proyecto, lote: lote.codigo, nombre: 'Visita de ejemplo', contacto: 'visita@example.invalid',
    fecha: new Date(Date.now() + 86400_000).toISOString().slice(0, 10), mensaje: 'Prueba de la demo' };
  const { id } = await agendarEnNavegador(visita, almacen);
  assert.deepEqual(await datos.visitas(proyecto), [{ ...visita, id, creado_en: (await almacen.leer()).visitas[0].creado_en }]);

  await datos.guardarLote(proyecto, lote.codigo, lote.revision, { estado: 'vendido' });
  const imagen = new Blob([leer('/media/portada-movil-780.webp')], { type: 'image/webp' });
  const url = await datos.subirImagen(proyecto, 'foto.webp', imagen);
  const guardada = await datos.registrarMedio(proyecto, 'lote', lote.codigo, url, 'Una foto de ejemplo', 780, 1200);
  const otraPestana = await abrirPanel(almacen);
  assert.equal((await otraPestana.visitas(proyecto))[0].id, id);
  assert.equal((await otraPestana.medios(proyecto))[0].id, guardada.id);

  const urls = new UrlsFotos();
  const publicada = mediosDelNavegador(medios, await almacen.leer(), urls).lotes[lote.codigo][0];
  assert.equal(publicada.titulo, guardada.titulo);
  assert.deepEqual(await (await fetch(publicada.url)).blob().then(b => b.arrayBuffer()), await imagen.arrayBuffer());
  const separado = await abrirPanel(memoria());
  assert.equal((await separado.lotes(proyecto)).find(l => l.codigo === lote.codigo).estado, 'disponible');
  assert.deepEqual(await separado.visitas(proyecto), []);
  assert.deepEqual(await separado.medios(proyecto), []);

  const pendiente = await otraPestana.subirImagen(proyecto, 'pendiente.webp', imagen);
  await datos.reiniciar();
  const reiniciado = await almacen.leer();
  assert.deepEqual(mapaDelNavegador(base, reiniciado), base);
  assert.deepEqual(mediosDelNavegador(medios, reiniciado, urls), medios);
  await assert.rejects(fetch(publicada.url));
  assert.deepEqual(await otraPestana.visitas(proyecto), []);
  assert.deepEqual(await otraPestana.medios(proyecto), []);
  await assert.rejects(otraPestana.registrarMedio(proyecto, 'proyecto', null, pendiente, '', 780, 1200), /se reinició/);
});
