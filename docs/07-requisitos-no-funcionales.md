# 07 — Requisitos no funcionales

## Seguridad y autorización

- La autorización vive en los casos de uso (políticas de dominio), no solo en la UI o en
  guards. Aplica igual para panel, Slack, correo, Linear y API.
- Toda escritura tiene un actor identificado; los actores no mapeados se rechazan.
- Verificación de firma en todos los webhooks (Slack, Linear, correo entrante).
- Los permisos se definen por producto, equipo y rol de producto (`AGENT`, `SUPERVISOR`,
  `PRODUCT_ADMIN`), más la marca global `PLATFORM_ADMIN` que no da acceso a tickets
  (ADR-0017).
- **Límites del intercambio de tokens** (`POST /v1/auth/exchange`, el único endpoint que cualquiera alcanza antes de
  autenticarse y cuyo intento puede costar la descarga de un JWKS). Quien llama es un servidor (el BFF del panel), así que
  todos los inicios de sesión de todos los agentes llegan desde una sola dirección: por eso el presupuesto que importa es el de
  la **identidad verificada** (proveedor y sujeto), que se cuenta cuando el proveedor ya respaldó el token (por defecto 30 por
  60 segundos y por identidad; cada agente tiene el suyo, y una cuenta ajena del proveedor sin agente también gasta el suyo). La
  dirección del cliente (IPv6 agrupada por /64) solo es un **freno**: cada intento gasta una unidad (por defecto 600 por 60
  segundos) **antes** de validar el cuerpo ni verificar nada, de forma atómica (una ráfaga concurrente no puede pasar del límite
  entre mirar y contar), y la unidad se **devuelve** solo cuando el intercambio termina con un token emitido. Así cuentan la
  basura, las caídas del proveedor (503), las identidades verificadas que ningún agente activo tiene y el rechazo del presupuesto
  de una identidad, y un inicio de sesión legítimo nunca gasta presupuesto de dirección (el BFF inicia las sesiones de muchos
  agentes desde una dirección; solo lo acota el presupuesto de cada identidad). Pasado cualquiera de los dos límites, 429 `RATE_LIMITED` con `Retry-After` (los segundos que
  quedan de su ventana; RFC 6585 y RFC 9110), declarado en el OpenAPI. Qué es verdad con el cuerpo: en Express el middleware que
  lee el cuerpo corre antes que los guards (un cuerpo que no es JSON es un 400 antes de llegar al freno), pero el freno de la
  dirección se gasta antes de validar el esquema del cuerpo y de verificar el token, de modo que una petición rechazada no cuesta
  una verificación (un cuerpo con forma inválida es un 429, no un 422). Los números salen del entorno (opcionales, con valores
  por defecto, y un valor mal formado falla el arranque nombrando solo la variable): `EXCHANGE_RATE_LIMIT_IDENTITY` y
  `EXCHANGE_RATE_LIMIT_IDENTITY_WINDOW_SECONDS` (30 y 60), `EXCHANGE_RATE_LIMIT_ADDRESS` y
  `EXCHANGE_RATE_LIMIT_ADDRESS_WINDOW_SECONDS` (600 y 60). Límites honestos del diseño: una ventana fija deja gastar el doble
  del límite en el borde entre dos ventanas; cada proceso cuenta por su cuenta (N réplicas dejan pasar N veces el límite;
  compartir los contadores es una decisión de despliegue, no tomada); las tablas de clientes están acotadas (10.000), por lo que
  una inundación desde muchas direcciones no hace crecer el proceso a costa de olvidar clientes; y tras un proxy inverso la
  dirección es la del proxy mientras la app no esté configurada para confiar en él (`trust proxy`, ajuste de despliegue que no se
  construyó). Ni la dirección ni el sujeto son datos que se repitan: deciden a quién se cuenta y no salen, ni en el problema ni en
  el log (un evento constante dice qué puerta se cerró).

## Privacidad y datos personales

- **Minimización hacia terceros:** Slack, Linear y notificaciones internas no reciben
  correo ni teléfono del cliente.
