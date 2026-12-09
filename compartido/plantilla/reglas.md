# Actualizar lotes con Excel o CSV

## Para el equipo comercial

1. Descarga el archivo del proyecto desde el panel. Para editar, abre la hoja **Lotes** y conserva la primera fila, el nombre de la hoja y el orden de las columnas. Cada fila que subas actualiza un lote. Puedes cargar solo las filas que quieras cambiar.
2. Deja igual el **Código de lote**, el **Proyecto** y **Exportado en**. En Excel tienen fondo gris. Usa una sola fila por lote. Si el panel indica que el código no existe, vuelve a copiarlo de la descarga.
3. En **Estado**, elige **Disponible**, **Separado** o **Vendido**. Escríbelo completo. `Vendio` se rechaza.
4. En **Área (m²)**, escribe un número mayor que cero. Ejemplos válidos: `120`, `138,8` y `120.50`. En **Precio contado**, escribe los soles como `35000` o `35000,50`. Evita escribir `35,000`, `35.000`, `S/ 35000`, `1.234,50` o fórmulas. El precio en blanco se guarda sin importe. Si escribes cero, el panel te pide confirmarlo.
5. **Nota interna** es un texto opcional para el equipo. Queda fuera de la web pública. Puedes dejar filas enteras en blanco. Dentro de una fila de lote, conserva los campos que quieras mantener.
6. Si editas cuotas, abre el grupo de columnas con **+** a la derecha de Excel. Hay **Inicial** y **Cuota** para 12, 24, 36 y 48 meses. Si ambas casillas de un plazo están vacías, el archivo indica que el lote queda sin ese plan. Si solo una está vacía, ese importe queda sin definir. Revisa los planes de cada lote antes de confirmar.
7. Guarda como **Libro de Excel (.xlsx)**. Si te piden CSV, selecciona la hoja **Lotes** y guarda como **CSV UTF-8**. Si Excel te avisa que solo guardará la hoja activa, comprueba que sea **Lotes**. Si el panel marca un error, corrige la fila y columna indicadas y vuelve a subir el archivo.

Conserva el formato **Texto** de la plantilla y usa **Pegar valores** cuando copies datos. Si Excel convirtió un dato en fecha, porcentaje, moneda o número, restaura el formato **Texto** y vuelve a escribirlo como en los ejemplos. Al editar sobre una celda con formato Número, Excel en español puede guardar `35,000` como el número `35`. Una vez que Excel lo guarda así, el archivo solo tiene `35`. Revisa el importe en la vista previa del panel.

La plantilla de ejemplo trae los 623 lotes de S1 con precios y estados inventados. Al trabajar con datos reales, usa el archivo descargado del panel.

## Para implementar el importador

**Entrada.** La hoja `Lotes` del XLSX o el contenido completo del CSV. Los 15 encabezados de la fila 1 están en [formato.json](formato.json). T09 añade al final de las descargas la columna opcional `Revisión del lote`. Cuando existe debe contener un entero seguro por fila, que se entrega como `revision_vista`. Se comparan literalmente después de quitar espacios exteriores, incluido el espacio no separable. Se admiten celdas vacías a la derecha. Una fila enteramente en blanco se ignora, incluso entre dos lotes. En XLSX se leen también las filas ocultas o filtradas. En CSV, `fila` cuenta la línea física donde empieza el registro. Una nota entre comillas que ocupa dos líneas mueve en una línea el número del siguiente registro.

**CSV.** Detecta punto y coma, coma o tabulación según el encabezado. Admite CRLF, LF y CR, UTF-8 con o sin BOM, Windows-1252 y UTF-16 con BOM. Si un valor contiene el separador, comillas o saltos de línea, delimítalo con comillas dobles y duplica sus comillas internas. Con CSV separado por comas, el valor decimal `35000,50` debe ir entre comillas. Un archivo con CSV y comas decimales es más fácil de leer si usa punto y coma como separador de columnas.

**Tipos y precisión.** Las celdas de texto se recortan por los bordes, salvo las notas con contenido, que conservan sus espacios. Los códigos conservan mayúsculas y caracteres interiores. El estado se compara sin distinguir mayúsculas y se emite en minúsculas. Se admiten importes escritos como texto si pasan la regla numérica. En texto se exige un número decimal sin signos, símbolo ni agrupación de miles y con hasta dos decimales. Para un número nativo XLSX se interpreta el decimal conforme a las 15 cifras significativas que conserva Excel. Se acepta su representación interna en notación científica y se reduce el ruido de serialización, como `120.50000000000001`. Se admiten hasta 13 dígitos enteros, más dos decimales, para conservar las centésimas en Excel y JSON. El lector distingue fórmulas (aunque tengan resultado guardado), fechas, importes con formato de moneda, porcentajes y tipos de error o booleanos. CSV conserva texto y no tiene tipos ni fórmulas de celda.

