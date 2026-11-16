# ADR-0090: La API sirve el bundle del widget desde su propio dominio

- Estado: Reemplazada por [ADR-0113](0113-distribuir-el-widget-desde-la-api.md) (2026-11-13; nunca se aceptó)
- Implementación: Pendiente (no se implementa: ADR-0113 decidió e implementó servir el bundle desde la API, con otras
  decisiones (URL versionada para SRI, sin mapa de fuentes). No retomó el fragmento del panel (§5) ni la guía de punta a
  punta (§6), que quedan sin decidir)
- Fecha: 2026-10-29
- Modifica: [ADR-0044](0044-origenes-permitidos-del-widget.md) (§2: una ruta pública más responde CORS, sin credenciales
  y sin datos)
- Relacionada con: [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (token del cliente, audiencia
  `tasuke-contact`), [ADR-0016](0016-api-first-y-consumidores.md) (versionado por ruta `/v1`),
  [ADR-0029](0029-licencia-del-nucleo.md) (licencia y publicación, Propuesta),
  [ADR-0031](0031-perfiles-de-instalacion.md) (una sola imagen de aplicación),
  [ADR-0052](0052-instalacion-sin-friccion.md) (una sola dirección pública: `/v1` va a la API),
  [06](../06-integraciones.md#widget-para-clientes) (widget para clientes), [09](../09-autenticacion.md#clientes)
  (identidad de los clientes), [08](../08-roadmap.md) (hito de publicación)

## Contexto
El paquete `@tasuke/widget` está construido y probado: `<tasuke-launcher>`, `<tasuke-my-tickets>`,
`<tasuke-ticket-thread>` y `<tasuke-new-ticket>`, con pruebas de componentes y de navegador contra la API real
(`packages/widget/test/real-api.spec.ts`). Su build produce, además de los módulos para bundlers, un **bundle de un solo
archivo** (`dist/tasuke-widget.js`, exportado como `@tasuke/widget/bundle` por `scripts/bundle.mjs`): un módulo ES con Lit
y el SDK adentro, minificado y con su mapa de fuentes.

Nadie lo sirve. El paquete es `private: true` y su versión es `0.0.0`; el README («Embedding») lo carga desde una
dirección de ejemplo (`https://cdn.example.com/tasuke-widget.js`); ni la API, ni el chart de `deploy/helm`, ni el Caddy
de `deploy/compose` lo publican. La publicación en npm o en una CDN está en el «Hito de publicación» de
[08](../08-roadmap.md), sujeta a ADR-0029, que sigue en Propuesta. Mientras tanto, un producto del piloto o de una
instalación propia que quiere el widget tiene que copiar el archivo a mano y volver a copiarlo en cada versión, con el
riesgo de que el widget y la API se separen.

El conocimiento para integrarlo está repartido: el README del paquete, [06](../06-integraciones.md#widget-para-clientes),
[09](../09-autenticacion.md#clientes), ADR-0023 (identidad y token) y ADR-0044 (orígenes permitidos). No hay una guía
de punta a punta para el equipo de un producto.

**Hallazgo: el límite «Not yet: Support's public replies» del README está desactualizado.** `DeliverReply`
(`apps/api/src/ticketing/application/deliver-reply.ts`) entrega una respuesta de `ReplyToCustomer` de un ticket que no
es de correo (`WEB`, `API`) por el canal `IN_APP`: la marca `SENT` sin pasar por ningún canal externo, y la vista del
cliente (`get-ticket.ts`) devuelve los mensajes públicos y, de las respuestas de los agentes, las que están `SENT`. Es
decir, Soporte ya responde por la API y el widget ya puede mostrar esas respuestas. Siguen pendientes los adjuntos en el
widget (mostrar los de la vista y subir los del cliente). El mismo texto aparece como «Pendiente» en
[06](../06-integraciones.md#widget-para-clientes), y el README del widget dice que las pruebas de navegador dejan las
respuestas de Soporte en el servidor falso. Esos textos se corrigen cuando se implemente este ADR.

Dos hechos del despliegue condicionan la ruta:

- Con una sola dirección pública (ADR-0052), el Caddy de Compose y el Ingress del chart envían a la API **solo** `/v1` y
  `/v1/*`; todo lo demás va al panel. Una ruta fuera de `/v1` no llegaría a la API sin cambiar los dos.
- El bundle es un módulo ES (`format: 'esm'`), así que se carga con `<script type="module">`. Un script de módulo de
  otro origen se pide en modo CORS: sin `Access-Control-Allow-Origin` el navegador no lo ejecuta. ADR-0044 §2 dice hoy
  que ninguna ruta fuera de las del cliente devuelve cabeceras CORS.

## Decisión

### 1. Una ruta fija en la API: `GET /v1/widget/tasuke-widget.js`
- La API sirve el bundle en **`/v1/widget/tasuke-widget.js`** y su mapa de fuentes en
  **`/v1/widget/tasuke-widget.js.map`**. Solo `GET` y `HEAD`.
- Por qué este nombre:
  - **`/v1`**: es el único prefijo que llega a la API en las dos formas de instalación (ADR-0052) sin tocar Caddy ni el
    Ingress, y dice el contrato que el widget habla: el de la API `/v1` (ADR-0016). Si un día existe `/v2`, su widget
    vive en `/v2/widget/`.
  - **`widget/`**: separa el recurso estático de los recursos de la API; no choca con ninguna ruta actual.
  - **`tasuke-widget.js`**: el mismo nombre de archivo que produce el build y que usa el README, así que el archivo de
    npm o de la CDN del hito de publicación es, de nombre y de contenido, el mismo.
- La ruta **no lleva versión** del widget en la dirección: la API solo tiene el bundle de su propia imagen, así que una
  ruta con versión solo podría servir una (la actual) y rompería, después de cada actualización, las páginas que
  nombraran la anterior.
- El bundle sale **del mismo build que la imagen de la API**: misma versión, mismo commit. En el modo «Siempre
  actualizado» (§5), el widget de una instalación siempre habla con la API para la que se construyó.

### 2. Cómo llega el bundle a la imagen, sin que la API importe el widget
- La API **no depende** de `@tasuke/widget` (ni en `dependencies` ni en `devDependencies`) ni importa su código: las
  direcciones permitidas del skill `monorepo` siguen iguales (`apps/api → @tasuke/contracts`). La API solo lee un
  archivo del disco y lo devuelve como recurso estático.
- La etapa `build` de `apps/api/Dockerfile` instala y construye también `@tasuke/widget...` (además de `api...`) y la
  etapa `runtime` copia **solo** `packages/widget/dist/tasuke-widget.js` y su `.map` a un directorio de la imagen (por
  ejemplo `/app/widget`). Ni Lit, ni esbuild, ni el código fuente del widget entran en la imagen.
- En esa misma etapa se escribe un **manifiesto** junto al bundle (`tasuke-widget.manifest.json`) con la **versión** (el
  `TASUKE_VERSION` de la imagen; `unknown` si la imagen se construyó sin él) y el **hash `sha384`** del archivo en el
  formato de `integrity` (`sha384-<base64>`). Es el dato del modo con versión fija (§5).
- La API lee el directorio de una variable de configuración con valor por defecto para la imagen; en desarrollo apunta a
  `packages/widget/dist` (sin manifiesto, la API calcula el hash al arrancar). Lee el archivo y el manifiesto **una vez
  al arrancar** y los guarda en memoria; si el hash del manifiesto no coincide con el archivo, lo trata como si faltara.
  Si falta, la ruta responde 404 (Problem Details), el fragmento del panel lo dice y `doctor` lo informa como
  advertencia: la API arranca igual, porque el widget no es necesario para el panel ni para las integraciones.
- La ruta del script queda **fuera de OpenAPI** (excluida del documento). Lo que sí cambia el contrato es el dato del
  fragmento (§5), un campo nuevo y opcional en la lectura del producto: `openapi.json` y el SDK se regeneran en el mismo
  cambio.
- Archivos que tocaría la implementación: `apps/api/Dockerfile` (build del widget, copia del archivo y escritura del
  manifiesto); un controlador y su módulo de infraestructura en `apps/api/src/shared/infrastructure/http/` (no hay
  dominio ni casos de uso: es un archivo estático); el esquema de configuración de la API y `apps/api/.env.template`; la
  respuesta de `GET /v1/products/{productId}` en `apps/api/src/products/infrastructure/http/products.controller.ts` (el
  campo `widgetEmbed`, construido con `API_PUBLIC_URL` como `client-key-set-urls.ts` de `identity`) y su esquema en
  `packages/contracts`; `apps/api/openapi.json` y el SDK regenerados; en el panel, el BFF
  `apps/admin/server/api/products/[productId]/index.get.ts`, `apps/admin/app/pages/product/identity.vue` y
  `apps/admin/app/components/config/IdentityPanel.vue` (el fragmento, con sus textos en es y en); el chequeo de
  `doctor`; `tools/check-boundaries.mjs` (una regla que falle si `apps/api` importa `@tasuke/widget`);
  `packages/widget/README.md`, [06](../06-integraciones.md#widget-para-clientes) y
  [17](../17-notas-de-version.md); y una prueba e2e del widget que lo cargue desde la API en otro origen, también con
  `integrity`. `turbo.json` no cambia: `api#build` no depende del widget; lo ordena el Dockerfile.

### 3. Comportamiento HTTP
- **Tipo:** `Content-Type: text/javascript; charset=utf-8` (el mapa, `application/json`) y
  `X-Content-Type-Options: nosniff`.
- **Caché: ruta estable, caché corta y `ETag`.** `Cache-Control: public, max-age=300` y un `ETag` fuerte con el hash del
  contenido (el `sha384` del manifiesto); `If-None-Match` responde 304. Se elige esto y no una caché larga e inmutable porque la ruta no cambia de
  nombre entre versiones: tras una actualización, los navegadores toman el bundle nuevo en a lo sumo cinco minutos, y
  mientras tanto revalidan sin descargarlo. Durante un despliegue gradual un navegador puede tener el bundle nuevo y
  hablar con un pod viejo, o al revés; es aceptable por la misma regla de compatibilidad del modo con versión fija (§5).
- **Versión:** cada respuesta lleva `X-Tasuke-Widget-Version` (la versión del manifiesto), para que quien descarga el
  archivo sepa cuál tiene.
- **Sin autenticación y sin datos de ninguna organización.** La ruta no lee `product-key`, ni tokens, ni la
  configuración de un producto: el archivo es el mismo para todas las organizaciones de la instalación. No registra
  nada propio en los logs más allá de la línea de acceso habitual.
- **CORS (modifica ADR-0044 §2).** La ruta responde `Access-Control-Allow-Origin: *`, sin
  `Access-Control-Allow-Credentials` y sin preflight (un `GET` simple no lo pide). Es necesario para
  `<script type="module">` desde otro origen, y es seguro porque el archivo es público, no lleva datos y la petición no
  lleva credenciales. No puede limitarse a los orígenes permitidos: la carga del script no dice a qué producto pertenece.
  **Las rutas del cliente no cambian**: siguen respondiendo CORS solo para los orígenes del producto de su
  `product-key`, y una página de otro origen puede descargar el widget pero no usarlo (403 `ORIGIN_NOT_ALLOWED`).
- **CORP:** `Cross-Origin-Resource-Policy: cross-origin`, para que una página con `Cross-Origin-Embedder-Policy:
  require-corp` también pueda cargarlo.
- **Compresión:** la hace el proxy de delante (Caddy ya comprime con `encode zstd gzip`; en Kubernetes, el Ingress), no
  la API.
- **Subresource Integrity:** se admite en el modo «Versión fija con SRI» (§5), nunca sobre esta ruta: su contenido
  cambia en cada versión, y un `integrity` sobre ella bloquearía el widget tras cada actualización de la instalación.

### 4. Relación con el hito de publicación
- Esto **no publica** nada en npm ni en una CDN y **no depende** de ADR-0029: la API sirve, en la propia instalación, el
  archivo que ya construye el repositorio.
- Cuando llegue el hito de publicación, el archivo de npm o de la CDN será **el mismo artefacto** (mismo build, mismo
  nombre y mismo `sha384`). La API sigue sirviéndolo: es la opción que garantiza que widget y API coinciden. La versión
  fija con SRI ya no depende del hito: la cubre el modo de §5.

### 5. El panel muestra el fragmento, con dos modos de integración
- La configuración de identidad del producto en el panel (`apps/admin/app/pages/product/identity.vue`, donde ya están la
  identidad de cliente y los orígenes permitidos) muestra un **fragmento listo para copiar** con la dirección del script,
  el `api-url`, el `product-key` del producto y un esqueleto de `getToken`.
- **La API dice las direcciones; el panel nunca las construye.** Es el mismo criterio que ya sigue la URL del conjunto de
  claves de cliente de un proveedor (`apps/api/src/identity/infrastructure/http/client-key-set-urls.ts`). La lectura del
  producto que ya usa la página (`GET /v1/products/{productId}`, `productsGet`, a través del BFF
  `/api/products/{productId}`) suma un campo opcional `widgetEmbed`, con la misma visibilidad que `customerIdentity`
  (nulo salvo para quien administra el producto): `apiUrl` y `scriptUrl` (o nulos), `version` e `integrity` (o nulos si
  la imagen no trae el bundle).
- `apiUrl` y `scriptUrl` salen de **`API_PUBLIC_URL`** (`apps/api/src/identity/infrastructure/config/api-public-url.config.ts`),
  que con una sola dirección pública se deriva de `PUBLIC_URL` (ADR-0052 §2) y con dos nombres se configura aparte. Si no
  está configurada, los dos campos son nulos y el fragmento muestra un marcador para completar. **No hay un ajuste
  nuevo**, y sirve con una o con dos direcciones públicas.
- El fragmento ofrece **dos modos**:
  - **«Siempre actualizado»** (el predeterminado): `<script type="module" src="<api>/v1/widget/tasuke-widget.js">`, sin
    `integrity`. El widget se actualiza con la instalación.
  - **«Versión fija con SRI»**: el producto descarga el bundle de esa misma ruta en la versión instalada, lo aloja él
    mismo y lo carga con `integrity="sha384-..."` (y `crossorigin` si lo sirve desde otro origen). El panel muestra la
    versión y el valor exacto de `integrity` del manifiesto. El producto actualiza el archivo cuando quiere; la API no
    sirve versiones anteriores.
- **Compatibilidad de un widget fijo más viejo que la API.** ADR-0016 establece que dentro de `/v1` solo hay cambios
  aditivos y que los consumidores toleran campos y valores nuevos, así que un widget fijo sigue funcionando contra una
  API más nueva. Pero su actualización del 2026-10-18 admite, mientras el producto esté en `0.x`, una versión menor que
  rompa `/v1` con tres condiciones (cambios aceptados revisados, «Cambios que rompen» en las notas de versión y decisión
  del responsable de producto). Ese es el riesgo del modo fijo. La regla de la que depende este ADR: **una versión que
  rompa una ruta del cliente que usa el widget lo declara en «Cambios que rompen» con la versión mínima del widget**, y
  quien use el modo fijo actualiza su archivo antes de actualizar la instalación. Un widget fijo en un producto cuenta
  como consumidor de `/v1` al decidir si se usa esa excepción. Desde `1.0.0` rige la regla sin excepciones.
- **Notas de versión:** cada versión de [17](../17-notas-de-version.md) dice la versión del widget y su `sha384`. El
  GitHub Release de la versión puede adjuntar el archivo, para quien no quiera descargarlo de su instalación.

### 6. Documentación: una guía de punta a punta
- Al implementar, se escribe la guía `docs/14-operacion/11-integrar-el-widget-en-un-producto.md` (no se escribe ahora),
  con este orden:
  1. **Configuración en el panel:** identidad de cliente del producto (URL de JWKS o claves públicas configuradas,
     emisor) y orígenes permitidos (ADR-0023, ADR-0044).
  2. **Firma del token en el backend del producto:** audiencia `tasuke-contact`, claims, vigencia de pocos minutos y un
     token nuevo cuando `getToken` recibe `forceRefresh: true`; nunca una API key en el navegador (regla de oro 10).
  3. **Inserción:** el fragmento del panel en sus dos modos («Siempre actualizado» y «Versión fija con SRI», con cómo
     actualizar el archivo fijo y cuándo), `api-url`, `product-key` y `getToken`; y la alternativa con bundler
     (`import '@tasuke/widget'`).
  4. **Apariencia:** variables CSS, `::part`, `brand="off"`, `lang`, y los contrastes mínimos de
     [06](../06-integraciones.md#widget-para-clientes).
  5. **Eventos:** `tasuke:ticket-created`, `tasuke:ticket-selected`, `tasuke:new-ticket-requested` y
     `tasuke:reply-sent`, solo con identificadores.
  6. **Diagnóstico:** el script no carga (ruta, 404 sin bundle en la imagen, `doctor`); 403 `ORIGIN_NOT_ALLOWED` (falta el
     origen en el producto, o el `product-key` es de otro producto); token rechazado (audiencia, emisor, clave, reloj,
     vencimiento); el widget dice que revise la conexión (el origen no está en ningún producto, sin respuesta CORS).
- El README del widget y [06](../06-integraciones.md#widget-para-clientes) enlazan a esa guía y cambian la dirección de
  ejemplo por la ruta de la API.

## Consecuencias
- Un producto del piloto o de una instalación propia inserta el widget con una línea que apunta a su propia instalación,
  sin esperar al hito de publicación ni copiar archivos, y en el modo predeterminado el widget siempre coincide con la
  versión de la API. El panel le da el fragmento con las direcciones reales cuando `API_PUBLIC_URL` está configurada.
- La imagen de la API crece en el tamaño del bundle y su mapa; el build de la imagen también construye el widget (más
  tiempo de build, no de arranque).
- ADR-0044 §2 deja de ser absoluto: hay una ruta pública con `Access-Control-Allow-Origin: *`. Las rutas con datos no
  cambian; una prueba fija que solo esa ruta responde `*`.
- Las páginas de los productos dependen de la disponibilidad de la API para cargar el widget, lo mismo que para usarlo:
  no se suma un punto de falla nuevo.
- SRI sin esperar al hito de publicación: el modo «Versión fija con SRI» lo cubre, a cambio de que el producto
  actualice su copia, y de que una versión que rompa una ruta del cliente en `0.x` lo avise en las notas de versión con
  la versión mínima del widget.
- La lectura del producto suma un campo opcional (`widgetEmbed`): cambio aditivo de `/v1`, con el SDK regenerado.
- Al implementarse, se corrigen los textos desactualizados sobre las respuestas de Soporte (README del widget y
  [06](../06-integraciones.md#widget-para-clientes)) y se prueba en el navegador una respuesta de Soporte contra la API
  real, que hoy queda en el servidor falso.

## Alternativas consideradas
- **Esperar al hito de publicación (npm o CDN):** no exige cambios en la API, pero deja al piloto sin un camino
  sostenible y depende de una decisión de licencia que sigue abierta. Se descartó como única vía.
- **Ruta con versión y caché inmutable (`/v1/widget/<versión>/tasuke-widget.js`):** permitiría SRI y caché larga, pero
  la API solo tiene el bundle de su imagen: cada actualización rompería las páginas que nombran la versión anterior, o
  la imagen tendría que guardar todas las versiones. Se descartó; la necesidad de SRI y versión fija la cubre el modo
  «Versión fija con SRI» (§5), donde el producto aloja su copia.
- **Un ajuste nuevo del panel con la dirección pública de la API:** innecesario, porque la API ya la conoce
  (`API_PUBLIC_URL`) y puede decirla, como hace con la URL del conjunto de claves de cliente. Se descartó.
- **Ruta fuera de `/v1` (por ejemplo `/widget.js`):** más corta, pero no llega a la API con una sola dirección pública
  sin cambiar Caddy y el Ingress del chart (ADR-0052). Se descartó.
- **Servirlo desde el panel (Nuxt):** el panel es un consumidor externo que solo importa `@tasuke/sdk` y podría vivir en
  otro repositorio ([ADR-0009](0009-panel-en-monorepo.md)); acoplarle el widget rompe esa frontera, y el widget habla con la API, no con el panel.
  Se descartó.
- **Que la API dependa de `@tasuke/widget` y lo resuelva desde `node_modules`:** rompe las direcciones de dependencia
  permitidas y metería el paquete en las dependencias de producción de la imagen. Se descartó: el Dockerfile copia el
  archivo construido.
- **Un segundo build clásico (IIFE) para `<script>` sin `type="module"`, que no necesita CORS:** evitaría tocar
  ADR-0044, pero duplica el artefacto y lo aleja del que se publicará. Se descartó; puede reconsiderarse si un producto
  no puede usar módulos.
- **Limitar el CORS del script a los orígenes permitidos de algún producto:** la carga del script no trae `product-key`,
  así que solo podría ser «algún producto», como el preflight de ADR-0044, sin proteger nada (el archivo es público) y
  con una lectura de la base por cada carga. Se descartó.

## Preguntas abiertas
No quedan preguntas abiertas. El dueño del producto decidió las dos que había (2026-10-29): el fragmento del panel entra
como decisión de largo plazo, con las direcciones que dice la API (§5), y SRI se admite con el modo de versión fija,
sin una ruta con versión en la API (§5).
