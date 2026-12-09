# Conversión de planos por sector

Requiere Python 3.14 y su biblioteca estándar. Desde la raíz del repo, con el ejemplo completo:

```sh
mkdir -p .tmp
python3.14 -B planos/convertir_plano.py planos/ejemplos/sector-compartido/S1.svg planos/ejemplos/sector-compartido/hitos.json planos/ejemplos/sector-compartido/catalogo.json --salida .tmp/convertido > .tmp/informe.json
```

El comando comprueba el catálogo, los hitos, las áreas y el tamaño antes de dejar el archivo `S1.<hash>.geojson` en la carpeta de salida. El hash son los primeros 16 caracteres del SHA-256 del archivo completo. La salida estándar es un informe JSON con el nombre, los bytes sin comprimir, los residuos de cada hito y las áreas del catálogo, dibujo y GeoJSON por lote. Si falla una comprobación, sale con código 1, indica el problema en stderr y conserva las salidas anteriores. Los DXF se pasan en la misma posición que el SVG.

El verificador conserva la interfaz que usa la base. También acepta un SVG con metadatos de proyecto y sector y los códigos como IDs dentro de `<g id="lotes">`.

```sh
python3.14 -IB planos/verificar_plano.py planos/ejemplos/sector-compartido/catalogo.json S1 planos/ejemplos/sector-compartido/S1.svg
npm run prueba -w planos
npm run test
```

## Sector de prueba compartido

La ruta fija es [`ejemplos/sector-compartido/sector.json`](ejemplos/sector-compartido/sector.json). El archivo señala, con rutas relativas a su directorio, la geometría con hash, el catálogo y el JSON público v2. Es la etapa 1 (sector S1) de `brisas-de-arenisca`, el proyecto **ficticio** de la demo: todo (dibujo, áreas, estados, importes e hitos) lo genera `node demo/generar/generar.mjs` desde el mismo masterplan que usa la web, y luego este conversor lo pasa a GeoJSON. Las áreas del catálogo son las del dibujo, con dos decimales. El hito de verificación lleva un desplazamiento sintético de 0,144 m. Además, cinco lotes tienen casos de borde para las pruebas de integración (en la demo esos lotes tienen datos normales):

| Código | Caso para integrar |
|---|---|
| `S1-A-1` | Disponible, con precio y cuatro planes completos |
| `S1-A-2` | Disponible, precio `null` y lista de planes vacía |
| `S1-A-3` | Disponible, precio `0` y plan de 36 meses con inicial `null` |
| `S1-A-4` | Separado, área visible y campos de precios ocultos |
| `S1-A-5` | Vendido, área y campos de precios ocultos |

La colección principal contiene los lotes, con el mismo código en `feature.id` y `properties.id`. El miembro adicional `contexto` contiene otra `FeatureCollection` para la fuente cartográfica de manzanas, calles y áreas comunes, identificadas por `properties.capa`. Cuando el SVG trae `data-nombre`, el contexto conserva ese rótulo. El estado, el área pública y los precios se consultan en el JSON v2 por código. Las columnas de conciliación de T15 están en `catalogo.json`, separado del JSON público.

[`ejemplos/cad/`](ejemplos/cad/) trae un recorte de la manzana A de S1 (16 lotes) con coordenadas UTM en metros, capas CAD, `LWPOLYLINE` y `POLYLINE`, `TEXT`, `MTEXT`, bloques con atributos, `LINE`, `ARC`, `CIRCLE`, hitos como `POINT` (destinos en longitud/latitud, el de verificación con 0,109 m de error sintético) y su propio catálogo. También lo escribe el generador de la demo. En `S1-abierto.dxf` se alteró el indicador de cierre del primer lote. El comando debe indicar `contorno abierto en lotes` y la línea del DXF.

## Qué pedir al área de diseño

