---
# Published on the documentation site by apps/site (Starlight).
title: "Notas de versión"
description: "Qué trae cada versión de Tasuke Desk, cómo actualizar y qué publica cada una."
slug: guias/notas-de-version
sidebar:
  order: 5
---

# Notas de versión

Cada versión se publica con un tag `vX.Y.Z` (ver [Versiones y publicación](16-versiones-y-publicacion.md)). Mientras
Tasuke Desk esté en `0.x`, una versión menor puede traer cambios que rompen; se indica siempre en su sección.

## v0.5.0 (sin publicar)

### Qué trae

**Importador desde Zendesk** ([ADR-0078](adr/0078-importador-de-tickets-desde-zendesk.md))

- **Cambiarse desde Zendesk sin empezar de cero.** El comando `import zendesk` de la API trae los tickets abiertos de
  una cuenta de Zendesk (con `--include-closed`, también los resueltos y cerrados) con su historial, sus fechas y sus
  adjuntos, sin enviar nada a los clientes ni disparar acuses, SLA, Slack o avisos. Los tickets abiertos se siguen
  respondiendo en Tasuke, y una respuesta del cliente a un correo viejo de Zendesk se hila en el ticket importado. Tiene
  modo de prueba (`--dry-run`), informe y corte en dos pasadas. Paso a paso en
  [Importar tickets desde Zendesk](14-operacion/08-importar-tickets-desde-zendesk.md).
- **El número de Zendesk, visible y buscable.** El ticket muestra «Zendesk #12345» y la búsqueda del panel lo encuentra
  con `zendesk 12345` (en la API, `GET /v1/tickets?zendeskNumber=12345`).

**Importación desde Zendesk en el panel** ([ADR-0079](adr/0079-importacion-desde-zendesk-en-el-panel.md))

- **Una organización se muda sola, también en el servicio gestionado.** El administrador de la organización
  (`TENANT_ADMIN`) tiene en el panel «Importar desde Zendesk»: conecta la cuenta con un token de API (guardado sellado,
  nunca vuelve al panel), mapea marcas, grupos, estados personalizados y prioridades en pantalla (o con el JSON del
  comando), prueba con una vista previa, importa (con «incluir cerrados» como opción avanzada), hace la pasada de corte y
  termina la migración, que borra el token. Paso a paso en
  [Importar desde Zendesk en el panel](14-operacion/09-importar-desde-zendesk-en-el-panel.md).
- **Corridas en segundo plano.** Cada vista previa o importación es una corrida que avanza por lotes en el planificador,
  sigue aunque se recargue la página o se reinicie la API, y muestra su progreso, su informe por ticket (descarga en
  JSON o CSV) y el historial de corridas. Una sola corrida activa por organización, compartida con el comando. Una
  corrida que pasa 3 horas sin avanzar se cierra como `ABANDONED`; el detalle por ticket se borra a los 90 días.
- **El comando `import zendesk` usa el mismo motor:** ya no lee la exportación entera en memoria, guarda cada ejecución
  (visible en el panel) y su informe suma `runId`, `state` y `failureReason`. `SIGINT` o `SIGTERM` cancelan la ejecución
  después del lote en curso. Detalle en [Importar tickets desde Zendesk](14-operacion/08-importar-tickets-desde-zendesk.md).
- **Requisitos de la instalación** para la importación desde el panel: clave maestra de secretos
  (`SECRET_SEALING_KEYS`), el planificador encendido en algún proceso de la API y salida HTTPS a `*.zendesk.com`.
- **Los tokens de API de Zendesk vencen:** Zendesk borra los que no se usan en 30 días y todos dejan de funcionar el
  2027-04-30. La migración tiene que terminar antes; la conexión por OAuth está pendiente.
- API (altas, no rupturas), bajo `/v1/imports/zendesk`: `GET`/`PUT`/`DELETE /connection`, `POST /connection/test`,
  `GET /catalog`, `GET /targets`, `GET`/`PUT /setup`, `POST /setup/import`, `GET /setup/export`, `POST`/`GET /runs`,
  `GET /runs/current`, `GET /runs/{id}`, `POST /runs/{id}/cancel`, `GET /runs/{id}/items`, `GET /runs/{id}/report`
  (`?format=json|csv`) y `POST /finish`. Todas exigen `TENANT_ADMIN`. El SDK suma sus métodos, entre ellos
  `zendeskImportReportOpen`, que abre el informe como flujo.

### Cambios que rompen

- **Un autor nuevo en los mensajes** (`GET /v1/tickets/{id}`): un mensaje importado de otra mesa de ayuda cuyo autor no
  se emparejó con un agente tiene `author: { type: "IMPORTED", displayName }`, sin `id`. Un cliente que asuma que el
  autor es siempre `CONTACT` o `AGENT` debe tratar ese caso.
