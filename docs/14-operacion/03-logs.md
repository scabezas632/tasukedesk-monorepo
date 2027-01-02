---
# Published on the documentation site by apps/site (Starlight).
title: "Logs"
description: "Leer los logs de la instalación, de las casillas de correo y de Slack."
slug: guias/operacion/logs
sidebar:
  order: 2.03
---

# Logs

Dónde están los logs y qué buscar en ellos. Forma parte de la guía de [operación de la instalación autohospedada](../14-operacion.md).

```bash
docker compose logs -f api               # seguir la API
docker compose logs --since 1h panel     # la última hora del panel
docker compose logs caddy mongo
```

- Cada contenedor guarda sus logs con el controlador `json-file` del Compose, rotados a 5 archivos de 10 MB.
- La API escribe una línea por evento con una clave constante (por ejemplo `bootstrap_admin_created`,
  `readiness_check_failed`, `oidc_sign_in_failed reason=…`), sin colores. Por diseño no registra correos, teléfonos,
  nombres de clientes, cuerpos de mensajes, tokens ni secretos (regla de oro 7, [07](../07-requisitos-no-funcionales.md));
  aun así son registros internos.
- Caddy no guarda registros de acceso por defecto. Si hacen falta, se activa la directiva `log` en el `Caddyfile`,
  teniendo en cuenta que registran direcciones IP y la dirección completa que se pidió, también la de una página pública con
  su código.
- Para enviar los logs a un sistema central, se cambia el controlador de logging del bloque `x-logging` del Compose
  (por ejemplo `journald` o `syslog`).

## Casillas de correo

- **Casilla desconectada:** el panel la muestra como «Desconectada» (con el aviso de que Google revocó el acceso) y el
  log tiene `mailbox_disconnected`. Se resuelve en el panel con **Reconectar**, iniciando sesión como la casilla.
  Mientras tanto las respuestas esperan en «Enviando» sin gastar intentos.
- **Resincronización:** `mailbox_resynchronized` (con `days: 7`) dice que Google ya no conservaba el historial y que se
  releyó solo la bandeja de entrada de los últimos 7 días sin la etiqueta `Tasuke/Procesado`. El correo anterior que
  nunca se procesó no se lee: una casilla desconectada por más de unos días debe revisarse a mano en Gmail.