- Un SVG vectorial o DXF ASCII en espacio modelo por cada sector, con los nombres oficiales del proyecto y del sector. Exportar en metros, en 2D, y entregar el dibujo junto con los hitos y el catálogo de la misma revisión. El conversor acepta `m`, `cm`, `mm`, `ft`, `in` y `dm` si se declaran en el archivo de hitos. Si el DXF declara `$INSUNITS`, debe coincidir.
- Capas separadas `LOTES`, `MANZANAS`, `CALLES`, `AREAS_COMUNES` y `TEXTOS`. El SVG admite grupos con esos nombres (por `id`, `data-capa` o nombre de capa de Inkscape). Se normalizan mayúsculas, tildes, espacios, guiones y guiones bajos. Pedir un contorno cerrado y simple por lote, manzana o área común y ejes de vías o contornos cerrados en `CALLES`.
- Identificadores `<sector>-<manzana>-<lote>`, por ejemplo `S3-C2-14`. Mantener mayúsculas y ceros iniciales. En SVG, pedir `id` en cada `polygon` o `path` de lotes. En ambos formatos se puede rotular con el código completo o `<manzana>-<lote>` dentro del polígono, por la posición de inserción del rótulo en `TEXTOS`. En DXF sirve un bloque con atributo `CODIGO` o con `MANZANA` y `LOTE`. Cada código de lote se asigna una vez.
- En DXF usar `LWPOLYLINE` o `POLYLINE` 2D, `LINE`, `ARC` y `CIRCLE`. Descomponer tramas, referencias externas y bloques geométricos a sus contornos en la capa que corresponda. En SVG guardar cada contorno en un elemento propio, cerrar los paths de lotes con `Z` y materializar instancias `<use>`, máscaras, recortes y transformaciones CSS en la geometría. Se admiten transformaciones SVG explícitas en el atributo `transform`. Los puntos de control de SVG se leen en las unidades del dibujo después de aplicar esas transformaciones, con Y hacia abajo.
- Al menos tres hitos estables y repartidos en el sector, por ejemplo esquinas, un poste o el pórtico, **dibujados en el plano** en una capa `HITOS` (en SVG, un `circle` con el id del hito; en DXF, un `POINT`). Sin esa marca el comando rechaza el plano: es lo que ata el dibujo a los hitos y detecta un plano corrido. Para cada hito pedir el par `plano: [x, y]` y el par medido `destino: [este, norte]` en UTM WGS84 o `[longitud, latitud]` en WGS84. En [`hitos.json`](ejemplos/sector-compartido/hitos.json) se indica el CRS de todos los destinos (`EPSG:32718` para UTM 18S o `EPSG:4326` para WGS84 en grados), el nombre y el uso (`ajuste` o `verificacion`). Reservar al menos un hito medido para verificación, incluso si llegan coordenadas UTM en el dibujo. Identificar qué se midió, cuándo y con qué precisión.
- Un inventario independiente con el área oficial y el código de cada lote, más la lista comercial para que T15 la concilie con el cliente. El conversor recibe un catálogo por sector con `proyecto` y `filas` y comprueba `codigo` y `area_m2` de cada fila. [`catalogo.json`](ejemplos/sector-compartido/catalogo.json) usa el sobre que consume el importador de la base, con todo el inventario y las columnas comerciales. Mantener los insumos e informes reales fuera del repositorio.

## Controles y precisión

- **Posición.** Se ajusta una semejanza 2D (traslación, giro y escala uniforme) a UTM con los hitos de ajuste. Se exige una separación mínima de 5 m entre hitos para evitar reutilizar un mismo punto y una escala dentro del 2 % de la unidad declarada. El máximo de 0,50 m por hito, incluido cada hito de verificación, se eligió para detectar desplazamientos relevantes frente a los frentes de lote de varios metros. Pedir mediciones con precisión compatible y repartirlas en el plano.
- **Dibujo contra hitos.** Cada hito de `hitos.json` tiene que estar dibujado en la capa `HITOS` a menos de 0,05 m de su `plano`. Si el dibujo se corrió (o los hitos son de otra revisión), se rechaza. Cada hito de verificación debe quedar al menos a un 25 % de la distancia entre los hitos de ajuste, para que detecte un error en ellos.
- **Topología.** El centroide de cada lote no puede caer dentro de otro lote ni fuera de toda manzana. Detecta un lote corrido o duplicado aunque su área cuadre con el catálogo.
- **Límites conocidos.** Dos lotes vecinos de igual área con los códigos intercambiados pasan (el área es el único control cruzado; si el catálogo trae frente o fondo, conviene compararlos). Un CRS de otra zona UTM con los mismos números pasa: conviene fijar la caja esperada del proyecto (pendiente). Las áreas de los catálogos de ejemplo se sacaron del propio dibujo: el umbral de área se calibra con el plano real.
- **Área.** Se compara el área horizontal con la del catálogo en cada lote, tanto antes como después de redondear. Se rechaza una diferencia superior al mayor de 1 m² o 3 % del área declarada. El margen admite la cuantización de las coordenadas y el aplanado de curvas, y detecta discrepancias de más de 3,6 m² en un lote de 120 m². El informe conserva errores por lote, con signo.
- **Tamaño.** Los arcos y curvas se aproximan con una tolerancia de cuerda de 0,05 m. Al redondear a 6 decimales se agrega hasta aproximadamente 0,08 m por vértice en Perú. En el sector compartido el máximo medido fue 0,0743 m, con un cambio de área de hasta 2,32 m² por redondeo (1,35 % del lote) frente al catálogo. El archivo de 220 lotes y 30 geometrías de contexto ocupa 60.786 bytes. El comando rechaza un archivo de 300.000 bytes o más.
