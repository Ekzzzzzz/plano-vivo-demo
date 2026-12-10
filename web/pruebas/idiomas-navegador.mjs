// Tras npm run build: node web/pruebas/idiomas-navegador.mjs [--capturas]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { abrirChrome } from '../../demo/servidor/chrome.mjs';
import { iniciarDemo } from '../../demo/servidor/iniciar.mjs';

const capturas = process.argv.includes('--capturas');
const carpeta = '.tmp/idiomas';
const lote = 'S1-A-7';
const J = JSON.stringify;
let demo, chrome;

async function apagar() {
  await chrome?.cerrar().catch(() => {});
  await demo?.apagar().catch(() => {});
}

for (const senal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(senal, async () => { await apagar(); process.exit(130); });
}

try {
  demo = await iniciarDemo({ puerto: 0, construir: false });
  chrome = await abrirChrome({ carpetaPerfiles: carpeta });

  async function ir(ruta, locale) {
    await chrome.cdp('Page.navigate', { url: 'about:blank' });
    await chrome.cdp('Page.navigate', { url: demo.url + ruta });
    await chrome.esperar(`location.origin === ${J(demo.url)} && document.readyState === 'complete'
      && document.documentElement.lang === ${J(locale)}`);
  }

  const clic = selector => chrome.evaluar(`document.querySelector(${J(selector)}).click(), true`);
  const ver = (selector, texto) => chrome.esperar(`document.querySelector(${J(selector)})?.textContent.includes(${J(texto)})`);
  const escribir = (selector, valor) => chrome.evaluar(`(() => {
    const elemento = document.querySelector(${J(selector)});
    elemento.value = ${J(valor)};
    elemento.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  async function selectorUtilizable(ubicacion) {
    const selector = `${ubicacion} select.idioma`;
    const dentro = await chrome.evaluar(`(() => {
      const control = document.querySelector(${J(selector)});
      const caja = control.getBoundingClientRect();
      return !control.closest('[inert]') && caja.width >= 44 && caja.height >= 44 &&
        caja.left >= 0 && caja.right <= innerWidth && caja.bottom <= innerHeight;
    })()`);
    assert.ok(dentro, selector);
  }

  for (const [pantalla, ancho, alto, movil] of [['movil', 390, 844, true], ['escritorio', 1440, 900, false]]) {
    await chrome.medidas(ancho, alto, 2, movil);
    for (const id of ['es', 'en', 'zh', 'pt']) {
      const { textos, locale } = (await import(`../src/textos/idiomas/${id}.ts`)).default;
      await ir(`/?lang=${id}`, locale);
      await chrome.esperar('!!window.planoVivo');
      await selectorUtilizable('.cabecera');
      await ver('.aviso-demo', textos.avisoCompleto);
      assert.equal(await chrome.evaluar('document.title'), textos.tituloPortada);

      // Abrir mapa, comprobar filtros y buscar con el ejemplo del idioma.
      await clic('.acciones [data-vista="mapa"]');
      await chrome.esperar('!document.getElementById("app").hidden && !!document.querySelector("#limpiar, #conteos li")');
      await selectorUtilizable('.barra');
      if (movil) await clic('#asa');
      await ver('#panel', textos.precioHasta);
      await escribir('#buscar', textos.ejemploBusqueda);
      await chrome.evaluar('document.getElementById("buscar-form").requestSubmit(), true');
      const cuota = await chrome.esperar('document.querySelector("#ficha .js-cuota")?.textContent');
      assert.ok(cuota.length > 2);
      await ver('#ficha', textos.cuota);
      if (capturas) {
        await mkdir(carpeta, { recursive: true });
        await chrome.captura(`${carpeta}/ficha-${id}-${pantalla}.png`);
      }

      // Interceptar solo la salida hacia el sistema para verificar la URL real de Compartir.
      await chrome.evaluar(`(() => {
        const recoger = ({ url }) => { window.urlLote = url; return Promise.resolve(); };
        Object.defineProperty(navigator, 'share', { value: recoger, configurable: true });
        Object.defineProperty(navigator, 'clipboard', {
          value: { writeText: url => recoger({ url }) }, configurable: true,
        });
        return true;
      })()`);
      await clic('.js-compartir');
      const enlace = await chrome.esperar('window.urlLote');
      const prefijo = id === 'es' ? '' : `/${id}`;
      assert.equal(enlace, `${demo.url}${prefijo}/lote/${lote}/${id === 'es' ? '?lang=es' : ''}`);

      await clic('.js-agendar');
      await ver('#visita-titulo', textos.visita);
      await chrome.esperar('!!document.getElementById("visita-fecha").textContent');
      const fecha = await chrome.evaluar('document.getElementById("visita-dia").value');
      const fechaLocal = new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(fecha));
      await ver('#visita-fecha', fechaLocal);
      await escribir('#visita-form [name=nombre]', 'Visita de prueba');
      await escribir('#visita-form [name=contacto]', 'ejemplo@arenisca.demo');
      await clic('#visita-enviar');
      await ver('#visita-estado', textos.visitaAgendada);
      await clic('#visita-cerrar');

      await ir(`${prefijo}/lote/${lote}/`, locale);
      // tras el location.replace de la página del lote, el documento nuevo puede no tener #ficha todavía
      await chrome.esperar(`location.hash === ${J(`#lote=${lote}`)} && document.getElementById("ficha")?.hidden === false`);
      await ir(`/?lang=${id}#3d`, locale);
      await chrome.esperar('document.documentElement.classList.contains("vista-3d")', 30000);
      await selectorUtilizable('.barra');
      if (capturas) await chrome.captura(`${carpeta}/maqueta-${id}-${pantalla}.png`);

      const ruta404 = `/ruta-de-prueba-404?lang=${id}`;
      assert.equal((await fetch(demo.url + ruta404, { headers: { accept: 'text/html' } })).status, 404);
      await ir(ruta404, locale);
      await ver('main', textos.avisoCompleto);
      assert.equal(await chrome.evaluar('document.title'), textos.titulo404);
      await selectorUtilizable('main');
      console.log(`OK ${id} · ${pantalla}`);
    }
  }

  // Elegir desde el selector y comprobar que una visita posterior a / respeta la preferencia.
  await ir('/?lang=es', 'es-PE');
  await chrome.esperar('!!window.planoVivo');
  await chrome.evaluar(`(() => {
    const selector = document.querySelector('.cabecera select.idioma');
    selector.value = 'zh';
    selector.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await chrome.esperar('location.pathname === "/zh/" && localStorage.getItem("plano-vivo:idioma") === "zh"');
  await ir('/', 'zh-Hans-CN');
  await ir('/?lang=en', 'en-US');
} finally {
  await apagar();
}
