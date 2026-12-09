# plano-vivo · demo

> **EN:** Live lot map for real-estate projects. Buyers browse lots on their phone (available, reserved, sold), open a lot sheet with a live payment calculator, and book a visit; the sales team updates lots from an admin panel or an Excel file, and the public map reflects it within seconds. Static site + edge functions + Postgres: no server to run, near-zero cost at idle, built for ad-traffic spikes. **Everything in this demo is fictional.**

Mapa de lotes en vivo para proyectos inmobiliarios. Esta es la **demo pública** con una inmobiliaria **ficticia** ("Arenisca Inmobiliaria", proyecto "Brisas de Arenisca"): nada de lo que se ve es real.

| Sitio público | Ficha y cotizador | En el celular | Panel de ventas |
|---|---|---|---|
| ![Portada](docs/capturas/escritorio.png) | ![Mapa y ficha](docs/capturas/mapa-esc.png) | ![Celular](docs/capturas/mapa-movil.png) | ![Panel](docs/capturas/admin.png) |

## Qué hace
- **Mapa de lotes** con el estado en vivo (disponible, separado, vendido), conteos, filtros por precio y área, búsqueda por manzana y lote, lugares del proyecto y etapas.
- **Ficha del lote** con el dibujo y sus medidas, precio por m² y un **cotizador con deslizadores** (inicial y plazo) que calcula la cuota al instante.
- **Maqueta 3D** del proyecto sobre el relieve real de una zona desértica (se carga solo si se pide).
- **Panel de ventas:** entrar, cambiar estado y precio, importar un Excel con validación fila por fila, subir imágenes y ver las visitas agendadas. El mapa público refleja el cambio en segundos.
- **Agendar visita** y enlace directo a cada lote.

## Cómo está hecho
| Parte | Tecnología |
|---|---|
| Sitio público | TypeScript + Vite + MapLibre GL, sin framework |
| Panel | TypeScript + Vite; Excel con SheetJS |
| Funciones | Cloudflare Pages Functions / Workers (TypeScript) |
| Base de datos | PostgreSQL (Supabase en producción), con RLS y una función de guardado con control de concurrencia |
| Planos | Conversor SVG/DXF → GeoJSON con georreferencia (Python + Node) |

Sin servidor propio: el visitante nunca toca la base de datos (lee un JSON publicado en el borde), así que miles de visitas a la vez no la saturan.

## Probarlo en local
Con Node 24 y Python 3.14:

```sh
npm ci
npm run demo     # web en http://localhost:8080 · panel en /admin/ (usuario ficticio: asesora@arenisca.demo / brisas-demo)
npm test         # todas las pruebas
```

## Estado
Demo en construcción: ver los *issues* del repo. Créditos y licencias en [CREDITOS.md](CREDITOS.md).
