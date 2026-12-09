import { closeSync, fstatSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { leerCsv } from './leer-csv.ts';
import { validarTabla, type Diagnostico, type Fila } from './reglas.ts';

function escribirDiagnostico(diagnostico: Diagnostico) {
  const { nivel, codigo, fila, columna, mensaje } = diagnostico;
  const lugar = [fila === null ? null : `fila ${fila}`, columna].filter(Boolean).join(', ');
  writeFileSync(2, `${nivel === 'error' ? 'Error' : 'Aviso'} [${codigo}]${lugar ? ` (${lugar})` : ''}: ${mensaje}\n`);
}

function fallar(codigo: string, mensaje: string): never {
  escribirDiagnostico({ nivel: 'error', codigo, fila: null, columna: null, mensaje });
  process.exit(1);
}

const [archivo, opcion, proyectoElegido, ...sobrantes] = process.argv.slice(2);
if (!archivo || sobrantes.length || (opcion !== undefined && (opcion !== '--proyecto' || !proyectoElegido))) {
  fallar('USO', 'Usa node validar.ts archivo.xlsx [--proyecto brisas-de-arenisca] o indica un archivo .csv.');
}
const extension = extname(archivo).toLowerCase();
if (extension !== '.csv' && extension !== '.xlsx') fallar('TIPO_ARCHIVO', 'Elige un archivo con extensión .xlsx o .csv.');

type Catalogo = { proyecto: string; lotes: { codigo: string; area_m2: number }[] };
const catalogo: Catalogo = JSON.parse(readFileSync(new URL('./catalogo.json', import.meta.url), 'utf8'));
const proyecto = proyectoElegido ?? catalogo.proyecto;
if (proyecto !== catalogo.proyecto) fallar('PROYECTO_SIN_CATALOGO', 'El proyecto seleccionado no tiene catálogo en esta copia del validador.');

let descriptor: number;
try {
  descriptor = openSync(archivo, 'r');
} catch {
  fallar('ARCHIVO_LECTURA', 'No se pudo abrir el archivo. Revisa su nombre y ubicación.');
}

function leerArchivo(descriptor: number): { filas: Fila[]; diagnosticos: Diagnostico[] } {
  const datosArchivo = fstatSync(descriptor);
  if (!datosArchivo.isFile()) fallar('ARCHIVO_LECTURA', 'Elige un archivo guardado en el equipo.');
  if (datosArchivo.size > 10 * 1024 * 1024) fallar('ARCHIVO_LIMITE', 'El archivo supera 10 MiB. Divide la carga.');
  if (extension === '.csv') return leerCsv(readFileSync(descriptor));
  const lector = fileURLToPath(new URL('./leer_xlsx.py', import.meta.url));
  const proceso = spawnSync('python3.14', [lector], {
    stdio: [descriptor, 'pipe', 'pipe'], encoding: 'utf8', timeout: 15000, maxBuffer: 32 * 1024 * 1024,
  });
  if (proceso.error || proceso.status !== 0) {
    if ((proceso.error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
      fallar('LECTOR_XLSX', 'Instala Python 3.14 para leer archivos Excel con este validador.');
    }
    fallar('XLSX_LECTURA', 'No se pudo leer el Excel. Vuelve a guardarlo como .xlsx o divide la carga.');
  }
  return JSON.parse(proceso.stdout);
}

let lectura: { filas: Fila[]; diagnosticos: Diagnostico[] };
try {
  lectura = leerArchivo(descriptor);
} catch {
  fallar('ARCHIVO_LECTURA', 'No se pudo leer el archivo. Revisa que esté guardado correctamente.');
} finally {
  closeSync(descriptor);
}

if (lectura.diagnosticos.length) {
  lectura.diagnosticos.forEach(escribirDiagnostico);
  process.exit(1);
}
const resultado = validarTabla(lectura.filas, proyecto, new Set(catalogo.lotes.map(({ codigo }) => codigo)));
resultado.diagnosticos.forEach(escribirDiagnostico);
if (resultado.datos === null) process.exit(1);
writeFileSync(1, JSON.stringify(resultado.datos, null, 2) + '\n');
