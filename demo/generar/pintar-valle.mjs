// Filtro RGBA usado por suelo.py. Recibe un bloque crudo de Pillow por stdin.
import { readFileSync, writeFileSync } from "node:fs";
import { crearValle } from "./valle.ts";
import { pintarValle } from "./aereo.ts";
const [ventana, origen] = process.argv.slice(2).map(s => JSON.parse(s));
const imagen = readFileSync(0);
const pixeles = new Uint8ClampedArray(imagen.buffer, imagen.byteOffset, imagen.length);
if (imagen.length !== ventana.w * ventana.h * 4) throw new Error("Bloque RGBA incompleto");
pintarValle(pixeles, ventana, crearValle(origen));
writeFileSync(1, imagen);
