# ADR-0113: Distribuir el widget desde la API

- Estado: Aceptada (2026-11-13)
- Implementación: Completa (la API sirve las dos URL desde la imagen; la publicación deja los archivos como artefacto
  del flujo `Release`, que se suben a la GitHub Release con `gh release upload`, porque la Release se crea a mano)
- Decidida por: el dueño del producto, 2026-11-13. Cerró las siete preguntas abiertas de la propuesta (ver
  «Decisiones al aceptar»).
- Fecha: 2026-11-13
- Modificada por: [ADR-0170](0170-academia-para-clientes.md) (§1 y §3: la API sirve un segundo archivo, el de la
  academia)
- Reemplaza a: [ADR-0090](0090-bundle-del-widget-servido-por-la-api.md) (propuesta del 2026-10-29, sin aceptar)
- Modifica a: [ADR-0044](0044-origenes-permitidos-del-widget.md) (§2, «CORS solo en las rutas del cliente»: las dos
  rutas del archivo del widget responden CORS propio, `Access-Control-Allow-Origin: *`, sin `product-key`)
- Relacionada con: [ADR-0016](0016-api-first-y-consumidores.md) (contrato de `/v1` y su versionado),
  [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (el widget en el sitio del producto),
  [ADR-0031](0031-perfiles-de-instalacion.md) (una sola imagen de la aplicación),
  [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (§18 apariencia pública, §21 logos públicos),
  [16](../16-versiones-y-publicacion.md) (versiones y publicación), [14](../14-operacion.md) (operación autohospedada)

## Contexto

El widget (`@tasuke/widget`) se instala en una página con una etiqueta `<script type="module">` y un elemento
`<tasuke-launcher api-url="…" product-key="…">`. `packages/widget/scripts/bundle.mjs` produce ese archivo,
`dist/tasuke-widget.js`: un único módulo ES con Lit y el SDK dentro, minificado y con su mapa de fuentes. Hoy nadie lo
distribuye:

- El paquete es `"private": true` y no está en npm.
- Ni la API, ni el panel, ni el chart, ni `.github/workflows/release.yml` publican o sirven el archivo. La imagen de la
  API (`apps/api/Dockerfile`) solo construye `api...`, que no incluye el widget.
- `packages/widget/README.md` muestra `<script src="https://cdn.example.com/tasuke-widget.js">`, una dirección que no
  existe.

Así, cada producto que quiere el widget debe clonar el monorepo, construirlo y alojarlo por su cuenta. Nada lo obliga a
actualizarlo cuando se actualiza la instalación, de modo que un widget viejo puede hablar con una API más nueva.
Mientras Tasuke Desk esté en `0.x`, una versión menor puede romper `/v1` (ADR-0016, actualización del 2026-10-18), así
que ese desfase no es solo teórico.

La API ya sirve dos recursos públicos del widget, sin autenticación:

- `GET /v1/widget/appearance` (ADR-0107 §18): JSON por `product-key`, `ETag` fuerte, `Cache-Control: no-cache`, con
  `If-None-Match` que responde 304. Es una ruta del cliente: la responde `CustomerCorsMiddleware` con los orígenes del
  producto (ADR-0044) y un guard por dirección limita la frecuencia.
- `GET /v1/widget/logos/{productId}/{ref}` (ADR-0107 §21): WebP en una URL direccionada por contenido,
  `public, immutable`. Un `<img>` no necesita CORS, así que no es una ruta del cliente.

Medido el 2026-11-13 con `pnpm turbo run build --filter @tasuke/widget`: `tasuke-widget.js` pesa 343 341 bytes
(335 KiB) y unos 133 KiB con gzip; el mapa de fuentes, unos 844 KB. La API no comprime respuestas hoy (no hay middleware
de compresión).

## Decisión

### 1. Dos URL del archivo en la API

La API sirve el archivo en el mismo origen que el producto ya pone en `api-url`:

- **Estable:** `GET /v1/widget/tasuke-widget.js`. Sigue a la instalación: después de una actualización entrega el
  archivo nuevo. `Cache-Control: public, max-age=300` (un valor corto, decisión 4) y un `ETag` fuerte con el
  hash del contenido, de modo que una revalidación sin cambios es un 304 sin cuerpo.
- **Versionada e inmutable:** `GET /v1/widget/{version}/tasuke-widget.js`, con `{version}` igual a la versión que
  corre (`TASUKE_VERSION`, por ejemplo `0.9.1`). `Cache-Control: public, max-age=31536000, immutable`. Es la URL para
  fijar el archivo con integridad de subrecurso (SRI, `integrity="sha384-…"`). Solo existe la versión que corre;
  cualquier otra es 404 `WIDGET_BUNDLE_NOT_FOUND` (Problem Details).

Ambas responden `Content-Type: text/javascript; charset=utf-8` y `X-Content-Type-Options: nosniff`. El segmento
`{version}` solo acepta una versión semántica válida, así que no choca con `appearance` ni con `logos/…`.

Ejemplo de instalación:

```html
<!-- Sigue a la instalación -->
<script type="module" src="https://desk.example.com/v1/widget/tasuke-widget.js"></script>

<!-- Fijado a una versión, con SRI -->
<script type="module" src="https://desk.example.com/v1/widget/0.9.1/tasuke-widget.js"
        integrity="sha384-…"></script>
```

### 2. Sin autenticación y con CORS propio

Un `<script type="module">` se pide siempre en modo CORS (a diferencia de un script clásico o de un `<img>`), así que
sin `Access-Control-Allow-Origin` el navegador descarta la respuesta de otro origen. El atributo `crossorigin` ausente
equivale a `anonymous`: no viajan cookies.

El navegador no envía `product-key` al pedir un script, así que la API no puede saber de qué producto es la página. Las
opciones son:

- **`Access-Control-Allow-Origin: *`** (la elegida, decisión 1): el archivo es el mismo para todos, público y sin datos de
  ningún producto ni de ninguna persona. No hay credenciales, así que `*` es válido, y la respuesta no varía por
  `Origin`, lo que deja que cualquier caché intermedia la comparta.
- **La unión de los orígenes permitidos de todos los productos activos**, como el preflight de ADR-0044 §2: repite el
  `Origin` si algún producto lo permite y agrega `Vary: Origin`. No protege nada (el archivo se puede descargar desde un
  servidor sin `Origin`), cuesta una lectura por petición y fragmenta la caché por origen.

Las rutas también envían `Cross-Origin-Resource-Policy: cross-origin`, para que una página con
`Cross-Origin-Embedder-Policy` pueda cargarlo. No responden preflight: un GET de script no lo necesita.

Esto amplía ADR-0044 §2, que dice que ninguna ruta fuera de las del cliente responde CORS: las dos rutas del archivo
son la excepción, con su propia respuesta y fuera de `CUSTOMER_ROUTES`. La petición real del widget a la API sigue
validándose por producto como hoy; servir el archivo no abre ninguna ruta del cliente a un origen nuevo.

### 3. El archivo viaja en la imagen de la API

- La etapa de construcción de `apps/api/Dockerfile` construye también `@tasuke/widget` y copia
  `tasuke-widget.js` a la etapa final (por ejemplo, `/app/widget/`), de solo lectura para el usuario del proceso. La API
  no importa el paquete del widget: lee el archivo por una ruta del sistema de archivos, de modo que las dependencias
  entre espacios de trabajo no cambian.
- La API lee el archivo y calcula su hash una vez al arrancar, y lo sirve desde memoria. Si el archivo no está (por
  ejemplo, `pnpm --filter api dev` sin haber construido el widget), las dos rutas responden 404
  `WIDGET_BUNDLE_NOT_FOUND` y la API arranca igual; `doctor` lo informa como advertencia.
- Una imagen sin `TASUKE_VERSION` (construcción local) no tiene URL versionada; solo la estable.

### 4. La versión publica el archivo y su hash

El flujo de publicación ([16](../16-versiones-y-publicacion.md), `RELEASING.md`) adjunta a la GitHub Release de la
versión `tasuke-widget.js` y `tasuke-widget.js.sha384`, con el valor listo para `integrity` (`sha384-<base64>`), y las
notas de la versión ([17](../17-notas-de-version.md)) lo citan. Es el mismo archivo que lleva la imagen: se
construye una sola vez y la imagen y la Release salen de ese resultado, o la Release lo extrae de la imagen publicada.
Así, un producto puede alojar el archivo por su cuenta y verificarlo, y el hash que publica la Release coincide con el
que sirve la URL versionada.

### 5. CSP de la página del producto

La sección «Content Security Policy» del README del widget y la guía de integración
([06](../06-integraciones.md#widget-para-clientes)) suman `script-src` con el origen de la API, junto a
`connect-src` e `img-src` que ya pide. La instalación con la etiqueta pasa a mostrar las dos URL del punto 1 en vez
de `cdn.example.com`.

### 6. Lo que no cambia

- Las reglas de oro no se tocan: el archivo no lleva datos de ningún producto, cliente ni organización, no autentica a
  nadie y no da acceso a ninguna ruta nueva. La `product-key` sigue siendo un atributo de la página (regla de oro 10:
  ninguna clave de API llega al navegador).
- La apariencia (ADR-0107 §18), los logos (§21) y el CORS de las rutas del cliente (ADR-0044) siguen igual.
- Una aplicación con empaquetador sigue importando el paquete (`import '@tasuke/widget'`) cuando exista en un registro.

## Alternativas consideradas

- **Un CDN o un bucket S3 aparte:** latencia y disponibilidad mejores, y la API no sirve archivos estáticos. Pero suma
  otra pieza que cada instalación autohospedada debe montar, configurar y mantener al día con la API, y vuelve a separar
  la versión del archivo de la versión que corre, que es justo el problema. Puede ponerse delante de la URL estable más
  adelante sin cambiar el contrato.
- **Que lo sirva el panel:** el panel ya entrega archivos estáticos, pero es otro origen (otra entrada en la CSP del
  producto), quedaría expuesto a las páginas de todos los productos y es un consumidor externo de la API
  (solo importa el SDK). El widget habla con la API, no con el panel.
- **Solo npm:** natural para una aplicación con empaquetador, pero no sirve a una página HTML simple, depende de que el
  producto actualice la dependencia y no ata el widget a la versión de la instalación. Una instalación autohospedada
  tampoco tendría un widget de su versión exacta. Queda como continuación opcional.
- **Solo adjuntar el archivo a la GitHub Release:** sin trabajo en la API, pero cada producto sigue alojándolo y
  actualizándolo a mano; el desfase de versiones queda igual.
- **Una sola URL inmutable con el hash del contenido en la ruta:** siempre existe, incluso sin `TASUKE_VERSION`, pero
  el producto no puede escribirla a mano ni seguir las actualizaciones sin leer antes un manifiesto.

## Consecuencias

- La API sirve un archivo estático de unos 335 KiB (unos 133 KiB con gzip) en cada carga en frío de cada página que
  usa el widget. Con la caché corta y el `ETag`, una carga repetida es un 304; con la URL versionada, ninguna petición.
  Sin compresión, cada carga en frío transfiere el tamaño completo, salvo que la entrada (ingress o proxy) comprima.
- Disponibilidad acoplada: si la API no responde, el widget no carga. Ya hoy no funciona sin la API, así que lo nuevo es
  solo que tampoco se dibuja el botón.
- Durante un despliegue gradual conviven dos versiones detrás de la misma entrada: la URL estable puede entregar
  cualquiera de las dos durante unos minutos, y la URL versionada de la versión nueva puede dar 404 en un pod viejo.
- `/v1/widget/tasuke-widget.js` y `/v1/widget/{version}/tasuke-widget.js` pasan a ser contrato público de `/v1`
  (ADR-0016): se documentan en OpenAPI (aditivo, `oasdiff` sin errores) y no se renombran dentro de `/v1`. El contenido
  del archivo no es contrato: cambia con cada versión.
- La URL estable reduce el desfase entre el widget y la API, pero no lo elimina: una página abierta antes de una
  actualización sigue con el archivo viejo hasta recargar, y la caché corta deja otro margen.
- La imagen de la API crece en el tamaño del archivo y su construcción, en el tiempo de construir el widget.
- La operación autohospedada ([14](../14-operacion.md)) documenta que el archivo viene en la imagen de la API: el
  compose y el chart no cambian, pero un proxy delante de la API debe dejar pasar `/v1/widget/` y, si comprime,
  `text/javascript`.

## Decisiones al aceptar

El dueño del producto cerró el 2026-11-13 las preguntas abiertas de la propuesta:

1. **CORS:** `Access-Control-Allow-Origin: *`, con `Cross-Origin-Resource-Policy: cross-origin`. No la unión de los
   orígenes de los productos activos: no protege nada y fragmenta la caché. Amplía ADR-0044 §2 (§2 de esta decisión).
2. **Compresión:** la API sirve versiones precomprimidas al construir, gzip y brotli, elegidas por `Accept-Encoding`
   (brotli antes que gzip, y sin comprimir si el navegador no acepta ninguna), con `Vary: Accept-Encoding`. No se deja
   a la entrada de cada instalación.
3. **Mapa de fuentes:** la API no lo sirve. El archivo servido sale sin la línea `//# sourceMappingURL=…`; el mapa
   solo se adjunta a la GitHub Release de la versión.
4. **Caché de la URL estable:** `Cache-Control: public, max-age=300` con el `ETag` fuerte; una revalidación sin cambios
   es un 304.
5. **Versiones anteriores:** la URL versionada existe solo para la versión que corre; la imagen no lleva la anterior.
   Durante un despliegue gradual, un pod viejo puede responder 404 a la URL de la versión nueva (ver «Consecuencias»).
6. **Límite de frecuencia:** ninguno. Muchas páginas detrás de una misma red piden el archivo, y la URL versionada se
   guarda en caché para siempre.
7. **Construcción local:** una imagen sin `TASUKE_VERSION` solo sirve la URL estable; la versionada responde 404
   `WIDGET_BUNDLE_NOT_FOUND`.

## Fuera de alcance

- Publicar `@tasuke/widget` en npm o en un registro privado (continuación opcional).
- Un CDN delante de la API o un dominio propio para el archivo.
- Que el widget avise a la API de su versión o que la API rechace widgets viejos.
- Cambios en la apariencia, los logos o el CORS de las rutas del cliente.
