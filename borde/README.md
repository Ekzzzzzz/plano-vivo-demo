# borde/ · funciones del borde y publicador

Vacío hasta T06 (semana 2). Aquí van la Pages Function que sirve `/api/mapa/<proyecto>` desde KV y el Worker publicador que llama a `mapa_publico(proyecto)` por el pooler y escribe solo si la revisión es mayor que la publicada.

Cuando exista, se suma a `workspaces` en el `package.json` de la raíz con su script `prueba`.

### Imágenes y visitas del panel

Aplica `db/esquema.sql` una sola vez. Después, en el editor SQL de Supabase, fija el origen público de Storage en la misma sesión en que ejecutes `borde/sql/medios-y-visitas.sql`. Usa el mismo origen HTTPS que en `VITE_SUPABASE_URL` al construir el panel.

```sql
set plano.origen_medios = 'https://proyecto.example';
-- A continuación, ejecutar el contenido de medios-y-visitas.sql en esta sesión.
```

Si ya existen medios de la versión anterior, la migración comprueba cada URL antes de convertirla. Una discrepancia revierte la transacción. Aplica después `borde/sql/storage.sql` con Storage habilitado y permisos para configurar el bucket y sus políticas.

El emulador configura `/supabase` al crear su base. La RPC verifica el origen y la carpeta, y la tabla construye la URL con la clave del objeto. Los archivos nuevos usan nombres únicos. Si la baja se interrumpe, vuelve a pulsar «Quitar» para completarla.
