# admin/ · el panel del equipo comercial

Vacío hasta T08 (semana 2). Aquí va el panel: Supabase Auth, edición de estado, área y precio con la revisión que la persona vio, e importación/exportación de Excel (T09) con el núcleo de `compartido/plantilla/`.

Cuando exista, se suma a `workspaces` en el `package.json` de la raíz con su script `prueba`.

Para publicar el panel, configura `VITE_SUPABASE_URL` con el origen HTTPS de Supabase y `VITE_SUPABASE_ANON_KEY` con su clave pública antes de ejecutar `npm run build -w admin`. El directorio de publicación es `admin/dist/`. Contiene `admin/index.html`, `admin/assets/` y el archivo `_headers` en la raíz. Al reunirlo con el sitio público, conserva esa ubicación y combina las reglas si el sitio ya tiene un `_headers`.
