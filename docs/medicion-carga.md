# Primera carga en un celular con 4G

Medido con `node web/scripts/medir-carga.mjs web/dist <salida> lento` el 2026-12-10, sobre el build de esta rama. **Cumple todas las metas** (datos completos en [`medicion-carga.json`](medicion-carga.json)).

- **Perfil "4G lento"** de Chrome DevTools: 1,6 Mbps de bajada, 150 ms de latencia y CPU ×4 más lenta. Chrome de escritorio emula un celular de 390 × 844 px a densidad 3.
- El servidor sirve `web/dist` con Brotli, como lo haría un CDN.
- **Recorrido:** portada → "Ver mapa" → ficha de un lote → "Maqueta 3D". Se mide en frío (sin caché) y con caché.

## Resultado (en frío)
| Paso | Meta | Medido |
|---|---|---|
| Portada: peso | ≤ 250 KB | **123 KB** en 7 peticiones (la foto de fondo pesa 91 KB) |
| Portada: legible (LCP) | ≤ 3,5 s | **1,44 s** |
| "Ver mapa": se ven los lotes | ≤ 2,5 s | **1,6 s** (el plano en SVG viene en el HTML) |
| "Ver mapa": mapa completo, con fondo aéreo | ≤ 12 s · ≤ 900 KB | **6,6 s · 722 KB** |
| "Maqueta 3D": se descarga solo al pedirla | ≤ 12 s · ≤ 700 KB | **1,8 s** hasta mostrarse · **658 KB** · 17,6 s hasta quedar quieta (relieve y vuelo incluidos) |

Con caché, la portada baja 4 KB y es legible a los 0,7 s; el mapa completo aparece en 1,6 s. No se pide nada a Esri en ningún paso.

## La meta y por qué
El prototipo del que parte el producto pesaba **2,2 MB** en la primera pantalla y la foto satelital aparecía a los **22 s** con este mismo perfil. La meta de la demo es que la primera pantalla pese **menos de la octava parte** (≤ 250 KB) y se lea en **≤ 3,5 s**:
- 3,5 s es menos de la sexta parte de lo que tardaba el prototipo, y con un perfil más lento que una red 4G típica deja margen para la latencia real de una red móvil;
- 250 KB alcanzan para una foto de portada nítida a 2× (WebP de 1170 px) más el HTML, el CSS y un JavaScript mínimo;
- la portada no descarga el motor del mapa ni el 3D: se bajan solo al tocar "Ver mapa" o "Maqueta 3D".

**Medido: 123 KB y 1,44 s**, unas 18 veces menos peso y 15 veces menos espera que el prototipo.
