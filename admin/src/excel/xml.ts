// Analizador XML mínimo para las partes de un .xlsx (el mismo en el navegador y en Node, sin DOMParser).
// Resuelve espacios de nombres, entidades predefinidas y numéricas, CDATA y comentarios. Rechaza DOCTYPE y
// ENTITY (como leer_xlsx.py): un .xlsx legítimo no los usa y abren la puerta a expansiones de entidades.

export type Elemento = {
  /** Nombre local, sin prefijo. */
  nombre: string;
  /** Espacio de nombres del elemento ('' si no tiene). */
  ns: string;
  /** Atributos sin espacio de nombres, por nombre local. */
  atributos: Map<string, string>;
  /** Atributos con espacio de nombres, como `{ns}nombre`. */
  atributosNs: Map<string, string>;
  hijos: Elemento[];
  /** Texto antes del primer hijo (como `.text` de ElementTree). */
  texto: string;
};

export class ErrorXml extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'ErrorXml';
  }
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace';

function decodificarEntidades(texto: string): string {
  if (!texto.includes('&')) return texto;
  return texto.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*)?(;)?/g, (_todo, nombre?: string, fin?: string) => {
    if (!nombre || !fin) throw new ErrorXml('Entidad sin terminar');
    if (nombre === 'lt') return '<';
    if (nombre === 'gt') return '>';
    if (nombre === 'amp') return '&';
    if (nombre === 'quot') return '"';
    if (nombre === 'apos') return "'";
    if (!nombre.startsWith('#')) throw new ErrorXml('Entidad desconocida');
    const codigo = nombre.startsWith('#x') ? parseInt(nombre.slice(2), 16) : parseInt(nombre.slice(1), 10);
    if (!Number.isFinite(codigo) || codigo > 0x10ffff) throw new ErrorXml('Carácter inválido');
    return String.fromCodePoint(codigo);
  });
}

const NOMBRE = /^[A-Za-z_][\w.:-]*/;

