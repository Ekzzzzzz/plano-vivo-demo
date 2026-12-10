# plano-vivo · demo

> **EN:** Live lot map for real-estate projects. Buyers browse lots on their phone (available, reserved, sold), open a lot sheet with a live payment calculator, fly over a 3D model of the project and book a visit; the sales team updates lots from an admin panel or an Excel file, and the public map reflects it within seconds. Static site + edge functions + Postgres, no server to run. **Everything in this demo is fictional.**

Mapa de lotes en vivo para proyectos inmobiliarios. Esta es la **demo pública** con una inmobiliaria **ficticia** ("Arenisca Inmobiliaria", proyecto "Brisas de Arenisca"): nada de lo que se ve es real, ni el terreno dibujado, ni los precios, ni las personas.

| Portada | Mapa y ficha | Maqueta 3D | Panel de ventas |
|---|---|---|---|
| ![Portada en el celular](docs/capturas/portada-movil.webp) | ![Ficha con el cotizador](docs/capturas/cotizador-movil.webp) | ![Maqueta 3D](docs/capturas/maqueta-movil.webp) | ![Excel: vista previa](docs/capturas/panel-excel-vista-previa.webp) |

Más capturas (celular y escritorio, a 2×) en [`docs/capturas/`](docs/capturas/).

## Qué hace
- **Mapa de lotes** con el estado en vivo (disponible, separado, vendido), conteos, filtros por precio, área, esquina y frente a parque, búsqueda por manzana y lote, lugares del proyecto y etapas.
- **Ficha del lote** con el dibujo y sus medidas, precio y precio por m², y un **cotizador con deslizadores** (inicial y plazo) que calcula la cuota al instante. **Compartir** da un enlace directo al lote.
- **Maqueta 3D** del proyecto sobre el relieve de una zona desértica de la costa (manzanas y lotes levantados, parques con árboles, plaza, pórtico, cerros y un vuelo de cámara). Se descarga solo si se pide.
- **Agendar visita** desde la ficha.
- **Panel de ventas:** entrar, cambiar estado y precio, importar un Excel con validación fila por fila y vista previa, subir imágenes y ver las visitas. El mapa público refleja el cambio en segundos.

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
npm run demo            # web en http://localhost:8080 · panel en /admin/ (usuario ficticio: asesora@arenisca.demo / brisas-demo)
npm test                # todas las pruebas
npm run demo:medir      # del panel al mapa público: cuánto tarda un cambio (docs/medicion-actualizacion.md)
npm run demo:capturas   # recorre la web y el panel y guarda capturas a 2× en docs/capturas/
```

## Mediciones
- **Del panel al mapa público** (local): [docs/medicion-actualizacion.md](docs/medicion-actualizacion.md).
- **Primera carga en un celular con 4G:** [docs/medicion-carga.md](docs/medicion-carga.md).

## Estado
- Todo lo anterior funciona **en local**, con Postgres 17 embebido y un emulador de Supabase y de Pages.
- Para producción (Supabase + Cloudflare Pages) el panel y las funciones no se reescriben: cambian la URL y las claves. Falta el **publicador** que lleva cada revisión de la base al borde y medir allí los tiempos (ver [borde/README.md](borde/README.md)).

Créditos y licencias en [CREDITOS.md](CREDITOS.md).
