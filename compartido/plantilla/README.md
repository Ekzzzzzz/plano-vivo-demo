# Plantilla de lotes y validador

Los archivos `ejemplos/plantilla-ejemplo.xlsx` y `ejemplos/plantilla-ejemplo.csv` contienen todos los lotes de `brisas-de-arenisca`, el proyecto **ficticio** de la demo, con sus áreas, estados, precios y planes inventados (como los descargaría el panel). Para mostrar la importación en la demo:

- `ejemplos/demo-importacion-10-cambios.xlsx` cambia 10 lotes de la etapa 2: dos separados pasan a vendido, dos disponibles pasan a separado y seis suben de precio (+4 %, con sus cuotas). Sin «Exportado en»: se aplica sobre los lotes tal como los carga la semilla.
- `ejemplos/demo-importacion-con-error.xlsx` es el mismo archivo con dos errores típicos (un precio escrito con «S/» y coma de miles, y el estado «Vendio»): el validador los señala por fila y columna y no deja importar.

`catalogo.json` lo escribe `node demo/generar/generar.mjs` (desde la raíz) y luego ese mismo comando corre `generar.py`. Consulta [reglas.md](reglas.md) antes de editar o integrar.

Desde esta carpeta, con Node 24 y Python 3.14:

```sh
node --test --test-isolation=none pruebas/validar.test.ts
python3.14 generar.py
node validar.ts ejemplos/plantilla-ejemplo.xlsx
node validar.ts ejemplos/plantilla-ejemplo.csv
```

Desde la raíz: `npm run prueba -w compartido/plantilla`. Las pruebas de la segunda opinión del plan (`pruebas/segunda-opinion.test.ts`) son criterio de T09 y todavía fallan: se corren aparte con `npm run prueba:segunda-opinion -w compartido/plantilla`.

El generador vuelve a crear las dos plantillas y los archivos de prueba (`pruebas/ejemplos/`) desde `catalogo.json`. El CLI escribe el JSON del contrato en salida estándar cuando puede validarlo. Escribe los diagnósticos en salida de error y devuelve código 1 si hay algún error. Los avisos requieren confirmación en el panel. Para CSV, el CLI solo necesita Node.

Para llevar las reglas al panel, conecta los lectores a `validarTabla` en `reglas.ts`. El servidor también debe cotejar los cambios con el catálogo y el estado actuales antes de guardarlos.
