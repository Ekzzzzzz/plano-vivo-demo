# Contrato público v2 · T03, T06, T07 y T09

`public.mapa_publico(p_proyecto)` devuelve una instantánea del proyecto. El Worker y el generador de la copia del build publican este mismo JSON. Un proyecto desconocido devuelve SQL NULL (404). Un proyecto existente sin sectores aprobados devuelve un sobre válido con `sectores: []` y `lotes: {}`.

```json
{
  "v": 2,
  "proyecto": "proyecto-ejemplo",
  "revision": 42,
  "publicado_en": "2026-12-09T15:00:00.000Z",
  "sectores": ["S1"],
  "campos": {
    "disponible": ["estado", "area_m2", "precio_contado", "planes"],
    "separado": ["estado", "area_m2"],
    "vendido": ["estado"]
  },
  "lotes": {
    "S1-A-1": ["disponible", 120, 50000, [[12, 10000, 3500], [24, null, 2000]]],
    "S1-A-2": ["disponible", 120, null, []],
    "S1-A-3": ["disponible", 120, 0, [[36, 0, null]]],
    "S1-A-4": ["separado", 130, null, null],
    "S1-A-5": ["vendido", null, null, null]
  }
}
```

| Campo | Significado |
|---|---|
| `revision` | Entero seguro creciente por proyecto, con saltos: sale de una secuencia común a todos los proyectos, así nunca baja, ni al borrar y volver a crear un proyecto ni al restaurar un respaldo. Las altas, bajas y ediciones de lotes o sectores y los cambios de matriz avanzan la revisión dentro de la transacción. Una importación masiva la avanza una vez por proyecto. |
| `publicado_en` | Instante UTC de la versión en la base, con milisegundos. Permanece estable al releer esa revisión. La publicación en caché puede ocurrir después. |
| `sectores` | Códigos aprobados ordenados. Un sector comienza pendiente y puede retirarse. Solo se incluyen lotes de los sectores enumerados. |
| `campos` | Lista de campos permitidos por estado. Los tres estados incluyen siempre `estado`. Un proyecto nuevo empieza con solo ese campo hasta que el administrador configure la matriz acordada. |
| `lotes[codigo]` | Tupla fija `[estado, area_m2, precio_contado, planes]`. Un campo oculto ocupa `null`. Si se permite precio, `null` significa «a consultar» y `0` es válido. Si se permiten planes, `[]` significa sin planes. |
| Cada plan | Tupla `[meses, inicial, cuota]` ordenada por plazo. Puede faltar uno de los dos importes. Los precios son de ejemplo en soles y el área está en m². |

T06 puede llamar a `mapa_publico(p_proyecto, solo_revision => true)` para obtener solo `{"revision":42}` y recuperar el cuerpo completo cuando corresponda. Usa la revisión del **cuerpo recuperado** al escribirlo. Una revisión superior puede retirar sectores o dejar el catálogo vacío tras una revocación válida. La ordenación de publicaciones simultáneas y la política de caché son de T06. T07 usa la matriz tanto para el mapa en vivo como para su copia de respaldo.

**Medición reproducible.** `npm run prueba:pglite -w db` construye siete sectores aprobados de 630 lotes, reparte los tres estados por igual y carga cuatro planes sintéticos por lote. Con la matriz del ejemplo, fecha fija y el JSON compacto UTF-8, los 4.410 lotes ocupan **258.339 bytes y 33.216 bytes con gzip nivel 6**. El umbral automático es 80.000 bytes de cuerpo, sin geometría ni cabeceras. Se conserva el archivo único del borrador.
