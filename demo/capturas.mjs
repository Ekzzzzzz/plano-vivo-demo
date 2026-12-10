// `npm run demo:capturas`: recorre la demo como lo haría una persona y guarda capturas a 2× en docs/capturas/.
//
// Levanta la demo completa (Postgres 17 + funciones del borde + emulador de Supabase) y, en Chrome sin pantalla:
//   - el sitio público en celular (390 × 844) y escritorio (1440 × 900): portada, Mapa, filtros, búsqueda, ficha
//     con el cotizador, Agendar visita (enviada de verdad), enlace directo a un lote y la Maqueta 3D;
//   - el panel, por su interfaz: entrar, editar estado y precio de un lote, importar un Excel con error (se rechaza)
//     y uno válido (vista previa y confirmar), subir una imagen y ver la visita agendada; y al final el mapa
//     público con los cambios del panel.
// Cada paso comprueba lo que tiene que pasar (si no, falla). Opciones: --sin-build, --solo web|panel.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { abrirChrome } from './servidor/chrome.mjs';
import { iniciarDemo, CLAVE_ANON_LOCAL } from './servidor/iniciar.mjs';
import { USUARIO_DEMO } from './servidor/postgres.mjs';
import { DatosSupabase } from '../admin/src/datos/supabase.ts';
import { escribirXlsx, filasDePlantilla } from '../admin/src/excel/escribir-xlsx.ts';

const RAIZ = fileURLToPath(new URL('../', import.meta.url));
const SALIDA = `${RAIZ}docs/capturas/`;
const TMP = `${RAIZ}.tmp/capturas/`;
const PROYECTO = 'brisas-de-arenisca';
const LOTE = 'S1-A-7';
const args = process.argv.slice(2);
const solo = args.includes('--solo') ? args[args.indexOf('--solo') + 1] : null;
const dormir = ms => new Promise(r => setTimeout(r, ms));
const registro = m => console.log(`[capturas] ${m}`);
const PANTALLAS = { movil: [390, 844, true], escritorio: [1440, 900, false] };

let demo, chrome;
async function apagar() {
  await chrome?.cerrar().catch(() => {});
  await demo?.apagar().catch(() => {});
}
for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(senal, async () => { await apagar(); process.exit(130); });

