// Chrome sin pantalla por el protocolo de DevTools (como web/scripts/medir-carga.mjs): perfil en disco
// (.tmp/, nunca /tmp), comprobación de RAM antes de abrir y limpieza siempre.
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

const dormir = ms => new Promise(r => setTimeout(r, ms));

export function memoriaDisponibleMb() {
  const salida = execFileSync('free', ['-m'], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  return Number(salida.match(/^Mem:.*?(\d+)\s*$/m)?.[1] ?? 0);
}

/** Abre Chrome y una pestaña. Devuelve { cdp, evaluar, esperar, cerrar }. */
export async function abrirChrome({ carpetaPerfiles = '.tmp', ancho = 390, alto = 844, escala = 2, movil = true } = {}) {
  const libre = memoriaDisponibleMb();
  if (libre < 2048) throw new Error(`Chrome necesita 2 GB de RAM disponibles (hay ${libre} MB): espera a que termine otro trabajo.`);
  mkdirSync(carpetaPerfiles, { recursive: true });
  const perfil = mkdtempSync(join(resolve(carpetaPerfiles), 'chrome-'));
  // Composición por GPU emulada (SwiftShader por ANGLE), como un celular real, y no `--disable-gpu`: con la
  // composición por software, la hoja de la ficha (un contenedor con scroll: `overflow: hidden auto`) tapaba el
  // lienzo de WebGL del mapa con un rectángulo del color de fondo en las capturas, cosa que no pasa con GPU.
  const chrome = spawn('/usr/bin/google-chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--disable-extensions', 'about:blank'], { stdio: 'ignore', detached: true });
  // Chrome en su propio grupo de procesos: matar solo el principal dejaba hijos escribiendo en el perfil
  // después del rmSync, y quedaban perfiles en .tmp/ (que la prueba del repo detecta)
  const matar = () => { try { process.kill(-chrome.pid, 'SIGKILL'); } catch { /* ya terminó */ } };
  const alSalir = () => { matar(); rmSync(perfil, { recursive: true, force: true }); };
  // fuera del grupo de la terminal, Ctrl+C ya no le llega a Chrome: se reenvía desde aquí
  const porSenal = (senal) => () => { alSalir(); process.exit(senal === 'SIGINT' ? 130 : 143); };
  const senales = { SIGINT: porSenal('SIGINT'), SIGTERM: porSenal('SIGTERM') };
  process.once('exit', alSalir);
  for (const [s, f] of Object.entries(senales)) process.once(s, f);
  let cerrado = false;
  async function cerrar() {
    if (cerrado) return;
    cerrado = true;
    try { ws?.close(); } catch { /* ya cerrado */ }
    try { chrome.kill(); } catch { /* ya terminó */ }
    await new Promise(r => { if (chrome.exitCode !== null) r(); else { chrome.once('exit', r); setTimeout(r, 3000); } });
    matar();
    rmSync(perfil, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    process.off('exit', alSalir);
    for (const [s, f] of Object.entries(senales)) process.off(s, f);
  }
  let ws;
  try {
    for (let i = 0; i < 75 && !ws; i++) {
      try {
        const puerto = Number(readFileSync(join(perfil, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
        const lista = await (await fetch(`http://127.0.0.1:${puerto}/json/list`)).json();
        const pagina = lista.find(p => p.type === 'page');
        if (pagina) ws = new WebSocket(pagina.webSocketDebuggerUrl); else await dormir(200);
      } catch { await dormir(200); }
    }
    if (!ws) throw new Error('No arrancó Chrome');
    await new Promise((ok, fallo) => { ws.addEventListener('open', ok, { once: true }); ws.addEventListener('error', fallo, { once: true }); });
  } catch (error) {
    await cerrar();
    throw error;
  }
  let id = 0;
  const esperando = new Map();
  const oyentes = new Set();
  ws.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (m.id && esperando.has(m.id)) {
      const { ok, fallo } = esperando.get(m.id);
      esperando.delete(m.id);
      if (m.error) fallo(new Error(m.error.message)); else ok(m.result);
    } else if (m.method) {
      for (const oyente of oyentes) oyente(m);
    }
  });
  const cdp = (method, params = {}) => new Promise((ok, fallo) => {
    const n = ++id;
    esperando.set(n, { ok, fallo });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  async function evaluar(expresion) {
    const r = await cdp('Runtime.evaluate', { expression: expresion, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }
  async function esperar(expresion, ms = 20000, cada = 50) {
    const inicio = Date.now();
    for (;;) {
      let valor;
      // durante una navegación el contexto desaparece o el DOM nuevo todavía no está: se vuelve a preguntar
      try { valor = await evaluar(expresion); } catch (error) {
        if (!/navigated or closed|context|Cannot read properties of null/i.test(error.message) || Date.now() - inicio > ms) throw error;
      }
      if (valor) return valor;
      if (Date.now() - inicio > ms) throw new Error(`No se cumplió en ${ms} ms: ${expresion}`);
      await dormir(cada);
    }
  }
  async function medidas(nuevoAncho, nuevoAlto, nuevaEscala = escala, esMovil = movil) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: nuevoAncho, height: nuevoAlto, deviceScaleFactor: nuevaEscala, mobile: esMovil });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: esMovil });
  }
  async function captura(ruta, completa = false) {
    const parametros = { format: 'png' };
    if (completa) {
      const { cssContentSize } = await cdp('Page.getLayoutMetrics');
      parametros.clip = { x: 0, y: 0, width: cssContentSize.width, height: Math.min(cssContentSize.height, 4000), scale: 1 };
      parametros.captureBeyondViewport = true;
    }
    const r = await cdp('Page.captureScreenshot', parametros);
    const { writeFileSync } = await import('node:fs');
    writeFileSync(ruta, Buffer.from(r.data, 'base64'));
  }
  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await medidas(ancho, alto);
  return { cdp, evaluar, esperar, medidas, captura, cerrar, oir: f => oyentes.add(f) };
}