- **Un valor nuevo en el historial** (`GET /v1/tickets/{id}/activity`): la entrada `TICKET_IMPORTED`, con
  `importedFrom` y `externalNumber` («Importado desde Zendesk #12345»). Un cliente debe ignorar los valores que no conoce.

Estos cambios en `/v1` se aceptan mientras Tasuke Desk está en `0.x` y `/v1` no tiene consumidores
publicados ([ADR-0016, actualización del 2026-10-18](adr/0016-api-first-y-consumidores.md#actualización-2026-10-18-cambios-incompatibles-en-v1-durante-0x));
la comprobación de compatibilidad los ignora solo frente a `v0.4.0`.

## 0.4.0 — 2026-10-21

Publicada desde la etiqueta `v0.4.0` (commit `a3e14f70`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

### Qué trae

**Adjuntos** ([ADR-0072](adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md))

- **Cambiar de almacén sin perder adjuntos.** Una instalación puede mover el contenido de sus adjuntos de un almacén a
  otro (GridFS → S3, S3 → GridFS, un bucket a otro) con la API en marcha: se declara el almacén anterior, el comando
  `attachments copy-store` copia y verifica el SHA-256 de cada archivo, se puede repetir y retoma donde quedó. Paso a
  paso en [Cambiar el almacén de adjuntos](14-operacion/06-cambiar-el-almacen-de-adjuntos.md).
- **Retención de los adjuntos.** El administrador de la organización elige cuántos días se conservan los adjuntos (90
  por defecto, de 7 a 3.650), contados desde que el ticket se resuelve, se cierra o se descarta (por defecto) o desde la
  subida de cada archivo ([detalle](04-casos-de-uso.md#retención-de-los-adjuntos-adr-0072)). **Nada se borra hasta que
  un administrador de la organización guarda la configuración** y confirma cuántos archivos se borrarán; hasta
  entonces la tarea diaria solo cuenta.
- **Cambio visible para los agentes**, una vez guardada la retención: un adjunto vencido pierde su contenido y su nombre,
  y la conversación muestra «Adjunto expirado» con el tipo y el tamaño, sin descarga; el historial del ticket registra
  cuántos expiraron. Alargar el plazo no recupera lo borrado. Con S3 y versionado, el contenido borrado se conserva
  hasta 35 días más como versión anterior ([Respaldo y restauración](14-operacion/02-respaldo-y-restauracion.md#retención-de-los-adjuntos)).
- API: `GET`/`PUT /v1/installation/attachment-retention` y `GET /v1/installation/attachment-retention/preview`;
  descargar un adjunto expirado responde 410 `ATTACHMENT_EXPIRED`; una respuesta programada cuyo adjunto expira antes de
  salir queda «Fallida» con `ATTACHMENTS_EXPIRED`.

**Correo del cliente y respuestas** ([ADR-0073](adr/0073-firma-y-limpieza-del-correo-entrante.md))

- **Cambio de comportamiento: las respuestas dejan de citar.** Por defecto, una respuesta por correo ya no cita el
  último mensaje del cliente, **también en los productos que ya existen**, hasta que un `PRODUCT_ADMIN` elija la cita
  en los ajustes de respuesta del producto («Cita en la respuesta»: «Último mensaje del cliente, sin firma») o por la
  API (`PUT /v1/products/:productId/reply-settings` con `quoteMode: "LAST_CUSTOMER_MESSAGE"`). Con la cita elegida, la
  firma del cliente nunca se cita. **Avisar al piloto antes de desplegar.**
- **Cuerpo limpio.** Del correo que llega se quitan los enlaces y teléfonos repetidos de Gmail (`texto <url>`) y las
  marcas de imágenes remotas dentro de la firma; las imágenes remotas nunca se descargan. El HTML original sigue
  guardado como adjunto derivado ([detalle](05-flujos.md#cuerpo-limpio-firma-plegada-e-imágenes-en-línea-adr-0073)).
- **Firma plegada e imágenes en línea.** El panel pliega la firma del cliente tras «Firma» (el texto completo sigue
  guardado) y muestra las imágenes en línea en su lugar. El reflejo en los hilos internos de Slack omite la firma. Un
  último párrafo con números que no son teléfonos (un pedido, una factura, un monto) no se pliega como firma.
- **Solo correo nuevo.** No hay backfill: los mensajes anteriores se ven como antes.
- Operación: el log `signature_detected` y los contadores `tasuke_email_signatures_detected_total{source}` y
  `tasuke_email_body_cleaned_total{kind}`, sin texto ([logs](14-operacion/03-logs.md#casillas-de-correo)).
- API (aditivo): `email.signatureStart` y `email.inlineImages` en los mensajes de correo, y `quoteMode` en los ajustes
  de respuesta del producto (`NONE` por defecto o `LAST_CUSTOMER_MESSAGE`; opcional en el `PUT`).

**Tickets relacionados y respuesta común** ([ADR-0076](adr/0076-respuesta-comun-a-tickets-relacionados.md))

- **Tickets relacionados.** La mesa de ayuda relaciona tickets del mismo producto desde «Más acciones» › «Relacionar con
  otro ticket», sin derivarlos: solo los agrupa. El ticket muestra sus relacionados. Solo cuentan las relaciones
  directas, así que en una caída conviene relacionar todos los tickets afectados con un ticket principal.
- **Respuesta común con un solo «Deshacer».** «Responder a los relacionados» (desde el ticket) y «Responder a todos los
  tickets» (desde la página de una derivación) envían un mismo texto a cada ticket del grupo. Antes de enviar, el
  diálogo lista exactamente quién la recibe (un ticket resuelto aparece desmarcado). Cada cliente recibe su propia
  respuesta en su ticket, con la firma y la cita de su producto, sin ver a los demás. Las respuestas se preparan
  primero y salen **todas juntas** al terminar la ventana del producto; un solo «Deshacer» las cancela a todas mientras
  tanto. En cada ticket, la respuesta dice «Parte de una respuesta común» y no tiene «Deshacer» propio.
- **Derivar vincula los relacionados.** Al derivar un ticket que tiene relacionados, cada relacionado que lo admite se
  vincula a la derivación (y su cliente puede recibir el aviso de derivación). El diálogo de derivar dice cuántos son,
  y la derivación muestra los que no se vincularon y por qué.
- Operación: logs `common_reply_*` con ids solamente ([logs](14-operacion/03-logs.md#respuesta-común)).
- API (aditivo): `GET`/`POST /v1/tickets/:id/related-tickets`, `DELETE /v1/tickets/:id/related-tickets/:relatedTicketId`,
  `POST /v1/common-replies`, `GET /v1/common-replies/:id` y `POST /v1/common-replies/:id/cancel`; `relatedLinkSkips` y,
  en cada ticket, `statusCategory` y `discarded` en la derivación; `commonReplyId` en la entrega de una respuesta.
  Deshacer desde su ticket una respuesta de una respuesta común responde 409 `REPLY_IN_COMMON_REPLY`.

**Asignar y soltar una derivación** ([ADR-0071](adr/0071-asignar-una-derivacion.md))

- La página de una derivación ofrece «Asignar», con los miembros activos del equipo donde está, y «Soltar», con
  confirmación. Pueden hacerlo los miembros de ese equipo y los supervisores del producto; la mesa de ayuda no, por
  serlo. Asignar una derivación pendiente equivale a que la persona la tome; en una que ya se trabaja cambia quién la
  tiene, sin cambiar de tramo.
- La campana avisa a quien recibe la derivación, a quien se la quitaron y, cuando una persona la suelta, a los miembros
  activos del equipo; nadie recibe aviso de lo que hizo. El historial del ticket dice quién asignó y quién soltó.
- En Slack, el hilo del producto dice que la derivación se asignó a un miembro del equipo, sin nombres, y una
  derivación soltada por una persona se avisa en el hilo del producto y en el del equipo, nunca en un canal externo.
- API: `PUT /v1/escalations/:id/assignee` con `{ agentId }` y `POST /v1/escalations/:id/release`; 422
  `ASSIGNEE_NOT_IN_TEAM` si la persona no es miembro activo del equipo. Avisos nuevos `ESCALATION_ASSIGNED`,
  `ESCALATION_UNASSIGNED` y `ESCALATION_RELEASED`; en el historial, `ESCALATION_ASSIGNED` y `releasedBy` en
  `ESCALATION_RELEASED`.

**Slack: la pestaña Inicio** ([ADR-0074](adr/0074-app-home-de-slack-como-bandeja-personal.md))

- La pestaña **Inicio** de la app de Tasuke Desk es la bandeja personal de cada agente, leída como ese agente con sus
  permisos: «SLA en riesgo o vencido», «Mis tickets», «Pendientes de comunicar» (solo la mesa de ayuda, con cuántos
  tickets de sus equipos están ahí sin responsable), «Mis derivaciones» y «Derivaciones de mi equipo». Cada sección
  muestra hasta cinco filas y enlaza la lista completa en el panel, en el producto al que pertenece. Las filas llevan
  solo hechos (número, producto, asunto, nombre del contacto y empresa, SLA, estado): nunca el correo, el teléfono ni el
  texto de un mensaje o de una derivación.
- Desde el Inicio se **toma** una derivación pendiente del equipo y la mesa de ayuda **vincula** un ticket suyo a una
  derivación abierta o lo **desvincula**. Deciden los mismos casos de uso del panel; el resultado o el motivo del
  rechazo se dice arriba del Inicio.
- El Inicio se actualiza solo cuando algo lo cambia (asignaciones, estados, pasos de una derivación, SLA), unos 15
  segundos después y solo para quien lo abrió en los últimos 14 días, además del botón «Actualizar». Un usuario de
  Slack sin agente activo ve un aviso sin datos.
- Requiere actualizar el manifiesto de la app ya creada (ver «Actualizar desde 0.3.0»). Sin `PUBLIC_URL`, el Inicio no
  enlaza al panel.
- API (aditivo): en `GET /v1/tickets`, los filtros `slaAtRisk=true` y `syncRole` y el orden `sort=due`.

**Slack: contenido de los mensajes y avisos** ([ADR-0070](adr/0070-contenido-de-los-mensajes-en-las-integraciones.md))

- Configuración nueva de la organización, **«Mostrar el contenido de los mensajes en las integraciones»**, apagada por
  defecto, en la sección Slack de la página **Instalación**; solo un administrador de la organización la cambia.
  Encendida, el hilo de un canal interno muestra el motivo y el resumen de una derivación, el texto al resolverla o
  devolverla, la pregunta y la respuesta de una solicitud de información y el motivo de una redirección; el hilo del
  equipo recibe también ese diálogo. Un mensaje reflejado nombra sus archivos (hasta diez, enlazados al ticket en el
  panel) en vez de contarlos; los archivos nunca se suben a Slack. Los canales externos siguen sin recibir nada de una
  derivación. Al apagarla, el panel advierte que lo ya publicado queda en Slack.
- Siempre, con la configuración encendida o apagada: el correo del contacto del ticket se reemplaza en todo texto que
  Tasuke publica en Slack, y un `@channel` o `@here` escrito como texto nunca notifica.
- Un botón de derivación rechazado en Slack dice por qué (no es miembro del equipo, hay que tomarla primero, ya está
  cerrada). «Solicitar información» solo abre su modal en una derivación en curso, y si el envío se rechaza devuelve la
  pregunta escrita para no perderla.
- API (aditivo): `GET`/`PUT /v1/installation/integration-content`.

**Panel**

- Nuevo aspecto por capas: la barra lateral corre como franja sobre el área de trabajo, y la lista y el ticket abierto
  se ven como hojas elevadas. La configuración del producto en la barra se agrupa en Personas, Tickets y Canales; cada
  pantalla de configuración lleva su acción principal en el encabezado y dice siempre para qué sirve.
- La pantalla de respuestas muestra tarjetas con su estado («Configurado», «Encendido», «Apagado»); un aviso apagado
  ofrece empezar con el texto predeterminado. Tasu aparece en la campana cuando hay avisos sin leer.
- **Volver a la página pedida al ingresar.** Un enlace al panel abierto sin sesión (por ejemplo, desde el Inicio de
  Slack) lleva al ingreso y, después, a esa misma página, con su producto y su sección; también cuando la sesión vence a
  mitad de una página.
- Correcciones del piloto: la página de invitación se puede leer antes de llevar al proveedor de ingreso; «Primeros
  pasos» actualiza su cuenta sin recargar y cada paso es un enlace; el selector de producto muestra su prefijo; los
  errores y advertencias se leen en rojo y amarillo; una descarga cortada a mitad avisa del error.

**Instalación**

- `scripts/install.sh --force` y el chart rechazan un almacén anterior igual al nuevo con la misma regla que la API (el
  chart compara el endpoint sin distinguir mayúsculas ni barras finales), en vez de dejar una configuración con la que
  la API no arranca.

### Actualizar desde 0.3.0

Con el procedimiento de siempre ([Operación, «Actualizar»](14-operacion/01-actualizar.md) o
[Kubernetes, «Actualizar»](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md#actualizar)). Además:

- **Antes de desplegar, avisar al piloto** de que las respuestas dejan de citar el último mensaje del cliente hasta que
  un `PRODUCT_ADMIN` elija la cita (ver arriba).
- **Sin variables nuevas obligatorias.** Opcionales, solo mientras se cambia de almacén de adjuntos:
  `ATTACHMENT_STORE_PREVIOUS` y `ATTACHMENT_PREVIOUS_S3_*` (en Kubernetes, los valores `api.attachments.previous.*` del
  chart). Cambiar de almacén (por ejemplo, a S3) es opcional
  ([Cambiar el almacén de adjuntos](14-operacion/06-cambiar-el-almacen-de-adjuntos.md)).
- **La retención de los adjuntos no borra nada** hasta que un administrador de la organización la guarda en el panel.
- **Slack:** para tener la pestaña **Inicio**, actualizar el manifiesto de la app ya creada; no se crea una app nueva y
  los alcances no cambian
  ([Actualizar el manifiesto](13-instalacion/07-gmail-y-slack.md#actualizar-el-manifiesto-de-una-app-ya-creada)). Sin
  ese paso, todo lo demás funciona igual.
- **El contenido de los mensajes en las integraciones** empieza apagado: Slack recibe lo mismo que en 0.3.0, salvo el
  correo del contacto, que ahora se reemplaza.
- **Colecciones e índices nuevos** de MongoDB (relaciones entre tickets, respuestas comunes, retención, copias entre
  almacenes, configuración de las integraciones, el Inicio de Slack y la clave de deduplicación del outbox): la API los
  crea sola al arrancar.
- **Volver a 0.3.0** después de actualizar exige restaurar el respaldo: la migración de esta versión hace que 0.3.0 se
  niegue a arrancar sobre esos datos (`MigrationDowngradeError`).

### Migraciones de datos

- `2026-10-21-001-ticket-retention-starts-at`, por organización: fija desde cuándo cuenta la retención en los tickets
  ya resueltos, cerrados o descartados (con la fecha del último cambio de estado o del descarte). Es idempotente y no
  cambia ningún adjunto.

ADR-0073 no trae migración: un producto sin `quoteMode` se lee como `NONE` y los mensajes guardados no se recalculan.
ADR-0076 tampoco: `ticket_relations` y `common_replies` son colecciones nuevas, y los campos nuevos de mensajes y
derivaciones son opcionales.

### Cambios que rompen

- **El `filename` de un adjunto puede ser `null`** cuando el adjunto expiró (`expiredAt` con valor), en
  `GET /v1/tickets/{id}` y `POST /v1/tickets/{id}/attachments`. Un cliente que asuma que siempre hay nombre debe tratar
  ese caso.
- **Valores nuevos en listas cerradas:** los avisos de `GET /v1/me/notifications` pueden ser `ESCALATION_ASSIGNED`,
  `ESCALATION_UNASSIGNED` o `ESCALATION_RELEASED`, y el historial de `GET /v1/tickets/{id}/activity` trae las entradas
  `ESCALATION_ASSIGNED`, `ATTACHMENTS_EXPIRED`, `TICKET_RELATED` y `TICKET_UNRELATED`. Un cliente debe ignorar los
  valores que no conoce.

Estos cambios en `/v1` se aceptan mientras Tasuke Desk está en `0.x` y `/v1` no tiene consumidores
publicados ([ADR-0016, actualización del 2026-10-18](adr/0016-api-first-y-consumidores.md#actualización-2026-10-18-cambios-incompatibles-en-v1-durante-0x));
la comprobación de compatibilidad los ignora solo frente a `v0.3.0`.

### Limitaciones conocidas

- Asignar y soltar una derivación solo se hace desde el panel; Slack solo lo cuenta.
- En el Inicio de Slack, el enlace a la lista completa de «SLA en riesgo o vencido» y de «Pendientes de comunicar» abre
  los tickets abiertos del agente: el panel todavía no tiene esos filtros.
- La pestaña de mensajes de la app de Slack sigue apagada. El servidor MCP de solo lectura para Slackbot
  ([ADR-0077](adr/0077-servidor-mcp-de-solo-lectura-para-slackbot.md)) está decidido, pero no construido.
- Alargar la retención no recupera los adjuntos ya borrados, y la limpieza del correo de ADR-0073 solo se aplica al
  correo nuevo.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.4.0` (`sha256:a7099afb8226aa2c4eec3d79e481ce7457a9346c5ce8b4dab2d9269060bcf59a`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.4.0` (`sha256:90299c85dad97739ca932d9e372498c00c1f63764ae6cae73abe19b820ded7f0`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.4.0` (`sha256:48202c59c2cec7d7051bd1a78e5790cdf404ae24d5f99aef7da1585fc8be5152`) |

## 0.3.0 — 2026-10-19

Publicada desde la etiqueta `v0.3.0` (commit `6bff178a`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

### Qué trae

**Agentes**

- **Enlace de invitación para vincular la cuenta de un agente** ([ADR-0069](adr/0069-enlace-de-invitacion-para-agentes.md)).
  En Plataforma → Agentes, un administrador de la organización elige «Invitar a vincular su cuenta» en la fila de un
  agente activo, elige el proveedor de ingreso (Google, Google Workspace u OIDC) y copia un enlace que se muestra una
  sola vez. La persona lo abre, entra con ese proveedor y su cuenta queda vinculada al agente: ya no hace falta copiar
  a mano el identificador de la cuenta. Es la forma de dar de alta a agentes con cuentas personales de Google, que no
  tienen alta automática (ADR-0047).
- El enlace vale 72 horas y un solo uso. Cada agente tiene como mucho una invitación vigente: emitir otra reemplaza a la
  anterior, y vincular una identidad a mano o desactivar al agente la anula. La fila del agente muestra la invitación
  pendiente y su vencimiento, y permite revocarla.
- Si la persona entra con una cuenta que ya es de otro agente, el panel se lo dice y la invitación sigue valiendo para
  que pruebe con otra cuenta.
- API: `POST` y `DELETE /v1/agents/{id}/invitations`; la lectura de un agente incluye `invitation` (`expiresAt` o
  `null`, nunca el valor del enlace); `POST /v1/auth/oidc/authorizations` acepta `invitation`, y
  `POST /v1/auth/oidc/sessions` puede responder 409 `IDENTITY_LINKED_TO_ANOTHER_AGENT`.

**Correo**

- Una persona que también es agente y abre un ticket escribiendo a la casilla de soporte ya puede seguir su propia
  conversación: sus respuestas en ese hilo entran como mensajes suyos en el ticket, y no como notas internas ni quedan
  retenidas cuando no puede ver el ticket desde el panel. Un agente que solo está en copia del hilo sigue dejando una
  nota interna, como antes.

### Actualizar desde 0.2.0

No hay variables nuevas ni pasos manuales: basta con desplegar las imágenes y el chart `0.3.0`.

### Migraciones de datos

Ninguna. La colección nueva `agent_invitations` y sus índices los crea la API al arrancar, y el campo opcional
`invitationHash` de los intentos de ingreso no cambia ningún documento existente.

### Cambios que rompen

Ninguno. Los cambios en `/v1` son aditivos.

### Limitaciones conocidas

- Solo un administrador de la organización invita; un administrador de producto todavía no.
- El enlace se entrega copiándolo desde el panel; Tasuke no lo envía por correo.
- No hay forma de desvincular una identidad de un agente.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.3.0` (`sha256:3816e3732816a0e68698140a9d422b1c58bacd20a68ad370b461aa069a4f7d9b`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.3.0` (`sha256:38ef7ab9e3942fbd4c3ca10ec30ddefe4b9671b6441e22e2080e5a18736dcd8c`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.3.0` (`sha256:6a155038c86464630fbd6470784ac2275ce5cf79ebbb2216a95a122f655e386d`) |

## 0.2.0 — 2026-10-19

Publicada desde la etiqueta `v0.2.0` (commit `ac81d89e`). Las referencias de las imágenes y del chart están en
«Artefactos», al final de esta sección.

### Qué trae

**Derivaciones**

- La mesa de ayuda **deriva** un ticket a un equipo especialista del mismo producto, con motivo y resumen, desde las
  acciones del ticket en el panel o desde Slack. Mientras haya derivaciones abiertas, el ticket queda «En revisión
  interna»; el cliente sigue viendo «En curso».
- El equipo destino **toma**, **solicita información**, **resuelve**, **devuelve** (con motivo) o **redirige** (con
  motivo, a otro equipo especialista del producto; hasta 2 redirecciones por derivación). Resolver lo puede hacer quien
  la tomó o un supervisor del equipo destino. La mesa de ayuda **responde a la derivación** cuando se le pide
  información. Al cerrarse la última derivación, el ticket pasa a «Pendiente de comunicar» si alguna se resolvió, o a
  «En progreso» si todas se devolvieron.
- **Notas de la derivación desde los dos lados**: las escriben la mesa de ayuda dueña del ticket y el equipo destino
  mientras está abierta. Son internas y nunca llegan al cliente.
- El especialista ve el ticket derivado y su conversación **en solo lectura** y sin el correo ni el teléfono del
  cliente; nunca responde al cliente.
- **Cola de cada equipo** (Derivaciones) y **«Mis derivaciones»** para la mesa de ayuda: las derivaciones abiertas de
  los tickets asignados al agente o, con un filtro, de todos los tickets de sus equipos de mesa de ayuda.
- Avisos en la campana para el agente asignado al ticket cuando se pide información, se resuelve o se devuelve una
  derivación.
- **Varios tickets en una derivación**: la mesa de ayuda vincula un ticket a una derivación abierta del mismo producto
  desde «Más acciones» del ticket («Vincular a una derivación abierta»), hasta 50 tickets por derivación, y desvincula
  cualquiera salvo el de origen desde la página de la derivación. Cada ticket vinculado se comporta como derivado: pasa
  a «En revisión interna», no se resuelve mientras la derivación siga abierta y recibe el aviso al cliente de su
  ventana. El equipo destino trabaja una sola derivación. En Slack todavía no se vincula.
- **Aviso al cliente al derivar** (opcional, apagado por defecto): una plantilla por producto en **Producto ›
  Respuestas**, con solo tres campos permitidos (número del ticket, nombre del producto y nombre de pila del contacto) y
  nunca datos de la derivación. Sale solo para tickets de correo, como mucho uno por ventana de derivación y nunca dos
  en 24 horas para el mismo ticket, 5 minutos después de derivar.

**Slack**

- Integración opcional: el panel sigue siendo el espacio de trabajo completo. La instalación se conecta con una app
  propia creada desde un manifiesto y una conexión saliente (Socket Mode): no hace falta exponer ninguna URL pública
  ([Instalación, «Conectar Slack»](13-instalacion/07-gmail-y-slack.md#conectar-slack)).
- Un hilo por ticket en el canal del producto y un hilo por derivación en el canal del equipo destino, con canal de
  triage aparte. Las actualizaciones de un hilo se publican en el orden en que ocurrieron.
- **Trabajo desde Slack**: lo escrito en el hilo de un ticket es una nota interna (en el canal de un equipo, una nota de
  la derivación); los botones toman, derivan, cambian el estado y responden al cliente con vista previa, **Deshacer** y
  **Enviar ahora**. En el canal del equipo: tomar, solicitar información, devolver y redirigir la derivación; la mesa de
  ayuda agrega notas y responde a la derivación desde el hilo del ticket. Resolver una derivación se hace en el panel.
- Cada usuario de Slack actúa como el agente activo con su mismo correo; sin agente, no se ejecuta nada. Un canal
  compartido con otra organización (Slack Connect) solo recibe datos mínimos y nada de lo que se escribe en él se
  ejecuta.

**Contactos**

- Directorio de **Contactos** y página de cada contacto en el panel (**Directorio › Contactos**), con su historial de
  tickets; la página de una empresa muestra sus tickets. El ticket enlaza a su contacto y a su empresa.
- Lo ve quien es miembro de un producto que conoce al contacto. La mesa de ayuda ve y busca por correo; un especialista
  ve nombre, empresa y los tickets que pasaron por una derivación a su equipo, **sin el correo**, y no puede buscar por
  correo.
- La búsqueda es un `POST /v1/contacts/search` con el texto en el cuerpo, para que nunca quede en una dirección ni en el
  historial del navegador.

**SLA y políticas**

- **Calendario laboral por producto** (zona horaria IANA, horario semanal y feriados) y relojes de **primera respuesta**
  y **resolución** por prioridad, que cuentan solo tiempo hábil.
- **Pausas**: `Esperando cliente` siempre pausa el reloj del cliente; la pausa en revisión interna es un ajuste del
  producto, apagado por defecto. Mientras el ticket está derivado, una respuesta marcada con **«Esperar respuesta del
  cliente»** pausa el reloj desde su entrega hasta que el cliente vuelve a escribir. Un ticket descartado pausa sus
  relojes.
- **Metas por nivel** para las derivaciones (tiempo para tomar y para resolver), con pausa mientras esperan
  información.
- **Políticas de SLA por empresa**: varias políticas con nombre por producto, una por defecto, y una política asignada
  por empresa y producto (**Producto › SLA**, pestañas **General**, **Políticas** y **Empresas**). El agente ve el nombre
  de la política aplicada en el ticket y en la derivación; el cliente nunca.
- Insignias de SLA (vence en, en riesgo, vencido, en pausa) en la bandeja, el ticket y las derivaciones; filtro
  **«Vencidos»**; el triage se ordena por prioridad y vencimiento más cercano, y las colas de derivaciones por el
  vencimiento de su meta por nivel.
- Avisos en la campana cuando una meta entra en riesgo y cuando vence (en el piloto, no por Slack ni por correo).
- Las metas quedan fijas en cada reloj: un cambio de metas o de política vale para los relojes que empiezan después;
  un cambio de prioridad o de empresa del ticket los recalcula, y un cambio de calendario vale para el tiempo que falta.

**Actividad del ticket**

- El detalle del ticket tiene un área **«Actividad»** con tres vistas: **«Conversación»** (mensajes y notas, como
  antes; es la vista por omisión), **«Historial»** (solo los hechos) y **«Todo»** (las dos mezcladas por fecha). El
  panel recuerda la vista elegida por cada agente en ese navegador.
- Cada hecho es una línea (quién, qué y cuándo) que se despliega para ver el detalle: cambios del ticket, pasos de sus
  derivaciones (vincular y desvincular incluidos), avisos automáticos al cliente, SLA en riesgo o vencido y rebotes.
  Ningún hecho muestra el correo o el teléfono del cliente ni el texto de un mensaje.
- Un especialista solo ve los hechos de las derivaciones que puede leer. El historial empieza con esta versión: los
  hechos anteriores no se reconstruyen.

**Panel**

- **«Ampliar»** el ticket abierto en una pantalla ancha: ocupa todo el espacio de trabajo en dos columnas, la actividad
  y los redactores a la izquierda y la cabecera, sus datos y las derivaciones a la derecha. «Reducir» lo devuelve al
  panel lateral. La dirección lleva `full=1`, ▲ ▼, `j` y `k` pasan al ticket vecino sin salir de la vista ampliada, y el
  panel recuerda la elección de cada agente en ese navegador. En el teléfono no cambia nada.
- **Campana de avisos** personales (ticket asignado, mensaje del cliente, derivaciones y SLA), con el conteo de no
  leídos.
- Estado automático de la conversación: una respuesta entregada lleva un ticket nuevo o abierto a «Esperando cliente»,
  y un mensaje del cliente devuelve a «En progreso» un ticket que esperaba al cliente.
- **Renombrar** productos y equipos (sin cambiar su id ni su prefijo) y **reactivar** un agente desactivado, que vuelve
  con sus identidades y sus roles.
- Al crear un producto se elige su **zona horaria**.

**Operación**

- **Métricas operativas** en formato Prometheus, en un puerto propio y apagadas por defecto
  ([Operación, «Métricas»](14-operacion/04-salud-y-metricas.md#métricas)): scheduler, outbox, correo, respuestas, avisos del sistema,
  adjuntos y migraciones pendientes, con alertas sugeridas.
- La CI ya no corre en cada push a `main`: corre en las pull requests, en cada versión y a mano
  ([Versiones y publicación](16-versiones-y-publicacion.md#integración-continua)).

**API y compatibilidad**

- Rutas nuevas (todas en `/v1`): derivaciones (`/v1/tickets/:id/escalations`, `/v1/escalations` y sus acciones
  `take`, `request-information`, `provide-information`, `resolve`, `return`, `redirect` y `notes`, y
  `/v1/me/escalations`); avisos (`/v1/me/notifications`); contactos (`GET /v1/contacts`, `GET /v1/contacts/:contactId`,
  `POST /v1/contacts/search`); SLA (`/v1/products/:productId/sla` con sus políticas y empresas, y
  `/v1/companies/:companyId/sla-policies`); aviso de derivación (`/v1/products/:productId/escalation-notice`); Slack
  (`/v1/installation/slack`, canales de producto, equipo y triage); `PUT /v1/products/:productId/name`,
  `PUT /v1/teams/:teamId/name`, `POST /v1/agents/:id/reactivation` y `GET /v1/tickets/:id/activity`. Ninguna ruta de 0.1.0 se retiró.
- Los errores Problem Details (RFC 9457) de tipo 4xx que se refieren a un dato de la petición llevan los miembros
  `field` (el campo rechazado) y `reason` (un código fijo), nunca el valor. `TasukeApiError` del SDK los expone: un
  cliente ya no necesita interpretar `detail`.

**Rebotes de correo**

- Tasuke lee los avisos de entrega de Gmail que llegan a la casilla de soporte. Solo tiene en cuenta los avisos
  autenticados sobre el destinatario principal de una respuesta. Un aviso de otro destinatario o de un envío anterior
  no cambia nada.
- Una respuesta **rebotada** se ve en el ticket como «No entregado», con el motivo: la dirección no existe, la casilla
  está llena o no está disponible, el servidor del cliente la rechazó, u otro motivo. Se puede **reenviar** como
  cualquier respuesta fallida. El rebote no deshace la primera respuesta del SLA ni cambia el estado del ticket.
- Una respuesta con la **entrega demorada** sigue como «Enviada» y muestra «Entrega demorada» con la hora del último
  aviso.
- El autor de la respuesta y el agente asignado reciben un aviso en la campana con el motivo. Si el ticket no tiene
  asignado, el aviso va a los supervisores de la mesa de ayuda.
- El contacto queda con la **marca de dirección rebotada**: el ticket y el editor de la respuesta advierten que un
  correo anterior rebotó, con el motivo y la fecha y sin mostrar la dirección. La advertencia nunca impide enviar. La
  marca se borra cuando el contacto escribe desde esa dirección con un correo autenticado o cuando cambia su correo.
- Ni los avisos, ni los registros, ni las métricas guardan la dirección del cliente ni el texto del aviso de Gmail.

### Actualizar desde 0.1.0

Con el procedimiento de siempre ([Operación, «Actualizar»](14-operacion/01-actualizar.md) o
[Kubernetes, «Actualizar»](15-despliegue-en-kubernetes/06-actualizar-y-volver-atras.md#actualizar)). Además:

- **Sin variables nuevas obligatorias.** Opcionales: `METRICS_ENABLED`, `METRICS_PORT` y `METRICS_HOST` (en Kubernetes,
  los valores `api.metrics.*` del chart) y `SLACK_LOCALE` y `SLACK_SOCKET_MODE_ENABLED`. Slack se conecta desde el panel,
  no con variables.
- **Colecciones e índices nuevos** de MongoDB (derivaciones, avisos de los agentes, políticas de SLA por empresa, Slack,
  el orden de los hilos y el historial de los tickets): la API los crea sola al arrancar.
- **El SLA empieza desactivado en los productos existentes.** Se activa en **Producto › SLA** (su `PRODUCT_ADMIN`);
  solo reciben reloj los tickets creados después de activarlo. Los productos nuevos nacen con el SLA activado y valores
  por defecto (lunes a viernes de 09:00 a 18:00 en la zona elegida al crearlos).
- **El aviso al cliente al derivar** empieza apagado en todos los productos.
- **Slack** es opcional; si se conecta, la API debe poder salir por HTTPS a `slack.com` y `*.slack.com`.
- **Volver a 0.1.0** después de actualizar exige restaurar el respaldo: la migración de esta versión hace que 0.1.0 se
  niegue a arrancar sobre esos datos (`MigrationDowngradeError`).

### Migraciones de datos

- `2026-10-13-001-system-notices-window-key`: quita el índice único por ticket y tipo de `system_notices`, que impediría
  un aviso de derivación por cada ventana; el índice nuevo (por ticket, tipo y ventana) lo crea la API al arrancar. No
  cambia registros.

### Cambios que rompen

- **Crear un producto exige `timeZone`** (`POST /v1/products`): una zona IANA con nombre, como `America/Santiago`. Un
  desfase fijo (`+03:00`) o una zona desconocida se rechazan con 422 `INVALID_PRODUCT_DATA` y `field: "timeZone"`. El
  panel ya la pide.
- **Los filtros de la lista de tickets aceptan uno o varios valores** (`GET /v1/tickets`): `assignee`, `ownerTeamId`,
  `priority`, `statusCategory` y `topicId` se pueden repetir (`?priority=HIGH&priority=URGENT`), hasta 20 valores
  distintos por filtro; más de 20 se rechazan. Un solo valor sigue funcionando igual, pero un cliente generado desde el
  documento OpenAPI ahora los ve como listas.
- **Quitar el responsable de un ticket responde `assigneeId: null`** (`PUT /v1/tickets/{id}/assignee`): un cliente que
  lea esa respuesta debe aceptar `null`.

Estos cambios en `/v1` se aceptan mientras Tasuke Desk está en `0.x` y `/v1` no tiene consumidores
publicados ([ADR-0016, actualización del 2026-10-18](adr/0016-api-first-y-consumidores.md#actualización-2026-10-18-cambios-incompatibles-en-v1-durante-0x));
la comprobación de compatibilidad los ignora solo frente a `v0.1.0`.

### Limitaciones conocidas

- Resolver una derivación y vincular o desvincular sus tickets solo se hace desde el panel.
- Vincular y desvincular se ven en el historial del ticket en el panel, pero no en el hilo de Slack.
- Los avisos de SLA solo llegan a la campana del panel.
- Gmail sigue siendo el único proveedor de correo.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.2.0` (`sha256:3d05b7f145710c44214b6de50eb0110d481ec7879d0243146c4577990d35a8e7`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.2.0` (`sha256:499464d3f0892824e35dc7080d7db325b94ff9485300c2ce2fd8a34a1e69ca78`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.2.0` (`sha256:2d9165c43ff51af24e0e095279670ec19b506d9231e3c85764380b384e6c8db5`) |

## 0.1.0 — 2026-10-13

Primera versión instalable, pensada para el **piloto en instalación propia**: una organización, correo como primer
canal y el panel como espacio de trabajo completo.

### Qué trae

**Canal de correo (Gmail / Google Workspace)**

- Conexión de la casilla de soporte existente desde el panel (Organización › Casillas de correo), con el
  consentimiento OAuth de la propia casilla. Tasuke solo accede a esa casilla.
- Lectura cada 15 segundos, sin exponer nada a internet. Se ignoran el spam (según Gmail), los correos automáticos y
  los que envía la propia casilla. Un correo dirigido a dos casillas crea un solo ticket.
- Hilos por `Message-ID`, `In-Reply-To` y `References`; un remitente solo se suma a un ticket existente si está
  verificado (SPF o DKIM alineado) y ya participa. El asunto nunca se usa para unir correos.
- Modo **solo lectura** por casilla, para probar Tasuke junto a otro sistema de soporte sin enviar nada a los clientes.
- Los correos que no se pueden procesar se apartan con la etiqueta `Tasuke/Error`; una caída momentánea nunca manda
  correos a cuarentena.

**Respuestas al cliente**

- Respuesta con ventana para deshacer (configurable por producto), reintentos y reenvío si falla.
- Nombre del remitente configurable (agente + producto, o solo producto) y firma con campos del agente y del producto.
- Acuse de recibo configurable por producto (apagado por defecto) y aviso fijo para correos a tickets descartados como
  «no es soporte».

**Adjuntos**

- Entrada y salida de adjuntos en GridFS (instalación en un servidor) o S3 (con IRSA en EKS), con límites, validación
  del tipo por contenido y descarga solo con permisos.

**Triage**

- Bandeja de triage para todo agente con al menos un equipo: notas, descarte y asignación de producto.

**Instalación y operación**

- Imágenes de la API y del panel (amd64 y arm64), chart de Helm para Kubernetes y kit de Docker Compose con instalador
  interactivo.
- Una sola dirección pública (`PUBLIC_URL`), secretos generados automáticamente y primer administrador con un código de
  un solo uso que aparece en el log.
- Diagnóstico (`doctor`, también como `helm test`), página «Instalación» en el panel y guía «Primeros pasos».
- Migraciones de datos al arrancar o como paso aparte (`migrate`), y backups verificables con manifiesto.
- Módulos de Terraform opcionales: bucket de S3 con IRSA, DNS y certificado automáticos, y MongoDB Atlas.

### Cómo instalar

- Kubernetes (EKS): [Despliegue en Kubernetes](15-despliegue-en-kubernetes.md).
- Un servidor con Docker Compose: [Instalación](13-instalacion.md).

Las imágenes y el chart son **privados** mientras no se decida la licencia: descargarlos necesita acceso al repositorio
(ver [Versiones y publicación](16-versiones-y-publicacion.md)).

### Migraciones de datos

- `2026-10-11-001-directory-baseline` y `2026-10-11-002-organization-baseline`: marcan el esquema inicial; no cambian
  datos. A partir de esta versión, la API se niega a arrancar si encuentra migraciones de una versión más nueva.

### Cambios que rompen

Ninguno: es la primera versión.

### Limitaciones conocidas

- Gmail es el único proveedor de correo (IMAP/SMTP queda para más adelante); el manejo de rebotes no está.
- El widget todavía no muestra adjuntos.
- Hay comportamientos de Gmail real que se validan en el piloto: que conserve el `Message-ID` de las respuestas y el
  formato de `Authentication-Results`.
- Sin métricas todavía: la observación es por logs y por el diagnóstico.

### Artefactos

| Artefacto | Referencia |
|---|---|
| Imagen de la API | `ghcr.io/scabezas632/tasuke-api:0.1.0` (`sha256:6d8e065985105d712613be35593d8b4317fac2d46295b297320ca4e1a54e840c`) |
| Imagen del panel | `ghcr.io/scabezas632/tasuke-panel:0.1.0` (`sha256:37a8c5567605f5bb76b5907d509e2f5a8ed50987f4f740b7e37adcd8afc7db8b`) |
| Chart de Helm | `oci://ghcr.io/scabezas632/charts/tasuke-desk` versión `0.1.0` (`sha256:71b222b1365a2a25ed8cba3e11bb22436272c751098d847fddd096f82a3d0641`) |
