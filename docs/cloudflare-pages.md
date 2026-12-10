# Demo en Cloudflare Pages

## Crear el proyecto

En **Workers & Pages**, elige **Create application** y sigue el enlace a **Cloudflare Pages**. Elige **Import an existing Git repository** y selecciona el repositorio de la demo. Usa el plan gratis y estos valores en la configuración del build. [Guía de integración con Git de Cloudflare](https://developers.cloudflare.com/pages/get-started/git-integration/)

| Campo | Valor |
| --- | --- |
| Rama de producción | `main` |
| Preajuste del framework | Ninguno |
| Directorio raíz | Raíz del repositorio (dejar vacío) |
| Comando de build | `npm run build:pages` |
| Directorio de salida | `dist/pages` |
| Node | 24, leído del archivo `.node-version` |
| Variables y secretos | Dejar vacíos |

Pages instala las dependencias de npm desde el repositorio. El build produce el sitio, el panel en `/admin/`, las fichas en `/lote/<código>/`, `404.html` y `_headers` con la política del panel. Pages resuelve las rutas de directorio y la 404 por defecto. El despliegue es completamente estático y usa el dominio `pages.dev` que asigna Pages. [Imagen de build](https://developers.cloudflare.com/pages/configuration/build-image/), [Rutas y 404](https://developers.cloudflare.com/pages/configuration/serving-pages/)

## Probar el panel

Abre `/admin/` y entra con el usuario que se muestra en pantalla (`asesora@arenisca.demo` y `brisas-demo`). Abre el mapa en otra pestaña con **Ver la web**. Cambia un lote, aplica el Excel de ejemplo que se descarga en **Excel** o sube una foto. **Agendar visita** guarda la solicitud para verla en **Visitas**.

Los cambios se guardan en IndexedDB y se comparten entre pestañas del mismo sitio y perfil de navegador. Cada visitante empieza con los datos de ejemplo. **Reiniciar demo** borra las ediciones, las fotos subidas y las visitas de ese perfil y recupera los datos iniciales para el mapa y el panel.

## Servir la carpeta y verificar

Con Node 24 y las dependencias instaladas:

```sh
npm run build:pages
python3 -m http.server 8081 --bind 127.0.0.1 --directory dist/pages
```

Abre `http://127.0.0.1:8081/` y `http://127.0.0.1:8081/admin/`. Una ventana privada con la misma URL permite comprobar que empieza con los datos de ejemplo mientras el perfil habitual conserva sus cambios. El servidor de Python sirve las rutas y los archivos. Pages aplica `_headers` y muestra `404.html` al fallar una ruta.

- `npm run test:pages` construye la carpeta, verifica las rutas y los límites del plan y prueba el adaptador con el Excel publicado.
- `npm run test:pages:e2e` construye y sirve la carpeta con un servidor de archivos. Usa Google Chrome para probar la edición, la importación, la foto, la visita y el reinicio entre pestañas. Mide los cambios de estado, de precio y del Excel. Requiere poder abrir un puerto local.

## Tamaño del despliegue

Medición de esta revisión con `npm run test:pages`. El archivo más grande es el módulo del mapa en `assets/mapa-*.js`.

| Medida | Este build | Límite del plan gratis |
| --- | ---: | ---: |
| Archivos por despliegue | 2 224 (444 fichas de lote en 4 idiomas) | 20 000 |
| Archivo más grande | 1 092 319 bytes (1,04 MiB) | 25 MiB |
| Tamaño total | 13 122 555 bytes (12,5 MiB) | — |

La prueba vuelve a calcular estas cifras en cada build. [Límites de Cloudflare Pages](https://developers.cloudflare.com/pages/platform/limits/)
