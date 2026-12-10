# plano-vivo · demo

**Español** · [English](README.en.md) · [简体中文](README.zh.md) · [Português](README.pt.md)

Mapa de lotes en vivo para proyectos inmobiliarios. Esta es la **demo pública** con una inmobiliaria **ficticia** ("Verdal Inmobiliaria", proyecto "Ciudad Verdal"): nada de lo que se ve es real, ni el terreno dibujado, ni los precios, ni las personas.

| Portada | Mapa y ficha | Maqueta 3D | Panel de ventas |
|---|---|---|---|
| ![Portada en el celular](docs/capturas/portada-movil.webp) | ![Ficha con el cotizador](docs/capturas/cotizador-movil.webp) | ![Maqueta 3D](docs/capturas/maqueta-movil.webp) | ![Excel: vista previa](docs/capturas/panel-excel-vista-previa.webp) |

Más capturas (celular y escritorio, a 2×) en [`docs/capturas/`](docs/capturas/).

## Qué hace
- **Mapa de lotes** con el estado en vivo (disponible, separado, vendido), conteos, filtros por precio, área, esquina y frente a parque, búsqueda por manzana y lote, lugares del proyecto y etapas.
- **Ficha del lote** con el dibujo y sus medidas, precio y precio por m², y un **cotizador con deslizadores** (inicial y plazo) que calcula la cuota al instante. **Compartir** da un enlace directo al lote.
- **Maqueta 3D** del proyecto, como una maqueta de arquitecto: manzanas y lotes levantados, calles con veredas y bermas arboladas, parques llenos de árboles, plaza, pórtico, equipamiento, luz de costado con sombras, cielo y cerros de fondo, y un vuelo de cámara. Se descarga solo si se pide.
- **Alrededores creados para la demo**, en el Mapa, la Maqueta 3D y la portada: el proyecto queda en el borde de una ciudad que crece, con barrios de casas, avenidas arboladas, comercio, un colegio, parques y agua con su franja verde, y los cerros al fondo. Todo generado por código, sin fotos satelitales.
- **Agendar visita** desde la ficha.
- **Panel de ventas:** entrar, cambiar estado y precio, importar un Excel con validación fila por fila y vista previa, subir imágenes y ver las visitas. El mapa público refleja el cambio en segundos.

## Idiomas del sitio

El sitio público abre en español. El selector recuerda el idioma en el navegador. Un enlace con `?lang=en`, `?lang=zh` o `?lang=pt` tiene prioridad. Las portadas y los enlaces de lote de cada idioma también tienen una ruta propia, por ejemplo `/en/` y `/en/lote/S1-A-7/`. Los precios se muestran en soles peruanos.

Para agregar un idioma, copia `web/src/textos/idiomas/es.ts` a un archivo con el código del idioma y traduce sus valores. Indica el nombre que se verá en el selector y la configuración regional de `Intl`. El build descubre el archivo, y las pruebas comparan sus claves y parámetros con los del español.

## Cómo está hecho
| Parte | Tecnología |
|---|---|
| Sitio público | TypeScript + Vite + MapLibre GL, sin framework |
| Panel | TypeScript + Vite; lector y escritor de Excel propios (sin dependencias) |
| Funciones | Cloudflare Pages Functions (TypeScript) |
| Base de datos | PostgreSQL (Supabase en producción), con RLS y una función de guardado con control de concurrencia |
| Planos | Conversor SVG/DXF → GeoJSON con georreferencia (Python + Node) |
| Fondo y relieve | Generados para la demo a partir de Copernicus DEM (ver [CREDITOS.md](CREDITOS.md)) |

El visitante nunca toca la base de datos: lee un JSON publicado por una función del borde, con `ETag` y `304`.

## Probarlo en local
Con Node 24, Python 3.14 y Google Chrome (para las mediciones y capturas):

```sh
npm ci
npm run demo            # web en http://localhost:8080 · panel en /admin/ (usuario ficticio: asesora@verdal.demo / verdal-demo)
npm test                # todas las pruebas
npm run demo:medir      # del panel al mapa público: cuánto tarda un cambio (docs/medicion-actualizacion.md)
npm run demo:capturas   # recorre la web y el panel y guarda capturas a 2× en docs/capturas/
```

## Demo en Cloudflare Pages

`npm run build:pages` genera `dist/pages`. El panel de prueba guarda los cambios, las fotos y las visitas en el navegador de cada visitante. [Configuración y pruebas en Cloudflare Pages](docs/cloudflare-pages.md).

## Mediciones
- **Del panel al mapa público** (local): [docs/medicion-actualizacion.md](docs/medicion-actualizacion.md).
- **Primera carga en un celular con 4G:** [docs/medicion-carga.md](docs/medicion-carga.md).

## Estado
- Todo lo anterior funciona **en local**, con Postgres 17 embebido y un emulador de Supabase y de Pages.
- Para producción (Supabase + Cloudflare Pages) el panel y las funciones no se reescriben: cambian la URL y las claves. Falta el **publicador** que lleva cada revisión de la base al borde y medir allí los tiempos (ver [borde/README.md](borde/README.md)).

Créditos y licencias en [CREDITOS.md](CREDITOS.md).
