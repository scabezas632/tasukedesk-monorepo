# ADR-0044: Orígenes permitidos del widget por producto (CORS)

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (orígenes permitidos también por grupo)
  y [ADR-0176](0176-portal-de-la-academia.md) (el dominio de un portal de la academia encendido cuenta como origen permitido)
- Fecha: 2026-10-09

## Contexto

El widget ([ADR-0023](0023-identidad-del-cliente-en-el-widget.md), slice 8d) corre dentro del sitio de cada
producto (por ejemplo `https://app.obrapro.cl`) y llama a la API de Tasuke Desk, que vive en otro origen. El
navegador bloquea esas llamadas salvo que la API declare, con CORS, qué orígenes las pueden hacer. Hoy la API no
declara ninguno, así que el widget solo funciona si el producto expone la API bajo su propio dominio.

Las rutas del agente no lo necesitan (el panel llama a la API desde su BFF, ADR-0012) y las de API key son solo de
servidor (regla de oro 10).

## Decisión

### 1. Cada producto define sus orígenes permitidos
- La configuración de identidad de cliente del producto suma `allowedOrigins`: lista de orígenes
  (`esquema://host[:puerto]`, sin ruta, consulta ni comodines), hasta 20, normalizados en minúsculas y sin
  duplicados. Solo `https`, salvo `http` para `localhost`, `127.0.0.1` y `[::1]` (desarrollo local).
- La configura `PRODUCT_ADMIN` del producto (ADR-0017), queda auditada por ids (ADR-0021) y el panel la muestra
  en la configuración del producto, junto a la identidad de cliente.
- Una lista vacía (el valor inicial) significa que el widget no puede usarse desde un navegador en otro origen.

> Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §1: un grupo de productos también define sus
> `allowedOrigins`, que se aplican a las peticiones con `group-key`.

### 2. CORS solo en las rutas del cliente
- Solo las rutas que acepta el token del cliente responden CORS: crear ticket con token de cliente
  (`POST /v1/tickets`), `GET /v1/me/tickets`, `GET /v1/tickets/{id}`, `POST /v1/tickets/{id}/messages` y la
  lectura de temas para clientes. Ninguna otra ruta devuelve cabeceras CORS.
  > Ampliado el 2026-10-31 ([ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §8): también
  > `GET /v1/tickets/{id}/attachments/{attachmentId}`, la descarga con el token del cliente que fija
  > [ADR-0049](0049-adjuntos.md) §4, para que el widget liste los archivos y muestre las imágenes intercaladas.
- **Preflight** (`OPTIONS`): el navegador no envía el valor de `product-key`, así que la API responde
  afirmativamente si el `Origin` está permitido en **algún** producto activo, con `Access-Control-Allow-Methods`
  de la ruta, `Access-Control-Allow-Headers: authorization, content-type, product-key`, `Access-Control-Max-Age`
  de 10 minutos y `Vary: Origin`. Si no, responde sin cabeceras CORS.
- **Petición real**: si trae `Origin`, debe estar en `allowedOrigins` del producto que identifica `product-key`;
  si no, la API responde 403 `ORIGIN_NOT_ALLOWED` (Problem Details) sin procesar la petición, para que un
  producto no pueda usarse desde el sitio de otro. Una petición sin `Origin` (de servidor a servidor) no cambia.
- Sin credenciales del navegador: el token va en `Authorization`, nunca en cookies, así que la API nunca envía
  `Access-Control-Allow-Credentials`. `Access-Control-Allow-Origin` repite el origen permitido, nunca `*`.
  > Ampliado el 2026-11-13 ([ADR-0113](0113-distribuir-el-widget-desde-la-api.md) §2): las dos rutas del archivo del
  > widget, `GET /v1/widget/tasuke-widget.js` y `GET /v1/widget/{version}/tasuke-widget.js`, responden su propio
  > CORS, `Access-Control-Allow-Origin: *` sin `Vary: Origin`, fuera de las rutas del cliente. El archivo es el mismo
  > para todos y no lleva datos de nadie; las rutas del cliente siguen como dice esta sección.

### 3. Desarrollo y pruebas sin excepciones por entorno
- Se implementa la segunda fuente de claves que ya decidió ADR-0023 y nunca se construyó: **clave pública
  configurada** (una o más, para rotar), excluyente con la URL de JWKS. Con ella, un entorno local o de prueba
  firma tokens de cliente con su propia clave sin publicar un JWKS por HTTPS; no hay ninguna relajación de reglas
  según el entorno.

## Consecuencias
- Un producto instala el widget con una etiqueta y un origen configurado, sin montar un proxy.
- La lista de un producto no habilita a otro: el preflight es permisivo para la unión, pero la petición real se
  valida por producto.
- Agregar un origen es configuración auditada, no un despliegue.
- Cambia la configuración de identidad de cliente (aditivo, `oasdiff` sin errores) y el SDK se regenera.

## Alternativas consideradas
- **Lista global por variable de entorno:** más simple, pero cualquier producto sería usable desde cualquier
  origen de la lista.
- **Sin CORS, con proxy en cada producto:** traslada el trabajo a cada producto y contradice que el widget se
  instale con una etiqueta.
- **Excepción de HTTP en el JWKS para desarrollo:** relaja una protección contra SSRF según el entorno; la clave
  pública configurada de ADR-0023 resuelve lo mismo sin excepción.
