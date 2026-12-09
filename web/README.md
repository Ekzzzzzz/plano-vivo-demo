# web/ · el sitio público

El mapa de lotes que ve el visitante: Vite 8.3.8, TypeScript 7.0.2 y MapLibre GL 6.19.0, sin framework.

```sh
npm run dev -w web       # http://localhost:5173
npm run build -w web     # web/dist
npm run prueba -w web    # tipos + pruebas de datos
```

| Ruta | Qué es |
|---|---|
| `src/main.ts` | Activa el video al verlo y carga el mapa al explorar o entrar por enlace directo (`#lote=Z-7`) |
| `src/portada.ts` | Genera el plano SVG y las cifras de portada al construir |
| `src/explorar.ts` | Selección, ficha, filtros, búsqueda y relevo del SVG por el mapa WebGL |
| `src/mapa.ts` | MapLibre: satélite, maqueta vectorial, lotes (`promoteId` + `feature-state`), 3D, recorrido, lugares |
| `src/panel.ts` | Tarjeta del lote (contado y cuotas) y cotización imprimible |
| `src/objetos3d.ts` | Palmeras, árboles y postes armados en el navegador |
| `config/mapas.json` | Satélite, foto del entorno (Sentinel-2) y lugares cercanos |
| `public/datos/` | `lotes.json` (plano y estado, sin precios) y `mapa.json` (maqueta vectorial) |
| `public/fuentes/` | Glifos de Noto Sans para los nombres del mapa (servidos por el propio sitio) |
| `vite.config.ts` | Una página mínima por lote (`/lote/Z-7/`) para la vista previa al compartir, `robots.txt` y `sitemap.xml` |

Variables al construir (en `.env.local`, nunca en git): `SITIO_URL` y `VITE_ESRI_KEY` (ver el README de la raíz).

Pendiente de otras tareas: marca y textos de la constructora (T04), datos en vivo (T06/T07), imagen por lote (T11).

## Primera carga en 4G

La portada lleva el plano en el HTML. Al tocar **Explorar lotes**, el sitio pide los dos JSON y activa la selección sobre los polígonos del SVG. La ficha también funciona en un equipo sin WebGL. MapLibre toma el relevo cuando ya dibuja polígonos seleccionables. El botón **Satélite** pide las teselas de la vista actual. Sentinel entra al alejarse sobre la zona de la foto con el satélite activo. El cartel y el MP4 reciben sus URL cuando se ve al menos el 35 % del video.

T06/T07 deben considerar el SVG y las cifras como la instantánea del build y aplicar el estado vigente al explorar. T10 puede sustituir los medios conservando la carga por visibilidad. T12 tiene el control de encendido del satélite en `src/mapa.ts`. El navegador respeta las cabeceras HTTP del proveedor.

### Presupuesto y medición

`npm run build -w web` ejecuta `scripts/presupuesto.mjs` sobre `dist/`. Lee los recursos del HTML y CSS y ejecuta los módulos de entrada con Node 24, sin interacción, con el video fuera de pantalla. Falla por un recurso externo, una descarga anticipada del mapa, relieve o medios, o más de 350 KiB. El cálculo usa Brotli de calidad 5 para los mismos tipos que el medidor y reserva 512 bytes por petición para cabeceras. El build forma parte de `npm run test`.

Desde la raíz de esta copia, en el equipo de B con Chrome y red:

```sh
npm run test
```

El segundo comando lee los JSON existentes de `antes/` y escribe los nuevos en `despues/`, junto con las capturas y la tabla `comparacion.md`. Emplea un build de T01 guardado en `.tmp/dist-t01/` (fuera de git) para las imágenes de referencia. Cada arranque de Chrome comprueba `free -m`. Para repetir un perfil desde la raíz:

```sh
node web/scripts/medir-carga.mjs web/dist <carpeta-de-capturas>/despues lento .tmp
```

Los perfiles de red, CPU ×4, pantalla de 390 × 844, DPR 3, compresión y conteo de solicitudes provienen de `medicion/medir-carga.mjs`. Se usa Chrome de escritorio emulando un celular. La visita fría usa un perfil vacío. La caliente vuelve a navegar desde un documento en blanco, en el mismo origen y perfil, con caché HTTP habilitada. El servidor local revalida los JSON y permite reutilizar los archivos con huella de Vite.

El cronómetro va del toque en **Explorar lotes** a la ficha visible **Mz M · Lote 10** tras tocar su polígono. Se comprueban el título y `#lote=M-10`. El JSON indica si el primer toque entró por SVG o WebGL. Se repite sobre WebGL en la vista general. El medidor falla si la portada excede el presupuesto, si FCP pasa de 2 s o la ficha de 6 s en 4G lento, si aparece una tesela fuera de la vista general o si los medios llegan fuera de su fase. Para T01 solo hay medición en frío y el instrumento original midió quietud de red tras explorar.

### Decisión sobre el relieve

El build mantiene la cámara inclinada, el pórtico y los objetos 3D sobre el plano. El borrador había generado **81 PNG (3 247 856 bytes)** de Terrain Tiles de Mapzen, descargados de `s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`. Redondeó la altura al metro y guardó zooms 0–12. El script citaba SRTM, GMTED2010 y ETOPO1 y afirmaba dominio público para la zona. El nivel 0 abarca el mundo entero y los archivos locales carecen de un desglose de fuentes y licencias por tesela. El crédito genérico «Terrain Tiles (Mapzen, AWS Open Data)» no permite verificar esa afirmación para toda la copia.

El muestreo de centros y vértices de los 623 lotes sobre los PNG z12 da 163–196 m para el conjunto y **1 m de desnivel mediano dentro de cada lote**. La resolución de unos 37 m/píxel limita lo que puede mostrar dentro de una parcela. La decisión de retirar el relieve prioriza la lectura del lote; con las capturas de abajo, la vista general casi no cambia sin él.

Comparar `con-relieve-lote-3d.jpg` y `sin-relieve-lote-3d.jpg`, y después `con-relieve-general-3d.jpg` y `sin-relieve-general-3d.jpg`. Ambas parejas usan el mismo encuadre, rumbo e inclinación, con el satélite apagado. El medidor exige una respuesta de relieve exitosa en T01 y cero solicitudes en T05. Las teselas del borrador y su generador no entran al repo.
