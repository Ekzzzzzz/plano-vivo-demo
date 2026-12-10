// `npm run demo:medir`: cuánto tarda un cambio del panel en verse en el mapa público (meta: ≤ 15 s).
//
// Levanta la demo completa (Postgres 17 + funciones del borde + emulador de Supabase), abre el mapa público en
// Chrome sin pantalla (celular de 390 px a 2×) y, con la MISMA clase de datos que usa el panel (DatosSupabase):
//   - cambia el estado de un lote, varias veces;
//   - cambia el precio de un lote, varias veces;
//   - importa un Excel con 10 cambios (plantilla descargada del panel → validador → confirmar).
// Cada vez mide desde que el panel manda el cambio hasta que la página lo tiene aplicado (window.planoVivo).
// Entre cambios espera un tiempo al azar (0–5 s) para caer en cualquier punto del ciclo de consulta de la web.
// Escribe docs/medicion-actualizacion.json y .md. Opciones: --veces N (por tipo, 8), --sin-build.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { abrirChrome } from './servidor/chrome.mjs';
import { iniciarDemo, CLAVE_ANON_LOCAL } from './servidor/iniciar.mjs';
import { USUARIO_DEMO } from './servidor/postgres.mjs';
import { DatosSupabase } from '../admin/src/datos/supabase.ts';
import { escribirXlsx, filasDePlantilla } from '../admin/src/excel/escribir-xlsx.ts';
import { validarArchivo } from '../admin/src/excel/importar.ts';

const RAIZ = fileURLToPath(new URL('../', import.meta.url));
const PROYECTO = 'brisas-de-arenisca';
const META_S = 15;
const args = process.argv.slice(2);
const VECES = Number(args[args.indexOf('--veces') + 1]) || 8;
const dormir = ms => new Promise(r => setTimeout(r, ms));
const registro = m => console.log(`[medir] ${m}`);

let demo, chrome;
async function apagar() {
  await chrome?.cerrar().catch(() => {});
  await demo?.apagar().catch(() => {});
}
for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(senal, async () => { await apagar(); process.exit(130); });

/** Espera en la página hasta que `condicion` (expresión JS) sea verdadera; devuelve el instante (ms) */
async function verEnLaPagina(condicion, limiteMs = 30000) {
  const inicio = Date.now();
  for (;;) {
    if (await chrome.evaluar(condicion)) return Date.now();
    if (Date.now() - inicio > limiteMs) throw new Error(`La página no mostró el cambio en ${limiteMs / 1000} s: ${condicion}`);
    await dormir(40);
  }
}

const resumen = tiempos => {
  const t = [...tiempos].sort((a, b) => a - b);
  const p = q => t[Math.min(t.length - 1, Math.ceil(q * t.length) - 1)];
  return { n: t.length, min: t[0], mediana: p(0.5), p95: p(0.95), max: t.at(-1) };
};
const seg = ms => (ms / 1000).toFixed(2).replace('.', ',');

