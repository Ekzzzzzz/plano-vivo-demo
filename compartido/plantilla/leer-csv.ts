import type { Diagnostico, Fila } from './reglas.ts';

function decodificar(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true }).decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true }).decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) throw error;
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

function separadorDeCabecera(texto: string): string {
  const candidatos = new Map([[';', 0], [',', 0], ['\t', 0]]);
  let entreComillas = false;
  for (const caracter of texto) {
    if (caracter === '\n' || caracter === '\r') break;
    if (caracter === '"') entreComillas = !entreComillas;
    if (!entreComillas && candidatos.has(caracter)) {
      candidatos.set(caracter, candidatos.get(caracter)! + 1);
    }
  }
  return [...candidatos].reduce((mayor, actual) => actual[1] > mayor[1] ? actual : mayor)[0];
}

export function leerCsv(bytes: Uint8Array): { filas: Fila[]; diagnosticos: Diagnostico[] } {
  let texto: string;
  try {
    texto = decodificar(bytes).replace(/\r\n?/g, '\n');
  } catch {
    return { filas: [], diagnosticos: [{
      nivel: 'error', codigo: 'CSV_CODIFICACION', fila: null, columna: null,
      mensaje: 'No se pudo leer la codificación. Vuelve a guardar el archivo como CSV UTF-8.',
    }] };
  }
  if (texto.includes('\0')) {
    return { filas: [], diagnosticos: [{
      nivel: 'error', codigo: 'CSV_CODIFICACION', fila: null, columna: null,
      mensaje: 'El archivo contiene caracteres ilegibles. Vuelve a guardarlo como CSV UTF-8.',
    }] };
  }

  const separador = separadorDeCabecera(texto);
  const filas: Fila[] = [];
  let celdas: string[] = [];
  let campo = '';
  let fase: 'texto' | 'comillas' | 'cerrado' = 'texto';
  let linea = 1;
  let inicioFila = 1;
  let comenzoCampo = false;

  function error(codigo: string, mensaje: string) {
    return { filas: [], diagnosticos: [{
      nivel: 'error' as const, codigo, fila: inicioFila, columna: `Columna ${celdas.length + 1}`, mensaje,
    }] };
  }

  function cerrarCampo() {
    celdas.push(campo);
    campo = '';
    fase = 'texto';
    comenzoCampo = false;
  }

  for (let i = 0; i < texto.length; i++) {
    const caracter = texto[i];
    if (fase === 'comillas') {
      if (caracter !== '"') campo += caracter;
      else if (texto[i + 1] === '"') {
        campo += '"';
        i++;
      } else fase = 'cerrado';
    } else if (caracter === separador || caracter === '\n') {
      cerrarCampo();
      if (celdas.length > 64) return error('ARCHIVO_LIMITE', 'El archivo tiene demasiadas columnas. Usa la plantilla original.');
      if (caracter === '\n') {
        filas.push({ fila: inicioFila, celdas });
        if (filas.length > 20000) return error('ARCHIVO_LIMITE', 'El archivo tiene más de 20 000 filas. Divide la carga.');
        celdas = [];
        inicioFila = linea + 1;
      }
    } else if (fase === 'cerrado') {
      if (caracter !== ' ') {
        return error('CSV_COMILLAS', 'Después de cerrar las comillas, usa el separador de columnas o termina la fila.');
      }
    } else if (caracter === '"') {
      if (comenzoCampo) return error('CSV_COMILLAS', 'Si el valor lleva comillas, pon el valor completo entre comillas y duplica las comillas interiores.');
      comenzoCampo = true;
      fase = 'comillas';
    } else {
      campo += caracter;
      comenzoCampo = true;
    }
    if (caracter === '\n') linea++;
  }

  if (fase === 'comillas') return error('CSV_COMILLAS', 'Falta cerrar las comillas de este valor.');
  if (comenzoCampo || celdas.length) {
    cerrarCampo();
    if (celdas.length > 64) return error('ARCHIVO_LIMITE', 'El archivo tiene demasiadas columnas. Usa la plantilla original.');
    if (filas.length >= 20000) return error('ARCHIVO_LIMITE', 'El archivo tiene más de 20 000 filas. Divide la carga.');
    filas.push({ fila: inicioFila, celdas });
  }

  return { filas, diagnosticos: [] };
}