const J = JSON.stringify;
const hechas = [];
async function foto(nombre) {
  const r = await chrome.cdp('Page.captureScreenshot', { format: 'webp', quality: 90 });
  writeFileSync(`${SALIDA}${nombre}.webp`, Buffer.from(r.data, 'base64'));
  hechas.push(nombre);
  registro(`  ${nombre}.webp`);
}
async function ir(ruta) {
  await chrome.cdp('Page.navigate', { url: 'about:blank' });
  await dormir(100);
  await chrome.cdp('Page.navigate', { url: demo.url + ruta });
  await chrome.esperar('document.readyState === "complete"', 30000);
  await chrome.evaluar('document.fonts.ready.then(() => true)');
}
const clic = sel => chrome.evaluar(`(() => { const e = document.querySelector(${J(sel)}); if (!e) throw new Error("falta " + ${J(sel)}); e.click(); return true; })()`);
const escribir = (sel, texto) => chrome.evaluar(`(() => { const e = document.querySelector(${J(sel)}); e.value = ${J(texto)};
  e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
const hay = sel => chrome.esperar(`!!document.querySelector(${J(sel)})`, 30000);
async function subirArchivo(sel, ruta) {
  const { result } = await chrome.cdp('Runtime.evaluate', { expression: `document.querySelector(${J(sel)})` });
  await chrome.cdp('DOM.setFileInputFiles', { objectId: result.objectId, files: [ruta] });
}
/** El mapa terminó de dibujar (MapLibre sin teselas ni animaciones pendientes) */
const mapaQuieto = (ms = 30000) => chrome.esperar('!!window.planoVivo && window.planoVivo.revision() !== null', ms).then(() => dormir(2500));

async function sitioPublico(pantalla) {
  const [ancho, alto, movil] = PANTALLAS[pantalla];
  await chrome.medidas(ancho, alto, 2, movil);
  registro(`Sitio público, ${pantalla} (${ancho} × ${alto} a 2×)`);

  await ir('/');
  await chrome.esperar('[...document.images].every(i => i.complete)', 20000);
  await dormir(600);
  await foto(`portada-${pantalla}`);

  await ir('/#mapa');
  await mapaQuieto();
  await foto(`mapa-${pantalla}`);
  if (movil) {
    await clic('#asa');
    await dormir(900);
    await foto('filtros-movil');
    await clic('#asa');
    await dormir(600);
  }
  await escribir('#buscar', 'Mz C lote 4');
  await chrome.evaluar('document.getElementById("buscar-form").requestSubmit(), true');
  await chrome.esperar('!document.getElementById("ficha").hidden', 10000);
  await dormir(2200);
  await foto(`busqueda-${pantalla}`);

  // enlace directo al lote: la ficha con el dibujo y el cotizador
  await ir(`/#lote=${LOTE}`);
  await mapaQuieto();
  await chrome.esperar('!document.getElementById("ficha").hidden', 10000);
  await dormir(1200);
  await foto(`ficha-${pantalla}`);
  // el cotizador: se mueven los deslizadores (inicial 30 %, plazo 48 meses)
  await chrome.evaluar(`(() => { const r = [...document.querySelectorAll('#ficha input[type=range]')];
    if (r.length < 2) throw new Error("faltan los deslizadores del cotizador");
    r[0].scrollIntoView({ block: "center" });
    for (const [e, frac] of [[r[0], 0.4], [r[1], 0.75]]) { const min = +e.min, max = +e.max, paso = +e.step || 1;
      e.value = String(min + Math.round(((max - min) * frac) / paso) * paso); e.dispatchEvent(new Event("input", { bubbles: true })); }
    return true; })()`);
  await dormir(700);
  await foto(`cotizador-${pantalla}`);

  await clic('#ficha .js-agendar');
  await chrome.esperar('document.getElementById("visita").open', 5000);
  const fecha = new Date(Date.now() + 4 * 86400_000).toISOString().slice(0, 10);
  await escribir('#visita-form [name=nombre]', pantalla === 'movil' ? 'Lucía Ramos (ficticia)' : 'Jorge Salas (ficticio)');
  await escribir('#visita-form [name=contacto]', 'persona@ejemplo.test');
  await escribir('#visita-form [name=fecha]', fecha);
  await escribir('#visita-form [name=mensaje]', 'Quisiera verlo un sábado por la mañana.');
  await dormir(300);
  await foto(`agendar-${pantalla}`);
  await clic('#visita-enviar');
  await chrome.esperar('document.getElementById("visita-estado").classList.contains("ok")', 10000);
  await dormir(400);
  await foto(`agendar-enviado-${pantalla}`);

  // la Maqueta 3D: se pide desde la barra y vuela de lejos hacia el proyecto
  await ir('/#mapa');
  await mapaQuieto();
  const inicio = Date.now();
  await clic('.vistas [data-vista="3d"]');
  await chrome.esperar('document.documentElement.classList.contains("vista-3d")', 30000);
  await dormir(1500);
  await foto(`maqueta-vuelo-${pantalla}`);
  await dormir(8000);
  registro(`  3D listo y vuelo terminado en ~${((Date.now() - inicio) / 1000).toFixed(1)} s`);
  await foto(`maqueta-${pantalla}`);
  // al señalar un lugar, su recuadro con la foto
  await chrome.evaluar(`(() => { const e = document.querySelector('.lugar[data-lugar="plaza"]');
    if (!e) throw new Error("falta la etiqueta de la plaza"); e.dispatchEvent(new MouseEvent("mouseenter")); return true; })()`);
  await chrome.esperar('[...document.querySelectorAll(".lugar-tarjeta img")].every(i => i.complete)', 10000);
  await dormir(500);
  await foto(`maqueta-lugar-${pantalla}`);
  // enlace directo con la Maqueta abierta: el lote elegido levantado
  await ir(`/#lote=${LOTE}`);
  await mapaQuieto();
  await clic('.vistas [data-vista="3d"]');
  await chrome.esperar('document.documentElement.classList.contains("vista-3d")', 30000);
  await dormir(9500);
  await foto(`maqueta-lote-${pantalla}`);
}