- **Correo ignorado:** `email_ignored` con el motivo (`AUTO_SUBMITTED`, `PRECEDENCE_BULK`, `DELIVERY_STATUS`,
  `SPAM_VERDICT`, `OWN_MAILBOX`, `NO_SENDER`, `UNREADABLE`) y el id de Gmail; el mensaje sigue en Gmail con la etiqueta
  `Tasuke/Procesado`. Con las [métricas](04-salud-y-metricas.md#métricas) activas, `tasuke_email_ignored_messages_total` los cuenta por motivo.
- **Correo en cuarentena:** un correo que no se pudo convertir en ticket nunca bloquea la casilla. Si Tasuke lo rechaza
  (una dirección inválida, la nota de un agente que no ve el ticket o en un ticket cerrado) queda en Gmail con la
  etiqueta `Tasuke/Error` y el log `email_quarantined` (con el código). Una caída (la base o la red no responden, un
  tiempo agotado) o un conflicto solo posterga el sondeo (`email_intake_deferred`) y no cuenta para la cuarentena. Un
  correo que falla por sí mismo se reintenta en los sondeos siguientes (`email_intake_failed`, con el intento) y pasa a
  cuarentena tras 5 fallos que abarquen al menos 15 minutos. Revisar la etiqueta `Tasuke/Error` en Gmail: esos correos no están en Tasuke; la resincronización
  tampoco los vuelve a leer.
- **Casilla en solo lectura:** sus tickets no envían nada al cliente (piloto en paralelo, decisión del 2026-10-12). Una
  respuesta que esperaba al cambiar el modo queda «Fallida» con el motivo `MAILBOX_READ_ONLY` y no se envía al volver a
  Activa; el agente puede reenviarla a mano después.
- **Conexión fallida:** `mailbox_connection_failed` con el `reason` (`ADDRESS_MISMATCH`: se aceptó con otra cuenta;
  `MAILBOX_ACCESS_REFUSED`: Gmail rechazó el acceso recién dado, por la Gmail API sin habilitar o un alcance bloqueado;
  `SCOPE_MISSING`, `CODE_REJECTED`, `NO_REFRESH_TOKEN`). Todo acceso que Google dio en un intento fallido se revoca.
- **`mailbox_grant_not_revoked`:** al desconectar una casilla, Google no confirmó la revocación (o el token no se pudo
  abrir): la casilla queda desconectada en Tasuke, pero el acceso sigue en la cuenta de Google; retirarlo a mano en
  **Cuenta de Google › Seguridad › Apps de terceros** de la casilla.
- **`email_message_id_replaced`:** Gmail cambió el `Message-ID` de una respuesta enviada; el hilado sigue por la
  subdirección y por el id que Gmail informó (nota de implementación de ADR-0048).
- **`signature_detected`** ([ADR-0073](../adr/0073-firma-y-limpieza-del-correo-entrante.md) §5): un correo aceptado
  trae una firma del cliente marcada. Lleva solo `mailboxId`, `providerMessageId` y `source` (`html`, `delimiter` o
  `heuristic`: qué señal la encontró). Nunca el texto de la firma, una URL ni un teléfono. Con las
  [métricas](04-salud-y-metricas.md#métricas) activas, `tasuke_email_signatures_detected_total` las cuenta por `source`.

## Plazos de los datos

La tarea diaria `privacy.apply-retention` ([ADR-0191](../adr/0191-derechos-sobre-los-datos-personales.md) §6) existe desde que la
organización guarda sus [plazos](11-datos-personales.md#cuánto-se-guarda). Nunca escribe un nombre, una dirección ni un texto.

| Línea | Qué dice |
|---|---|
| `retention_applied` | Un lote borrado: `kind` (`TICKETS`, `CONTACTS`, `EVENTS` o `AUDIT`) y `deleted`, cuántos |
| `retention_ticket_failed` | Un ticket que no se pudo terminar (`ticketId`, `reason`). Se intenta otra vez en el lote siguiente. Con `SOMETHING_LEFT` nada falló, pero quedó algo suyo sin borrar |
| `retention_contact_failed` | Lo mismo para un contacto (`contactId`, `reason`), que espera al día siguiente |
| `retention_step_failed` | Un tipo de dato completo falló (`kind`). Los demás siguen, y ese vuelve al día siguiente |
| `retention_run_failed` | No se pudo ni empezar. Vuelve al día siguiente |

Las de error llevan `reason`, el nombre del error. **Una que se repite varios días** quiere decir que hay datos que ya no deberían
estar.

## Copias fuera de Tasuke Desk

La tarea `privacy.remove-external-copy` elimina [una copia en Slack, Linear o Gmail](11-datos-personales.md#copias-fuera-de-tasuke-desk).

| Línea | Qué dice |
|---|---|
| `slack_direct_message_not_recorded` | Un mensaje directo de Slack salió, pero no se pudo anotar: si su ticket se borra, nadie lo va a encontrar. Se elimina a mano con el `channelId` y el `ts` de este registro |
| `external_copy_not_removed` | Un intento que falló: `destination`, `removalId` y `reason`, el nombre del error. Se intenta otra vez durante un día y después queda para una persona |

Nunca lleva lo que respondió el servicio, porque podría nombrar a alguien.

## Adjuntos

- **Retención** ([ADR-0072](../adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md)): la tarea diaria
  `ticketing.expire-attachments` de cada organización escribe `attachments_expiry_previewed` con `count` y `bytes`
  mientras la organización no guardó su retención (solo cuenta lo que vencería y no borra nada), y
  `attachments_expired` con `count` y `bytes` cuando ya la guardó. Nunca nombres de archivo ni contenido. Con las
  [métricas](04-salud-y-metricas.md#métricas) activas, `tasuke_attachments_expired_total` los suma. Si justo antes de
  borrar un adjunto ya no vence con la retención guardada (se alargó el plazo, cambió el modo o se reabrió el ticket),
  la tarea lo devuelve sin borrarlo y escribe `attachment_expiry_released` con los ids de la organización y del adjunto.
- **Retención de las imágenes de la firma** ([ADR-0087](../adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md)
  §5): la tarea diaria `products.expire-signature-attachments` de cada organización borra las imágenes que se quitaron
  de la firma de un producto hace más que el plazo de retención. Escribe `signature_attachments_expiry_previewed` con
  `count` y `bytes` mientras la organización no guardó su retención (no borra nada), y `signature_attachments_expired`
  con `count` y `bytes` cuando ya la guardó. Nunca nombres de archivo ni contenido. Con las
  [métricas](04-salud-y-metricas.md#métricas) activas, `tasuke_signature_attachments_expired_total` los suma. Si justo
  antes de borrar una imagen ya no vence con la retención guardada (se alargó el plazo), la tarea la devuelve sin
  borrarla y escribe `signature_attachment_expiry_released` con los ids de la organización y del archivo.
- **Respuesta con un adjunto expirado:** `reply_delivery_attachment_expired` (con el id del mensaje) dice que un adjunto
  de una respuesta programada expiró antes de salir; la respuesta queda «Fallida» con `ATTACHMENTS_EXPIRED`.
- **Almacén:** `attachment_store_probe_failed` nombra el permiso que falta en la prueba del almacén. Los logs del
  comando `attachments copy-store` (`attachments_copy_organization`, `attachments_copy_finished`,
  `attachments_copy_failed`, `attachment_copy_missing`, `attachment_copy_mismatch`, `attachment_verify_mismatch`) se
  explican en [Cambiar el almacén de adjuntos](06-cambiar-el-almacen-de-adjuntos.md). Las imágenes de los artículos
  escriben `unused_article_images_swept` (con `checked` y `deleted`) cuando se borran las que ningún artículo usa,
  `article_image_content_missing` (con el id) si una fila no tiene contenido en el almacén, `article_image_read_forbidden`
  si S3 niega la lectura y `article_image_delete_failed` (con los ids del producto y de la imagen) si no se pudo borrar una.
  La limpieza lo intenta de nuevo al día siguiente; la imagen de un producto eliminado hay que borrarla a mano. Los videos
  de los artículos escriben lo mismo con sus nombres (`unused_article_videos_swept`, `article_video_read_forbidden` y
  `article_video_delete_failed`), y nunca una dirección temporal. Los subtítulos escriben
  `unused_article_captions_swept` y `article_captions_delete_failed`, y nunca lo que dicen.

## Antivirus

Con [ClamAV encendido](../13-instalacion/03-configuracion.md#antivirus) ([ADR-0193](../adr/0193-antivirus-para-los-adjuntos.md)). Las
líneas llevan el id del adjunto y el nombre de la firma, nunca el nombre del archivo ni su contenido.

| Línea | Qué dice |
|---|---|
| `attachment_infected` | Encontró `signature` en el archivo `attachmentId`. Si lo subía un cliente y se analizó en el momento, el archivo no se guardó y ese id no existe en la base |
| `attachment_not_looked_into` | No pudo analizar el archivo: tiene contraseña (`Heuristics.Encrypted.*`) o supera un límite de ClamAV (`Heuristics.Limits.Exceeded.*`, `StreamMaxLength`) |
| `attachment_scan_unanswered` | No hubo respuesta sobre el archivo `attachmentId`. `reason` dice por qué: `TIMEOUT` (tardó más que `CLAMAV_TIMEOUT_MS`), `ERROR_REPLY` (ClamAV respondió con un error; el detalle está en sus propios registros), `NO_REPLY` (cortó la conexión), o el código de red, como `ECONNREFUSED` (nadie escucha ahí) o `ENOTFOUND` (`CLAMAV_HOST` mal escrito) |
| `malware_scanner_unavailable` | El antivirus no responde, o responde con un error a cualquier archivo (por ejemplo, con el disco lleno). Hay `held` archivos esperando y ninguno gasta un intento |
| `held_attachments_scanned` | Cuántos archivos retenidos resolvió (`settled`) y cuántos siguen esperando (`left`) |
| `held_attachment_given_up` | Cinco intentos sin terminar de analizar el mismo archivo: pasa como «No se pudo analizar» |
| `held_attachment_scan_failed`, `held_attachment_without_bytes` | Un archivo retenido que no se pudo leer o que no está en el almacén. Se intenta de nuevo |

**Un falso positivo.** El archivo queda bloqueado y no hay un botón para liberarlo. Si se confirma que es inofensivo:

1. Buscar la firma en su línea `attachment_infected`, por ejemplo `Win.Test.Ejemplo-1`.
2. Agregarla a las excepciones de ClamAV y volver a cargarlas:

   ```bash
   # Compose, en la carpeta del kit
   echo 'Win.Test.Ejemplo-1' | docker compose exec -T clamav tee -a /var/lib/clamav/excepciones.ign2
   docker compose exec clamav clamdscan --reload
   # Kubernetes
   echo 'Win.Test.Ejemplo-1' | kubectl exec -i -n tasuke deploy/tasuke-desk-clamav -- tee -a /var/lib/clamav/excepciones.ign2
   kubectl exec -n tasuke deploy/tasuke-desk-clamav -- clamdscan --reload
   ```

3. Pedir que envíen el archivo otra vez: el que ya está bloqueado no se vuelve a analizar. Si llegó por correo, el original sigue
   en la casilla.

La excepción vale para todos los archivos con esa firma, así que conviene quitarla cuando ClamAV la corrija. En Kubernetes se pierde
con cada pod nuevo, salvo que las firmas estén en un volumen propio (`clamav.signaturesClaim`).

## Respuesta común

Las líneas de la respuesta común ([ADR-0076](../adr/0076-respuesta-comun-a-tickets-relacionados.md)) llevan solo ids,
conteos y códigos; nunca el texto, nombres de archivo ni direcciones.

- `common_reply_released` (`commonReplyId`, `replies`): la preparación terminó y las respuestas salen juntas.
- `common_reply_ticket_skipped` (`commonReplyId`, `ticketId`, `code`): un ticket quedó fuera con el código del rechazo,
  por ejemplo `TICKET_NOT_MODIFIABLE` o `NOT_PROCESSED` (la tarea falló tres veces antes de llegar a él).
- `common_reply_cancelled` (`commonReplyId`, `prepared`): el autor deshizo el envío.
- `common_reply_settled` (`commonReplyId` y cuántas respuestas quedaron `cancelled`, `sent`, `failed`, `missing` y
  `unsettled`): la tarea `ticketing.settle-common-reply` registró el resultado. `unsettled` cuenta las que seguían
  enviándose; su entrega vuelve a programar la tarea al terminar.
- `common_reply_failed` (`commonReplyId`, `messageId`, aviso): la preparación no terminó dentro de la hora de retención;
  las respuestas se cancelan y el agente puede enviarla de nuevo.
- `common_reply_settle_stopped` (`commonReplyId`, `unsettled`, aviso): la tarea dejó de esperar a respuestas que siguen
  enviándose (pasados unos 86 minutos, normalmente porque la casilla está desconectada). El fin de su entrega igual
  registra el resultado.
- `common_reply_missing` (`commonReplyId`, aviso): una tarea no encontró la respuesta común.

## Comunicados

- `ticket_bulletin_reading_failed` (`bulletinId` y `errorName`, la clase del error; aviso): un cliente abrió una consulta
  desde un comunicado y no se pudo leer cuáles le muestra su widget
  ([ADR-0173](../adr/0173-comunicados-y-estado-del-servicio.md) §4). El ticket se abrió igual, sin vínculo, y la mesa de
  ayuda puede vincularlo a mano. La línea no dice quién escribió ni repite el mensaje del error.
- `monitoring_key_auth_failed reason=…` (aviso): una herramienta de monitoreo envió una señal con una clave que no sirve y
  recibió 401 (§6 del mismo ADR). `reason` es `MISSING_CREDENTIALS`, `MALFORMED_TOKEN`, `UNKNOWN_KEY` (no existe, o su
  organización está suspendida), `KEY_REVOKED` (la conexión se revocó o esa clave ya venció), `BAD_SIGNATURE` o
  `BROWSER_ORIGIN` (llegó con `Origin`). La línea no dice qué clave ni de qué conexión.
- `status_page_rate_limited scope=address` (aviso): una dirección pasó de 300 páginas de estado por minuto y recibió 429 (§8). La
  línea no dice cuál. Si se repite, puede que el proxy de adelante no esté en `TRUSTED_PROXIES` y todos cuenten como uno
  ([07](../07-requisitos-no-funcionales.md)).
- `status_page_appearance_unavailable` (`code`, la clase del error; aviso): no se pudo leer la marca de la organización, y la
  página de estado se mostró con la apariencia de Tasuke Desk.

## Búsqueda de texto

Las líneas de la búsqueda de texto de la bandeja ([ADR-0082](../adr/0082-busqueda-de-texto-en-tickets.md)) llevan el
motor, el motivo, conteos, la duración y la clase de un error; **nunca el texto buscado** (tampoco su hash), el agente ni
el mensaje de un error, que podría repetir la consulta. Buscar no se audita. La redacción de los logs cubre además las
claves `q` y `text` como respaldo.

- `ticket_searched` (`engine`, `degraded`, `fallback`, `count`, `truncated`, `durationMs`): una búsqueda respondió.
  `engine` es el motor que respondió (`text` o `atlas`) y `fallback`, por qué respondieron los índices de texto aunque
  la organización eligió Atlas Search (`none` si no fue así).
- `ticket_search_fell_back` (`reason` y, si hubo un error, `errorName`; aviso): Atlas Search no respondió y la búsqueda
  siguió con los índices de texto. `reason` es `catalog_failed` o `catalog_timeout` (no se pudo saber si el índice está
  listo; durante 10 segundos no se vuelve a preguntar), `unavailable` (el servidor no tiene Atlas Search), `timeout`
  (Atlas no respondió en 3 segundos), `failed` o `candidate_cap` (Atlas llegó a su tope de 1.000 candidatos, de tickets o de mensajes, y, después
  de los filtros, no alcanzaron). Un índice que todavía se prepara no escribe esta línea: aparece como
  `fallback: not_ready` en `ticket_searched`; uno con una definición anterior a la declarada, como `fallback: outdated`
  (se arregla con **Reintentar** en el panel).
- `ticket_search_failed` (`engine`, `fallback`, `errorName`, `durationMs`; error): fallaron los índices de texto, que no
  tienen respaldo; la petición responde 500.
- `ticket_search_engine_view_failed` (`engine`, `errorName`; aviso): un cambio de motor se guardó, pero el estado del
  índice de Atlas Search no se pudo leer justo después; el panel lo muestra como «no se sabe» y basta con volver a
  abrir la página.

Con las [métricas](04-salud-y-metricas.md#métricas) activas, `tasuke_ticket_searches_total`,
`tasuke_ticket_search_duration_seconds` y `tasuke_ticket_search_engine_view_failures_total` cuentan lo mismo.

## Slack

- **Conexión:** `slack_socket_connected` y `slack_socket_closed` los escribe la réplica que tiene el lease de Socket
  Mode ([ADR-0054](../adr/0054-modelo-de-instalacion-de-slack-autohospedado.md) §4). `slack_socket_connect_failed` (con
  la clase del error) dice que Slack no aceptó la conexión: se reintenta cada 20 s; si sigue, revisar en
  **Instalación › Slack** que los tokens sigan vigentes y que la app tenga Socket Mode.
- **Publicaciones:** cada cambio de un ticket es una tarea `slack.post-thread-update` del scheduler. Un `429` de Slack
  la pausa hasta su `Retry-After` sin gastar intentos; Slack sin responder se reintenta 6 veces. `slack_post_refused`
  (con el canal y el código, por ejemplo `not_in_channel`) dice que el bot ya no está en el canal: invitarlo otra vez.
- Los logs de Slack llevan ids (ticket, canal) y códigos; nunca tokens, nombres ni textos.