export function analizarXml(fuente: string): Elemento {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(fuente.replace(/\0/g, ''))) throw new ErrorXml('Declaración XML no admitida');
  const texto = fuente.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const pila: { elemento: Elemento; espacios: Map<string, string>; qname: string }[] = [];
  let raiz: Elemento | null = null;
  let i = 0;

  function agregarTexto(t: string) {
    const actual = pila.at(-1);
    if (!actual) {
      if (t.trim()) throw new ErrorXml('Texto fuera del elemento raíz');
      return;
    }
    // Como ElementTree: el texto que sigue a un hijo es su "tail" y no cuenta en `.texto` del padre.
    if (actual.elemento.hijos.length === 0) actual.elemento.texto += t;
  }

  while (i < texto.length) {
    const menor = texto.indexOf('<', i);
    if (menor === -1) { agregarTexto(decodificarEntidades(texto.slice(i))); break; }
    if (menor > i) agregarTexto(decodificarEntidades(texto.slice(i, menor)));
    if (texto.startsWith('<!--', menor)) {
      const fin = texto.indexOf('-->', menor + 4);
      if (fin === -1) throw new ErrorXml('Comentario sin cerrar');
      i = fin + 3;
    } else if (texto.startsWith('<![CDATA[', menor)) {
      const fin = texto.indexOf(']]>', menor + 9);
      if (fin === -1) throw new ErrorXml('CDATA sin cerrar');
      agregarTexto(texto.slice(menor + 9, fin));
      i = fin + 3;
    } else if (texto.startsWith('<?', menor)) {
      const fin = texto.indexOf('?>', menor + 2);
      if (fin === -1) throw new ErrorXml('Instrucción sin cerrar');
      i = fin + 2;
    } else if (texto.startsWith('</', menor)) {
      const fin = texto.indexOf('>', menor);
      if (fin === -1) throw new ErrorXml('Etiqueta sin cerrar');
      const nombre = texto.slice(menor + 2, fin).trim();
      const abierto = pila.pop();
      if (!abierto || abierto.qname !== nombre) throw new ErrorXml('Etiquetas cruzadas');
      i = fin + 1;
    } else {
      // Etiqueta de apertura: nombre, atributos y quizá "/>".
      let j = menor + 1;
      const nombre = NOMBRE.exec(texto.slice(j, j + 256))?.[0];
      if (!nombre) throw new ErrorXml('Nombre de etiqueta inválido');
      j += nombre.length;
      const crudos: [string, string][] = [];
      let autocerrado = false;
      for (;;) {
        while (/\s/.test(texto[j] ?? '')) j++;
        if (texto[j] === '>') { j++; break; }
        if (texto.startsWith('/>', j)) { j += 2; autocerrado = true; break; }
        const atributo = NOMBRE.exec(texto.slice(j, j + 256))?.[0];
        if (!atributo) throw new ErrorXml('Atributo inválido');
        j += atributo.length;
        while (/\s/.test(texto[j] ?? '')) j++;
        if (texto[j] !== '=') throw new ErrorXml('Falta = en un atributo');
        j++;
        while (/\s/.test(texto[j] ?? '')) j++;
        const comilla = texto[j];
        if (comilla !== '"' && comilla !== "'") throw new ErrorXml('Falta la comilla de un atributo');
        const cierre = texto.indexOf(comilla, j + 1);
        if (cierre === -1) throw new ErrorXml('Atributo sin cerrar');
        const valor = texto.slice(j + 1, cierre);
        if (valor.includes('<')) throw new ErrorXml('< dentro de un atributo');
        crudos.push([atributo, decodificarEntidades(valor.replace(/[\t\n]/g, ' '))]);
        j = cierre + 1;
      }
      const padre = pila.at(-1);
      const espacios = new Map(padre?.espacios ?? [['xml', XML_NS]]);
      for (const [clave, valor] of crudos) {
        if (clave === 'xmlns') espacios.set('', valor);
        else if (clave.startsWith('xmlns:')) espacios.set(clave.slice(6), valor);
      }
      const resolver = (qname: string, esAtributo: boolean): [string, string] => {
        const dos = qname.indexOf(':');
        if (dos === -1) return [esAtributo ? '' : espacios.get('') ?? '', qname];
        const prefijo = qname.slice(0, dos);
        const ns = espacios.get(prefijo);
        if (ns === undefined) throw new ErrorXml(`Prefijo sin declarar: ${prefijo}`);
        return [ns, qname.slice(dos + 1)];
      };
      const [ns, local] = resolver(nombre, false);
      const elemento: Elemento = { nombre: local, ns, atributos: new Map(), atributosNs: new Map(), hijos: [], texto: '' };
      for (const [clave, valor] of crudos) {
        if (clave === 'xmlns' || clave.startsWith('xmlns:')) continue;
        const [nsAtributo, localAtributo] = resolver(clave, true);
        if (nsAtributo) elemento.atributosNs.set(`{${nsAtributo}}${localAtributo}`, valor);
        else elemento.atributos.set(localAtributo, valor);
      }
      if (padre) padre.elemento.hijos.push(elemento);
      else if (raiz) throw new ErrorXml('Más de un elemento raíz');
      else raiz = elemento;
      if (!autocerrado) pila.push({ elemento, espacios, qname: nombre });
      i = j;
    }
  }
  if (pila.length) throw new ErrorXml('Documento incompleto');
  if (!raiz) throw new ErrorXml('Documento vacío');
  return raiz;
}

/** Hijos directos con ese nombre local (como `findall("{*}nombre")`). */
export function hijos(elemento: Elemento | undefined, nombre: string): Elemento[] {
  return elemento ? elemento.hijos.filter(h => h.nombre === nombre) : [];
}

/** Primer hijo directo con ese nombre local (como `find("{*}nombre")`). */
export function hijo(elemento: Elemento | undefined, nombre: string): Elemento | undefined {
  return elemento?.hijos.find(h => h.nombre === nombre);
}

/** Sigue un camino de nombres locales: `ruta(e, 'sheets', 'sheet')` = `findall("{*}sheets/{*}sheet")`. */
export function ruta(elemento: Elemento, ...nombres: string[]): Elemento[] {
  let actuales = [elemento];
  for (const nombre of nombres) actuales = actuales.flatMap(e => hijos(e, nombre));
  return actuales;
}
