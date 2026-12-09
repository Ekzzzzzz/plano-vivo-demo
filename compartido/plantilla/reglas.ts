import formato from './formato.json' with { type: 'json' };

export const { columnas, estados, plazos } = formato;

export type Celda = string | {
  tipo: 'numero' | 'formula' | 'fecha' | 'moneda' | 'porcentaje' | 'invalida';
  valor?: string;
};
export type Fila = { fila: number; celdas: Celda[] };
export type Diagnostico = {
  nivel: 'error' | 'aviso';
  codigo: string;
  fila: number | null;
  columna: string | null;
  mensaje: string;
};
type Estado = 'disponible' | 'separado' | 'vendido';
type Plan = { meses: number; inicial: number | null; cuota: number | null };
type Lote = {
  fila: number;
  revision_vista?: number;
  codigo: string;
  estado: Estado;
  area_m2: number;
  precio_contado: number | null;
  planes: Plan[];
  nota: string;
};
type Carga = { proyecto: string; exportado_en: string | null; filas: Lote[] };

const estadoPorTexto = new Map(estados.map(estado => [estado.toLowerCase(), estado.toLowerCase() as Estado]));

function texto(celda: Celda | undefined): string | null {
  if (celda === undefined) return '';
  return typeof celda === 'string' ? celda.trim() : null;
}

function fechaValida(valor: string): boolean {
  const partes = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.exec(valor);
  if (!partes) return false;
  const [, anio, mes, dia, hora, minuto, segundo] = partes.map(Number);
  if (anio < 1 || mes < 1 || mes > 12 || dia < 1 || hora > 23 || minuto > 59 || segundo > 59) {
    return false;
  }
  const bisiesto = anio % 4 === 0 && (anio % 100 !== 0 || anio % 400 === 0);
  const diasPorMes = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return dia <= diasPorMes[mes - 1];
}