- **Retención y anonimización** configurable por producto para tickets cerrados.
- Diseñar desde el inicio considerando la Ley 21.719 de protección de datos personales
  (vigente desde diciembre de 2026): finalidad, minimización, derechos de los titulares
  (acceso, rectificación, supresión) y registro de terceros que procesan datos.
- Adjuntos en almacenamiento privado con URLs prefirmadas y escaneo antivirus.

## Auditoría

Timeline inmutable por ticket y derivación: cambios de estado, asignación, equipo,
prioridad, visibilidad, envíos y cancelaciones, con actor y fecha. Útil como evidencia
para controles de ISO 27001. Se deriva de los eventos de dominio persistidos en el outbox
(proyección `audit_entries`), guarda ids de actor y hechos, nunca cuerpos de mensajes ni datos de
contacto del cliente. La retención está pendiente (ADR-0021). Los cambios de estado, el
descarte (con su motivo, que es un código cerrado y no texto libre), la restauración y la reapertura de un ticket
`SOLVED` por un mensaje del cliente (actor `SYSTEM`, con los ids del mensaje que la causó) quedan en
esa proyección con actor y fecha; un ticket nacido de otro (seguimiento o división) guarda el tipo de origen y los ids en su
`TicketOpened`. También quedan: toda concesión, cambio y revocación de rol, de la marca `platformAdmin`, la creación y desactivación
de agentes, la vinculación de identidades (solo el proveedor), la creación y revocación de claves de API (id, producto, prefijo,
sin etiqueta, secreto ni hash) y el intercambio de tokens: `identity.token-exchanged` (agente y proveedor) cuando entra un agente
activo. Lo demás **no** se audita: un token que no verifica no prueba a nadie, y una identidad que el proveedor respaldó pero que
ningún agente activo tiene es una cuenta del proveedor, no de Tasuke; cada intento sería una fila de un outbox que no se purga y
cualquier cuenta corriente del proveedor podría hacerlo crecer. Esos casos se registran en el log con una razón constante (y el
nombre del proveedor, un slug de configuración, nunca el sujeto ni una referencia suya: un hash de un correo se invierte con un
diccionario) y están limitados por tasa. Ni el token, ni el sujeto, ni los claims, ni el correo ni el nombre del agente van en un
evento.

## Rendimiento de consultas

Los listados paginan por cursor opaco (25 por página, máximo 100), nunca por desplazamiento;
cada forma de consulta tiene un índice que termina en el orden de la página, y se lee una fila
de más para saber si hay página siguiente sin contar el total. Los de agentes y claves de API (slice 8a) van por id, el más nuevo
primero, y un test lee los planes sobre datos y comprueba cuántos documentos examina el filtro por producto.
En la configuración (slice 8b) lo mismo vale para productos, equipos, temas y empresas, y las versiones del flujo van por su número, con el índice único que ya las protege; cada
lectura tiene su proyección (una lista de versiones no trae sus aristas) y su test de planes sobre datos.

## Confiabilidad

- Outbox para no perder eventos (desde la Fase 1, con Mongo como réplica set); consumidores
  idempotentes.
- Scheduler con reclamo atómico, seguro con varias réplicas.
- Concurrencia optimista en agregados.
- Idempotencia de ingreso por `{productId, source, externalId}` (ADR-0034).
- Un seguimiento por ticket y una división por mensaje (ADR-0035): índices únicos parciales sobre `origin`, que son el único
  control sin carrera. Quien pierde la carrera se revierte entera y lee al ganador en una transacción nueva (hasta tres intentos).

## Calidad

- TDD obligatorio; cada invariante de dominio tiene al menos un test. Vitest es el único ejecutor
  (ADR-0022).
- Tests de contrato para repositorios; fixtures reales para adaptadores.
- Código, comentarios, commits y PRs en inglés; Conventional Commits validados con
  commitlint.

## Observabilidad

Logs estructurados con `ticketId`, `escalationId`, `productId` y `correlationId`;
métricas de colas (profundidad, DLQ), latencia de entrega de respuestas, tareas
programadas atrasadas y errores de integraciones. Los fallos del intercambio de tokens y los rechazos por tasa se registran con una
razón constante (`token_exchange_failed reason=...`, `token_exchange_rate_limited scope=identity|address`), nunca el token, el sujeto ni la dirección.
