# Del panel al mapa público: ¿≤ 15 s?

Medido con `npm run demo:medir` el 2026-12-10, en local. **Cumple**: el máximo observado en esta corrida fue 5,10 s desde que el panel manda el cambio (5,09 s desde que la base lo confirma).

Demo local (Postgres 17 + funciones del borde + emulador de Supabase). Cambio con la clase de datos del panel; mapa público en Chrome sin pantalla (390 px, 2×), con lo vigente leído de la API (no del respaldo) y la ficha del lote abierta; consulta /api/mapa cada 5 s con If-None-Match. Se da por visto cuando el dato está aplicado y la ficha muestra el estado o el precio nuevo. Espera al azar de 0–5 s antes de cada cambio. En el Excel, el reloj empieza al confirmar la importación (generar, validar y previsualizar el archivo queda fuera).

| Cambio (desde el envío) | Veces | Mínimo (s) | Mediana (s) | p95 (s) | Máximo (s) |
|---|---|---|---|---|---|
| Estado de un lote | 8 | 0,71 | 2,36 | 5,10 | 5,10 |
| Precio de un lote | 8 | 1,03 | 2,87 | 4,77 | 4,77 |
| Excel con 10 lotes | 2 | 1,51 | 1,51 | 4,33 | 4,33 |
| Todos | 18 | 0,71 | 2,83 | 5,10 | 5,10 |
| Todos, desde la confirmación | 18 | 0,70 | 2,82 | 5,09 | 5,09 |

Por qué: la web pregunta cada 5 s (un 304 de pocos bytes si nada cambió) y, en local, la función del borde lee la
vista publicada de Postgres sin caché intermedia (`max-age=0, must-revalidate`): el peor caso esperado es ~5 s más
la latencia de una consulta.

**En producción falta medirlo.** El diseño del plan pone entre la base y la función del borde un publicador y
Cloudflare KV (pendiente, ver `borde/README.md`). KV guarda en caché cada lectura al menos 30 s (60 s por defecto)
en cada ubicación, así que con KV tal cual el cambio puede tardar más de 15 s. Para sostener ≤ 15 s alojado, la
revisión vigente tiene que salir de una fuente con consistencia fuerte (por ejemplo, un Durable Object por proyecto o
una lectura de Postgres con caché corta en el borde), y medirse desde más de una ubicación. Los datos crudos de esta
corrida están en `medicion-actualizacion.json`.