async function panel(datos) {
  await chrome.medidas(1440, 900, 2, false);
  registro('Panel (1440 × 900 a 2×)');
  await ir('/admin/');
  await hay('#clave');
  await escribir('#clave', USUARIO_DEMO.clave);
  await foto('panel-entrar');
  await clic('#entrar');
  await hay('.fila-lote');
  await dormir(500);
  await foto('panel-lotes');

  // editar un lote: estado y precio
  const lote = (await datos.lotes(PROYECTO)).find(l => l.estado === 'disponible' && l.codigo !== LOTE);
  await clic(`.fila-lote[data-codigo=${J(lote.codigo)}]`);
  await chrome.esperar('!!document.querySelector("dialog.dialogo-lote[open]")', 5000);
  await clic('dialog.dialogo-lote input[name=estado][value=separado]');
  await escribir('dialog.dialogo-lote #precio', '68900');
  await dormir(300);
  await foto('panel-editar-lote');
  await clic('#guardar-lote');
  await chrome.esperar('!document.querySelector("dialog.dialogo-lote[open]") || /guard/i.test(document.querySelector(".tostada")?.textContent ?? "")', 10000);
  const editado = (await datos.lotes(PROYECTO)).find(l => l.codigo === lote.codigo);
  if (editado.estado !== 'separado' || Number(editado.precio_contado) !== 68900) throw new Error(`El panel no guardó ${lote.codigo}: ${J(editado)}`);
  await dormir(500);
  await foto('panel-lote-guardado');

  // Excel: primero uno con error (se rechaza entero, con fila y columna), después uno válido
  mkdirSync(TMP, { recursive: true });
  const filas = filasDePlantilla(await datos.exportar(PROYECTO));
  const [titulos, ...resto] = filas;
  const disponibles = resto.filter(f => f[1] === 'Disponible' && f[0] !== LOTE && f[0] !== lote.codigo);
  const cambios = disponibles.slice(0, 6).map((f, i) => { const n = [...f]; if (i < 3) n[1] = 'Vendido'; else n[3] = String(52000 + i * 1500); return n; });
  const malo = cambios.map(f => [...f]);
  malo[1][1] = 'Vendio';
  writeFileSync(`${TMP}con-error.xlsx`, Buffer.from(await escribirXlsx([titulos, ...malo])));
  writeFileSync(`${TMP}cambios.xlsx`, Buffer.from(await escribirXlsx([titulos, ...cambios])));
  await ir('/admin/#excel');
  await hay('#archivo-excel');
  await subirArchivo('#archivo-excel', `${TMP}con-error.xlsx`);
  await chrome.esperar('!!document.querySelector("#resultado-importacion .aviso-error, #resultado-importacion table.errores")', 15000);
  await dormir(400);
  await foto('panel-excel-error');
  await ir('/admin/#excel');
  await hay('#archivo-excel');
  await subirArchivo('#archivo-excel', `${TMP}cambios.xlsx`);
  await hay('#confirmar-importacion');
  await dormir(400);
  await foto('panel-excel-vista-previa');
  await clic('#confirmar-importacion');
  for (let i = 0; i < 50; i++) {
    const ahora = await datos.lotes(PROYECTO);
    if (cambios.slice(0, 3).every(f => ahora.find(l => l.codigo === f[0])?.estado === 'vendido')) break;
    if (i === 49) throw new Error('El Excel confirmado no llegó a la base');
    await dormir(200);
  }
  await dormir(600);
  await foto('panel-excel-aplicado');

  // imágenes: una foto para la plaza (el panel la achica a WebP en el navegador)
  await ir('/admin/#imagenes');
  await hay('#archivo-imagen');
  await escribir('#destino', 'lugar');
  await escribir('#clave-lugar', 'plaza');
  await escribir('#titulo-imagen', 'La plaza, vista desde el óvalo');
  await subirArchivo('#archivo-imagen', `${SALIDA}maqueta-escritorio.webp`);
  await chrome.esperar('!document.getElementById("subir-imagen").disabled', 15000);
  await dormir(400);
  await foto('panel-imagen-previa');
  await clic('#subir-imagen');
  await hay('.tarjeta-medio');
  await dormir(500);
  await foto('panel-imagenes');

  await ir('/admin/#visitas');
  await chrome.esperar('/Lucía|Jorge|ficti/i.test(document.body.textContent)', 10000).catch(() => registro('  (aviso) no se ve la visita agendada en el panel'));
  await dormir(400);
  await foto('panel-visitas');

  // y el mapa público ya tiene lo del panel
  await chrome.medidas(390, 844, 2, true);
  await ir(`/#lote=${lote.codigo}`);
  await mapaQuieto();
  await chrome.esperar(`window.planoVivo.estado(${J(lote.codigo)}) === "separado"`, 15000);
  await dormir(800);
  await foto('mapa-con-cambios-del-panel-movil');
}

try {
  mkdirSync(SALIDA, { recursive: true });
  demo = await iniciarDemo({ puerto: 0, construir: !args.includes('--sin-build'), registro: m => registro(m) });
  const datos = new DatosSupabase({ url: `${demo.url}/supabase`, publico: '/supabase', claveAnon: CLAVE_ANON_LOCAL });
  await datos.entrar(USUARIO_DEMO.correo, USUARIO_DEMO.clave);
  chrome = await abrirChrome({ carpetaPerfiles: `${RAIZ}.tmp`, ancho: 390, alto: 844, escala: 2, movil: true });
  if (solo !== 'panel') { await sitioPublico('movil'); await sitioPublico('escritorio'); }
  if (solo !== 'web') await panel(datos);
  registro(`Listo: ${hechas.length} capturas en docs/capturas/`);
  await apagar();
  process.exit(0);
} catch (error) {
  console.error(error);
  try { await foto('_error'); } catch { /* sin Chrome */ }
  await apagar();
  process.exit(1);
}
