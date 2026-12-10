# plano-vivo · demo

[Español](README.md) · **English** · [简体中文](README.zh.md) · [Português](README.pt.md)

A live lot map for real estate developments. This **public demo** features a **fictional** developer, “Verdal Inmobiliaria,” and its development, “Ciudad Verdal.” The land shown on the map, the prices and the people are all fictional.

| Home page | Map and lot details | 3D model | Sales dashboard |
|---|---|---|---|
| ![Home page on mobile](docs/capturas/portada-movil.webp) | ![Lot details with the payment calculator](docs/capturas/cotizador-movil.webp) | ![3D model](docs/capturas/maqueta-movil.webp) | ![Excel import preview](docs/capturas/panel-excel-vista-previa.webp) |

More screenshots for mobile and desktop at 2× are in [`docs/capturas/`](docs/capturas/).

## Features

- **Live lot map** with availability (available, reserved, sold), status counts, filters for price, area, corner lots and park-facing lots, search by block and lot, points of interest and development phases.
- **Lot details** with a dimensioned drawing, the price and the price per m². The **payment calculator** uses down-payment and term sliders to update the monthly payment instantly. **Share** creates a direct link to the lot.
- **3D model** styled like an architect’s scale model: raised blocks and lots, streets with sidewalks and tree-lined medians, parks full of trees, a square, a gated entrance, community facilities, side lighting with shadows, sky and hills in the background, and a camera flyover. It loads on demand.
- **Surroundings made for the demo**, in the map, the 3D model and the home page: the development sits on the edge of a growing city, with residential neighborhoods, tree-lined avenues, shops, a school, parks and water with green banks, and hills in the background. All generated in code, with no satellite imagery.
- **Book a visit** from the lot details.
- **Sales dashboard** with sign-in, status and price editing, Excel import with row-by-row validation and preview, image uploads and visit requests. The public map reflects changes within seconds.

## Site languages

The public site opens in Spanish. The language picker remembers your choice in the browser. A link with `?lang=en`, `?lang=zh` or `?lang=pt` takes priority. Each language has its own home and lot URLs, such as `/en/` and `/en/lote/S1-A-7/`. Prices are in Peruvian soles.

To add a language, copy `web/src/textos/idiomas/es.ts` to a file named with the language code and translate its values. Set the name shown in the picker and the `Intl` locale. The build discovers the file, and tests compare its message keys and placeholders with the Spanish reference.

## How it works

| Part | Technology |
|---|---|
| Public site | TypeScript, Vite and MapLibre GL, with no framework |
| Dashboard | TypeScript and Vite, with a custom dependency-free Excel reader and writer |
| Functions | Cloudflare Pages Functions (TypeScript) |
| Database | PostgreSQL (Supabase in production), with row-level security and a save function with concurrency control |
| Site plans | SVG/DXF to GeoJSON converter with georeferencing (Python and Node) |
| Basemap and terrain | Generated for the demo from Copernicus DEM (see [CREDITOS.md](CREDITOS.md)) |

Visitors read a JSON document published by an edge function with `ETag` and `304` responses. They have no direct database access.

## Run locally

Use Node 24, Python 3.14 and Google Chrome (for measurements and screenshots).

```sh
npm ci
npm run demo            # Site at http://localhost:8080 · dashboard at /admin/ (demo sign-in: asesora@verdal.demo / verdal-demo)
npm test                # Run all tests
npm run demo:medir      # Measure how long a dashboard update takes to appear on the public map (docs/medicion-actualizacion.md)
npm run demo:capturas   # Open the site and dashboard and save 2× screenshots to docs/capturas/
```

## Demo on Cloudflare Pages

`npm run build:pages` builds `dist/pages`. The demo dashboard keeps changes, photos and visit requests in each visitor's own browser. [Cloudflare Pages setup and tests](docs/cloudflare-pages.md) (in Spanish).

## Measurements

- **From the dashboard to the public map** (local). [docs/medicion-actualizacion.md](docs/medicion-actualizacion.md)
- **First load on a phone over 4G.** [docs/medicion-carga.md](docs/medicion-carga.md)

## Status

- Everything above runs **locally**, with embedded PostgreSQL 17 and emulators for Supabase and Pages.
- For production on Supabase and Cloudflare Pages, the dashboard and functions use a different URL and keys. The **publisher** that sends each database revision to the edge and the timing measurements in production are still pending. [borde/README.md](borde/README.md)

Credits and licenses are in [CREDITOS.md](CREDITOS.md).
