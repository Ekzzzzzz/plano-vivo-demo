// Interactúa con los controles y manejadores de la vista real sin abrir un navegador.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { vistaLotes } from '../src/vistas/lotes.ts';

class Elemento {
  hijos = [];
  atributos = {};
  eventos = {};
  value = '';
  constructor(etiqueta) { this.etiqueta = etiqueta; }
  setAttribute(k, v) {
    this.atributos[k] = v;
    if (k === 'value') this.value = v;
    if (k === 'checked') this.checked = true;
  }
  append(...hijos) {
    this.hijos.push(...hijos);
    if (this.etiqueta === 'textarea') this.value = hijos.join('');
  }
  replaceChildren(...hijos) { this.hijos = hijos; }
  addEventListener(evento, fn) { this.eventos[evento] = fn; }
  buscar(predicado) {
    if (predicado(this)) return this;
    for (const hijo of this.hijos) {
      if (!(hijo instanceof Elemento)) continue;
      const encontrado = hijo.buscar(predicado);
      if (encontrado) return encontrado;
    }
  }
  querySelector(etiqueta) { return this.buscar(e => e.etiqueta === etiqueta); }
  showModal() {}
  close() { this.eventos.close(); }
  remove() {}
}

function documentoDePrueba(t) {
  const cuerpo = new Elemento('body');
  globalThis.Node = Elemento;
  const documento = { body: cuerpo, createElement: e => new Elemento(e) };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: documento });
  t.after(() => { delete globalThis.document; delete globalThis.Node; });
  return cuerpo;
}

test('segundo guardado conserva el precio ajeno y solo recupera una nota en conflicto por decisión explícita', async t => {
  const cuerpo = documentoDePrueba(t);
  const original = { codigo: 'S1-A-1', manzana: 'A', lote: '1', sector: 'S1', estado: 'disponible',
    precio_contado: 50000, area_m2: 100, planes: [{ meses: 12, inicial: 100, cuota: 10 }], nota: null, revision: 2 };
  const vigente = { ...original, precio_contado: 55000, planes: [{ meses: 12, inicial: 120, cuota: 10 }], nota: 'Nota vigente', revision: 3 };
  const llamadas = [];
  const ctx = { proyecto: { proyecto: 'arena' }, lotes: [original], avisar() {}, fallar: e => { throw e; },
    datos: { guardarLote: async (_p, _c, revision, cambios) => {
      llamadas.push({ revision, cambios });
      return { conflicto: llamadas.length === 1, vigente };
    } } };
  const vista = vistaLotes(ctx);
  vista.buscar(e => e.atributos['data-codigo'] === original.codigo).eventos.click();
  const id = clave => cuerpo.buscar(e => e.atributos.id === clave);
  const importe = etiqueta => cuerpo.buscar(e => e.atributos['aria-label'] === etiqueta);
  const radio = valor => cuerpo.buscar(e => e.atributos.type === 'radio' && e.value === valor);
  radio('disponible').checked = false;
  radio('separado').checked = true;
  id('nota').value = 'Mi nota';
  importe('Cuota 12 meses').value = '11';
  const guardar = () => cuerpo.querySelector('form').eventos.submit({ preventDefault() {} });
  await guardar();
  assert.deepEqual(llamadas[0], { revision: 2, cambios: { estado: 'separado', nota: 'Mi nota', planes: [{ meses: 12, inicial: 100, cuota: 11 }] } });
  assert.equal(id('precio').value, '55000');
  assert.equal(id('nota').value, 'Nota vigente');
  assert.equal(importe('Inicial 12 meses').value, '120');
  assert.equal(importe('Cuota 12 meses').value, '11');
  cuerpo.buscar(e => e.etiqueta === 'button' && e.hijos.includes('Usar mi valor: Mi nota')).eventos.click();
  await guardar();
  assert.deepEqual(llamadas[1], { revision: 3, cambios: { estado: 'separado', nota: 'Mi nota', planes: [{ meses: 12, inicial: 120, cuota: 11 }] } });
});

test('el panel permite llegar al último lote y vuelve a la primera página al filtrar', t => {
  documentoDePrueba(t);
  const lotes = Array.from({ length: 1101 }, (_, i) => ({
    codigo: `S1-A-${i + 1}`, manzana: 'A', sector: 'S1', lote: String(i + 1), area_m2: 100, estado: 'disponible',
  }));
  const vista = vistaLotes({ lotes });
  const siguiente = vista.buscar(e => e.etiqueta === 'button' && e.hijos.includes('Siguiente'));
  for (let i = 0; i < 11; i++) siguiente.eventos.click();
  assert.equal(siguiente.disabled, true);
  assert.ok(vista.buscar(e => e.atributos['data-codigo'] === 'S1-A-1101'));
  vista.buscar(e => e.atributos.id === 'buscar-lote').eventos.input({ target: { value: 'S1-A-1099' } });
  assert.ok(vista.buscar(e => e.atributos['data-codigo'] === 'S1-A-1099'));
  assert.equal(vista.querySelector('nav').hidden, true);
});