try {
  demo = await iniciarDemo({ puerto: 0, construir: !args.includes('--sin-build'), registro: m => registro(m) });
  const datos = new DatosSupabase({ url: `${demo.url}/supabase`, publico: '/supabase', claveAnon: CLAVE_ANON_LOCAL });
  await datos.entrar(USUARIO_DEMO.correo, USUARIO_DEMO.clave);

  chrome = await abrirChrome({ carpetaPerfiles: `${RAIZ}.tmp`, ancho: 390, alto: 844, escala: 2, movil: true });
  await chrome.cdp('Page.navigate', { url: `${demo.url}/#mapa` });
  // lo vigente tiene que venir de la función del borde, no del respaldo del build
  await chrome.esperar('!!window.planoVivo && window.planoVivo.origen() === "api" && document.documentElement.dataset.revision !== undefined', 60000);
  registro(`Mapa público abierto (revisión ${await chrome.evaluar('window.planoVivo.revision()')}, desde la API).`);

  /** Abre la ficha del lote en la página (como quien lo está mirando) y espera a verla */
  async function abrirFicha(codigo) {
    const [, mz, n] = codigo.split('-');
    await chrome.evaluar(`location.hash = ${JSON.stringify(`#lote=${codigo}`)}, true`);
    await chrome.esperar(`(() => { const f = document.getElementById("ficha"); return !f.hidden && f.textContent.includes(${JSON.stringify(`Mz ${mz} · Lote ${n}`)}); })()`, 15000);
  }
  /** Texto visible de la ficha, sin espacios (los importes usan espacios finos) */
  const fichaDice = texto => `document.getElementById("ficha").textContent.replace(/\\s/g, "").includes(${JSON.stringify(texto.replace(/\s/g, ''))})`;

  // tiempos desde que el panel manda el cambio ("envio") y desde que la base lo confirma ("confirmado")
  const medidas = { estado: [], precio: [], excel: [] };
  const desdeConfirmado = { estado: [], precio: [], excel: [] };
  const lotes = (await datos.lotes(PROYECTO)).filter(l => l.estado === 'disponible');
  const usados = lotes.slice(0, VECES * 2);

  // 1. Estado: disponible → separado, con la ficha del lote abierta
  for (let i = 0; i < VECES; i++) {
    const l = usados[i];
    await abrirFicha(l.codigo);
    await dormir(Math.random() * 5000);
    const t0 = Date.now();
    const r = await datos.guardarLote(PROYECTO, l.codigo, l.revision, { estado: 'separado' });
    const tc = Date.now();
    if (r.conflicto) throw new Error(`Conflicto inesperado en ${l.codigo}`);
    const t1 = await verEnLaPagina(`window.planoVivo.estado(${JSON.stringify(l.codigo)}) === "separado" && ${fichaDice('Separado')}`);
    medidas.estado.push(t1 - t0);
    desdeConfirmado.estado.push(t1 - tc);
    registro(`estado ${l.codigo}: ${seg(t1 - t0)} s`);
  }
  // 2. Precio (lotes disponibles, que muestran su precio): siempre distinto del vigente
  for (let i = 0; i < VECES; i++) {
    const l = usados[VECES + i];
    await abrirFicha(l.codigo);
    await dormir(Math.random() * 5000);
    let nuevo;
    do nuevo = 40000 + 100 * Math.round(Math.random() * 400); while (nuevo === Number(l.precio_contado));
    const t0 = Date.now();
    const r = await datos.guardarLote(PROYECTO, l.codigo, l.revision, { precio_contado: nuevo });
    const tc = Date.now();
    if (r.conflicto) throw new Error(`Conflicto inesperado en ${l.codigo}`);
    // el separador de miles depende del idioma (es-PE: "S/ 50,600"); se compara sin separadores
    const precioVisible = `document.getElementById("ficha").textContent.replace(/[\\s,.]/g, "").includes("S/${nuevo}")`;
    const t1 = await verEnLaPagina(`window.planoVivo.precio(${JSON.stringify(l.codigo)}) === ${nuevo} && ${precioVisible}`);
    medidas.precio.push(t1 - t0);
    desdeConfirmado.precio.push(t1 - tc);
    registro(`precio ${l.codigo}: ${seg(t1 - t0)} s`);
  }
  // 3. Excel con 10 cambios: plantilla del panel → validador → vista previa (fuera del reloj) → confirmar
  for (let i = 0; i < Math.max(2, Math.ceil(VECES / 4)); i++) {
    const filas = filasDePlantilla(await datos.exportar(PROYECTO));
    const [titulos, ...resto] = filas;
    const elegidas = resto.filter(f => f[1] === 'Disponible').slice(0, 10).map(f => { const n = [...f]; n[1] = 'Vendido'; return n; });
    const catalogo = new Set((await datos.lotes(PROYECTO)).map(l => l.codigo));
    const { datos: carga, diagnosticos } = await validarArchivo('cambios.xlsx', await escribirXlsx([titulos, ...elegidas]), PROYECTO, catalogo);
    if (!carga) throw new Error(`El validador rechazó el Excel: ${JSON.stringify(diagnosticos)}`);
    const vista = await datos.importar(carga, true);
    await abrirFicha(elegidas[0][0]);
    await dormir(Math.random() * 5000);
    const t0 = Date.now();
    await datos.importar(carga, false, vista.cambios);
    const tc = Date.now();
    const codigos = JSON.stringify(elegidas.map(f => f[0]));
    const t1 = await verEnLaPagina(`${codigos}.every(c => window.planoVivo.estado(c) === "vendido") && ${fichaDice('Vendido')}`);
    medidas.excel.push(t1 - t0);
    desdeConfirmado.excel.push(t1 - tc);
    registro(`Excel (10 lotes): ${seg(t1 - t0)} s`);
  }

  const todas = [...medidas.estado, ...medidas.precio, ...medidas.excel];
  const todasConfirmado = [...desdeConfirmado.estado, ...desdeConfirmado.precio, ...desdeConfirmado.excel];
  const salida = {
    fecha: new Date().toISOString(),
    meta_s: META_S,
    cumple: Math.max(...todas) <= META_S * 1000,
    como: 'Demo local (Postgres 17 + funciones del borde + emulador de Supabase). Cambio con la clase de datos del panel; '
      + 'mapa público en Chrome sin pantalla (390 px, 2×), con lo vigente leído de la API (no del respaldo) y la ficha del '
      + 'lote abierta; consulta /api/mapa cada 5 s con If-None-Match. Se da por visto cuando el dato está aplicado y la '
      + 'ficha muestra el estado o el precio nuevo. Espera al azar de 0–5 s antes de cada cambio. En el Excel, el reloj '
      + 'empieza al confirmar la importación (generar, validar y previsualizar el archivo queda fuera).',
    ms: medidas,
    ms_desde_confirmado: desdeConfirmado,
    resumen_ms: { estado: resumen(medidas.estado), precio: resumen(medidas.precio), excel: resumen(medidas.excel), todas: resumen(todas) },
    resumen_ms_desde_confirmado: resumen(todasConfirmado),
  };
  writeFileSync(`${RAIZ}docs/medicion-actualizacion.json`, JSON.stringify(salida, null, 2) + '\n');
  const fila = (nombre, r) => `| ${nombre} | ${r.n} | ${seg(r.min)} | ${seg(r.mediana)} | ${seg(r.p95)} | ${seg(r.max)} |`;
  writeFileSync(`${RAIZ}docs/medicion-actualizacion.md`, `# Del panel al mapa público: ¿≤ ${META_S} s?

Medido con \`npm run demo:medir\` el ${salida.fecha.slice(0, 10)}, en local. **${salida.cumple ? 'Cumple' : 'NO cumple'}**: el máximo observado en esta corrida fue ${seg(salida.resumen_ms.todas.max)} s desde que el panel manda el cambio (${seg(salida.resumen_ms_desde_confirmado.max)} s desde que la base lo confirma).

${salida.como}

| Cambio (desde el envío) | Veces | Mínimo (s) | Mediana (s) | p95 (s) | Máximo (s) |
|---|---|---|---|---|---|
${fila('Estado de un lote', salida.resumen_ms.estado)}
${fila('Precio de un lote', salida.resumen_ms.precio)}
${fila('Excel con 10 lotes', salida.resumen_ms.excel)}
${fila('Todos', salida.resumen_ms.todas)}
${fila('Todos, desde la confirmación', salida.resumen_ms_desde_confirmado)}

Por qué: la web pregunta cada 5 s (un 304 de pocos bytes si nada cambió) y, en local, la función del borde lee la
vista publicada de Postgres sin caché intermedia (\`max-age=0, must-revalidate\`): el peor caso esperado es ~5 s más
la latencia de una consulta.

**En producción falta medirlo.** El diseño del plan pone entre la base y la función del borde un publicador y
Cloudflare KV (pendiente, ver \`borde/README.md\`). KV guarda en caché cada lectura al menos 30 s (60 s por defecto)
en cada ubicación, así que con KV tal cual el cambio puede tardar más de 15 s. Para sostener ≤ 15 s alojado, la
revisión vigente tiene que salir de una fuente con consistencia fuerte (por ejemplo, un Durable Object por proyecto o
una lectura de Postgres con caché corta en el borde), y medirse desde más de una ubicación. Los datos crudos de esta
corrida están en \`medicion-actualizacion.json\`.
`);
  registro(`Listo: peor caso ${seg(salida.resumen_ms.todas.max)} s, mediana ${seg(salida.resumen_ms.todas.mediana)} s (meta ≤ ${META_S} s). docs/medicion-actualizacion.md`);
  await apagar();
  process.exit(salida.cumple ? 0 : 1);
} catch (error) {
  console.error(error);
  await apagar();
  process.exit(1);
}