**Contrato de salida.** Si hay errores, `datos` es `null` y se rechaza el archivo completo. Con solo avisos, la vista previa recibe los datos y los avisos. Debe pedir confirmación antes de aplicar los cambios. Los importes vacíos se devuelven como `null`, la nota vacía como `""` y los planes en orden de plazo. Cuando inicial y cuota están vacías se omite ese plan. El importador conserva los plazos omitidos. T09 debe pedir el reemplazo explícito para borrarlos. Todas las filas deben llevar exactamente el mismo texto de fecha de exportación, o todas en blanco (se emite `null`). La fecha válida lleva hora, segundos y zona, por ejemplo `2026-12-09T10:00:00-05:00`, y admite hasta seis dígitos de fracción de segundo y un desfase máximo de ±14:00. El proyecto lo selecciona el panel y se comprueba contra las filas y el catálogo. La lista de códigos procede del plano; en el ejemplo son los del masterplan ficticio de la demo (`S1-A-1`, `S2-M-14`…).

**Integración.** `validarTabla(filas, proyecto, catalogo)` recibe las filas tipadas por el lector y un `ReadonlySet<string>` del proyecto. Devuelve diagnósticos con `nivel`, `codigo`, `fila`, `columna` y `mensaje`. El texto de una fecha en el archivo es editable. Para comprobar cambios concurrentes, coteja la descarga contra una exportación registrada por el servidor o contra versiones de cada lote. Si falta ese respaldo, mantén el archivo en vista previa hasta que el usuario descargue datos vigentes. Muestra las diferencias de precio y planes antes de guardar, especialmente bajas de importe y de planes.

### Errores que bloquean

| Código | Cuándo aparece |
| --- | --- |
| `ENCABEZADO_FALTANTE` | Falta la fila 1 con los encabezados. |
| `ENCABEZADO_ORDEN` | Están los mismos encabezados en otro orden. |
| `ENCABEZADO_INCORRECTO` | Un encabezado cambió, falta, se repite o sobra. |
| `COLUMNAS_SOBRANTES` | Una fila tiene datos a la derecha de las columnas de la plantilla. |
| `SIN_LOTES` | El archivo solo trae los encabezados o filas vacías. |
| `CODIGO_FALTANTE` | Hay datos en la fila sin código de lote. |
| `LOTE_NO_EXISTE` | El código no pertenece al catálogo del proyecto seleccionado. |
| `LOTE_DUPLICADO` | El código ya apareció. El mensaje indica la primera fila. |
| `ESTADO_INVALIDO` | El estado falta o difiere de las tres opciones. |
| `AREA_FALTANTE` | El área está vacía. |
| `AREA_POSITIVA` | El área es cero. |
| `NUMERO_FORMATO` | Un área o importe no cumple el formato decimal. Incluye negativos. |
| `NUMERO_RANGO` | El número es demasiado grande para representar el importe con precisión. |
| `NUMERO_FECHA` | Excel guardó una fecha en una columna numérica. |
| `NUMERO_MONEDA` | Una celda numérica viene con formato de moneda de Excel. |
| `NUMERO_PORCENTAJE` | Una celda numérica viene con formato de porcentaje de Excel. |
| `TEXTO_REQUERIDO` | Excel guardó un valor de otro tipo en una columna de texto. |
| `FORMULA` | Una celda de Excel contiene una fórmula. |
| `CELDA_INVALIDA` | Una celda tiene un error de Excel o un tipo especial como verdadero/falso. |
| `PROYECTO_INCORRECTO` | Falta el proyecto en la fila o difiere del seleccionado. |
| `FECHA_EXPORTACION_INVALIDA` | La fecha en texto es inválida o no tiene el formato de exportación acordado. |
| `FECHA_EXPORTACION_DISTINTA` | Se mezclaron distintos textos de fecha o fechas con celdas vacías. |
| `CSV_CODIFICACION` | El CSV contiene bytes nulos o una secuencia inválida para el BOM indicado. |
| `CSV_COMILLAS` | El CSV tiene comillas que no se pueden interpretar. |
| `XLSX_HOJA` | El Excel no tiene una hoja llamada `Lotes`. |
| `CELDAS_COMBINADAS` | Hay celdas combinadas en `Lotes`. |
| `XLSX_LECTURA` | El lector no puede abrir o interpretar el XLSX. |
| `ARCHIVO_LIMITE` | Se superan 10 MiB de archivo, 20 000 filas, 64 columnas del lector o 16 MiB descomprimidos de una parte XML. |
| `USO`, `TIPO_ARCHIVO`, `ARCHIVO_LECTURA`, `LECTOR_XLSX`, `PROYECTO_SIN_CATALOGO` | El comando está incompleto, la extensión no corresponde, el archivo no abre, falta el intérprete de Excel o el catálogo no contiene el proyecto. |

### Aviso que pide confirmación

| Código | Cuándo aparece |
| --- | --- |
| `PRECIO_CERO` | El lote quedará con precio de contado de S/ 0. Si el importe no aplica, se puede dejar la celda en blanco. |
