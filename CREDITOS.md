# Créditos y licencias

Todo el contenido de esta demo es **ficticio**: "Verdal Inmobiliaria" y "Ciudad Verdal" no existen. Los lotes, precios, nombres, correos y lugares son inventados. Solo el relieve es real: el de una zona sin proyectos ni construcciones, para tener cerros reales de fondo. La ciudad, los barrios y todo lo que rodea al proyecto son inventados.

| Qué | Dónde | Origen | Licencia |
|---|---|---|---|
| Relieve (teselas Terrarium) | `web/public/relieve/` | Generado con `demo/marca/relieve.py` desde **Copernicus DEM GLO-30**, modificado (plataforma del proyecto aplanada) | [Licencia del Copernicus WorldDEM-30](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM) (Art. 4: reproducción, distribución, comunicación al público y modificación, gratis). Aviso del Art. 6 (b): *produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved* |
| Fondo aéreo de la vista Mapa ("foto aérea" sintética) | `web/public/suelo/` (teselas WebP hasta el zoom 16) y `web/src/suelo-detalle.worker.ts` (el detalle desde el zoom 17, pintado en el navegador) | Generado por nosotros con `demo/marca/suelo.py`: sombra, pendientes y quebradas del **Copernicus DEM GLO-30** (el de la fila anterior) más ruido procedural (arena, grava, piedras, vetas de viento, surcos, plataforma nivelada). Sin fotos satelitales ni imágenes de terceros, sin Esri | Propio del proyecto; la parte derivada del relieve lleva el aviso de Copernicus de la fila anterior (en el mapa va abreviado: "Fondo propio sobre relieve Copernicus WorldDEM-30 © DLR e.V. 2010-2014 y © Airbus 2014-2018 (UE y ESA)") |
| Alrededores del valle costero ficticio (chacras, agua, caminos, huarangos, galpones y postes) | `demo/generar/valle.ts`, `demo/generar/aereo.ts`, `web/public/suelo/`, `web/src/maqueta3d.ts` | Trazado, texturas procedurales y volúmenes creados para la demo con una semilla fija | Propios del proyecto |
| Imágenes de la portada, de los lugares y de la galería | `web/public/media/`, `web/public/datos/medios.json` | Renders de la Maqueta 3D de esta demo, hechos con `demo/marca/renders.mjs` (sin fotos de terceros ni de proyectos reales); cada una dice que es un render de una maqueta ficticia | Propias del proyecto |
| Plano, manzanas, lotes y árboles | `web/public/datos/`, `planos/ejemplos/` | Generados con `demo/generar/` | Propios del proyecto |
| Logo de Verdal (una V de dos hojas) y colores de la marca | `web/index.html` (SVG en línea), `web/src/estilos.css` | Dibujado para la demo | Propio del proyecto |
| Tipografías de la página | — | Las del sistema operativo de quien visita | — |
| Glifos de los nombres del mapa (Noto Sans Regular y Medium, rango 0-255, PBF) | `web/public/fuentes/` | Noto Sans (Google), en el formato de protomaps/basemaps-assets | SIL Open Font License 1.1 |
| Mapa (biblioteca) | `node_modules/maplibre-gl` | MapLibre GL JS | BSD-3-Clause |
| Capturas | `docs/capturas/` | Tomadas de esta demo con `npm run demo:capturas` | Propias del proyecto |

## Aviso sobre el relieve (Copernicus)
The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.

Las organizaciones a cargo del programa Copernicus, por ley o por delegación, no asumen ninguna responsabilidad por el uso del Copernicus WorldDEM-30. Esta demo no está respaldada por el proveedor del relieve ni por las entidades del programa Copernicus. Quien redistribuya el relieve de esta demo, modificado o no, queda sujeto a las mismas obligaciones (Art. 6 de su licencia).