export function validarTabla(
  filas: readonly Fila[],
  proyecto: string,
  catalogo: ReadonlySet<string>,
): { datos: Carga | null; diagnosticos: Diagnostico[] } {
  const diagnosticos: Diagnostico[] = [];
  function avisar(codigo: string, fila: number | null, indice: number | null, mensaje: string, nivel: Diagnostico['nivel'] = 'error') {
    const columna = indice === null ? null : columnas[indice] ?? `Columna ${indice + 1}`;
    diagnosticos.push({ nivel, codigo, fila, columna, mensaje });
  }

  const [encabezado, ...contenido] = filas;
  if (!encabezado || encabezado.fila !== 1 || encabezado.celdas.every(celda => texto(celda) === '')) {
    avisar('ENCABEZADO_FALTANTE', 1, null, 'Pon los encabezados de la plantilla en la fila 1.');
    return { datos: null, diagnosticos };
  }

  const titulos = encabezado.celdas.map(texto);
  while (titulos.at(-1) === '') titulos.pop();
  const conRevision = titulos.includes('Revisión del lote');
  const esperados = conRevision ? [...columnas, 'Revisión del lote'] : columnas;
  const mismosTitulos = titulos.length === esperados.length && esperados.every(titulo => titulos.includes(titulo));
  for (let indice = 0; indice < Math.max(titulos.length, esperados.length); indice++) {
    if (titulos[indice] === esperados[indice]) continue;
    if (mismosTitulos) {
      avisar('ENCABEZADO_ORDEN', 1, indice, `Aquí debe ir «${esperados[indice]}». Mantén el orden de la plantilla.`);
    } else {
      const mensaje = indice < esperados.length
        ? `Aquí debe decir «${esperados[indice]}». Copia los encabezados de la plantilla.`
        : 'Esta columna sobra. Usa las columnas de la plantilla.';
      avisar('ENCABEZADO_INCORRECTO', 1, indice, mensaje);
    }
  }
  if (diagnosticos.length) return { datos: null, diagnosticos };

  const lotes: Lote[] = [];
  const codigosVistos = new Map<string, number>();
  let exportado: { fila: number; valor: string } | undefined;
  let filasConDatos = 0;

  for (const { fila, celdas } of contenido) {
    if (celdas.every(celda => texto(celda) === '')) continue;
    filasConDatos++;
    const inicioDiagnosticos = diagnosticos.length;
    const sobrante = celdas.findIndex((celda, indice) => indice >= esperados.length && texto(celda) !== '');
    if (sobrante !== -1) {
      avisar('COLUMNAS_SOBRANTES', fila, sobrante, 'Hay datos fuera de las columnas de la plantilla. En CSV, encierra entre comillas los valores que lleven el separador.');
    }

    for (const [indice, celda] of celdas.entries()) {
      if (typeof celda !== 'object') continue;
      if (celda.tipo === 'formula') {
        avisar('FORMULA', fila, indice, 'Borra la fórmula y escribe o pega solo el valor.');
      } else if (celda.tipo === 'invalida') {
        avisar('CELDA_INVALIDA', fila, indice, 'La celda tiene un error de Excel o un valor especial. Escribe el dato como en la plantilla.');
      }
    }

    function leerTexto(indice: number): string | null {
      const valor = texto(celdas[indice]);
      if (valor !== null) return valor;
      const tipo = (celdas[indice] as Exclude<Celda, string>).tipo;
      if (tipo !== 'formula' && tipo !== 'invalida') {
        avisar('TEXTO_REQUERIDO', fila, indice, 'Usa formato Texto y vuelve a escribir el dato como en la plantilla.');
      }
      return null;
    }

    function leerNumero(indice: number, esArea = false): number | null {
      const celda = celdas[indice];
      if (typeof celda === 'object' && celda.tipo !== 'numero') {
        const tipos = {
          fecha: ['NUMERO_FECHA', 'Excel guardó una fecha. Usa formato Texto y vuelve a escribir el dato.'],
          moneda: ['NUMERO_MONEDA', 'Quita el formato de moneda y vuelve a escribir solo el número, sin S/.'],
          porcentaje: ['NUMERO_PORCENTAJE', 'Quita el formato de porcentaje y vuelve a escribir solo el número, sin %.'],
        } as const;
        if (celda.tipo in tipos) {
          const [codigo, mensaje] = tipos[celda.tipo as keyof typeof tipos];
          avisar(codigo, fila, indice, mensaje);
        }
        return null;
      }
      const valor = typeof celda === 'object' ? celda.valor ?? '' : celda?.trim() ?? '';
      if (valor === '') {
        if (esArea) avisar('AREA_FALTANTE', fila, indice, 'Escribe el área del lote en metros cuadrados.');
        return null;
      }
      const decimal = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(valor);
      if (!decimal) {
        avisar('NUMERO_FORMATO', fila, indice, 'Escribe un número sin S/, signos ni separador de miles, con hasta 2 decimales. Ejemplos: 35000 o 35000,50.');
        return null;
      }
      const entero = decimal[1].replace(/^0+(?=\d)/, '');
      const fraccion = (decimal[2] ?? '').padEnd(2, '0');
      const canonico = `${entero}.${fraccion}`;
      const numero = Number(canonico);
      if (entero.length > 13) {
        avisar('NUMERO_RANGO', fila, indice, 'El número es demasiado grande para guardar sus decimales con precisión.');
        return null;
      }
      if (esArea && numero === 0) {
        avisar('AREA_POSITIVA', fila, indice, 'El área del lote debe ser mayor que cero.');
        return null;
      }
      return numero;
    }

    const codigo = leerTexto(0);
    if (codigo !== null) {
      if (!codigo) {
        avisar('CODIGO_FALTANTE', fila, 0, 'Falta el código de lote. Cópialo de la plantilla descargada.');
      } else if (!catalogo.has(codigo)) {
        avisar('LOTE_NO_EXISTE', fila, 0, 'El código no existe en este proyecto. Cópialo de la plantilla descargada.');
      }
      if (codigo) {
        const repetido = codigosVistos.get(codigo);
        if (repetido !== undefined) {
          avisar('LOTE_DUPLICADO', fila, 0, `El lote ya aparece en la fila ${repetido}. Deja una sola fila por lote.`);
        } else {
          codigosVistos.set(codigo, fila);
        }
      }
    }

    const estadoEscrito = leerTexto(1);
    const estado = estadoEscrito === null ? undefined : estadoPorTexto.get(estadoEscrito.toLowerCase());
    if (!estado && estadoEscrito !== null) {
      avisar('ESTADO_INVALIDO', fila, 1, 'Elige Disponible, Separado o Vendido.');
    }

    const area_m2 = leerNumero(2, true);
    const precio_contado = leerNumero(3);
    leerTexto(4); // Comprueba el tipo de Excel antes de conservar el texto original.
    const original = celdas[4];
    const nota = typeof original === 'string' && /[^ \t\r\n]/.test(original)
      ? original.replace(/\r\n?/g, '\n') : '';
    const proyectoDeFila = leerTexto(5);
    if (proyectoDeFila !== null && proyectoDeFila !== proyecto) {
      avisar('PROYECTO_INCORRECTO', fila, 5, 'El proyecto de la fila no coincide con el seleccionado. Usa la plantilla de ese proyecto.');
    }

    const fecha = leerTexto(6);
    if (fecha !== null) {
      if (fecha && !fechaValida(fecha)) {
        avisar('FECHA_EXPORTACION_INVALIDA', fila, 6, 'Deja la fecha que venía al descargar el archivo, en formato ISO con zona horaria, o todas las fechas en blanco.');
      } else if (exportado === undefined) {
        exportado = { fila, valor: fecha };
      } else if (fecha !== exportado.valor) {
        avisar('FECHA_EXPORTACION_DISTINTA', fila, 6, `Usa la misma fecha de descarga en todas las filas. Revisa también la fila ${exportado.fila}.`);
      }
    }

    let revision: number | undefined;
    if (conRevision) {
      const celda = celdas[columnas.length];
      const valor = typeof celda === 'object' && celda.tipo === 'numero' ? celda.valor : texto(celda);
      if (!valor || !/^(0|[1-9]\d*)$/.test(valor) || !Number.isSafeInteger(Number(valor))) {
        avisar('REVISION_INVALIDA', fila, columnas.length, 'Conserva la revisión del lote de la descarga.');
      } else {
        revision = Number(valor);
      }
    }
    const planes: Plan[] = [];
    for (const [posicion, meses] of plazos.entries()) {
      const indice = 7 + 2 * posicion;
      const inicial = leerNumero(indice);
      const cuota = leerNumero(indice + 1);
      if (inicial !== null || cuota !== null) planes.push({ meses, inicial, cuota });
    }

    if (diagnosticos.length === inicioDiagnosticos && codigo && estado && area_m2 !== null) {
      if (precio_contado === 0) {
        avisar('PRECIO_CERO', fila, 3, 'El precio de contado quedará en S/ 0. Confirma que es lo que quieres guardar.', 'aviso');
      }
      const lote: Lote = { fila, codigo, estado, area_m2, precio_contado, planes, nota };
      if (revision !== undefined) lote.revision_vista = revision;
      lotes.push(lote);
    }
  }

  if (filasConDatos === 0) {
    avisar('SIN_LOTES', null, null, 'Añade al menos una fila de la plantilla descargada.');
  }
  const datos = diagnosticos.some(diagnostico => diagnostico.nivel === 'error')
    ? null
    : { proyecto, exportado_en: exportado?.valor || null, filas: lotes };
  return { datos, diagnosticos };
}
