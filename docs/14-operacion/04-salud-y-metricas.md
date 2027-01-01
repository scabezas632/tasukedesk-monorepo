---
# Published on the documentation site by apps/site (Starlight).
title: "Salud y métricas"
description: "Las comprobaciones de salud, el catálogo de métricas y las alertas sugeridas."
slug: guias/operacion/salud-y-metricas
sidebar:
  order: 2.04
---

# Salud y métricas

Cómo vigilar la instalación: comprobaciones de salud, métricas y alertas. Forma parte de la guía de [operación de la instalación autohospedada](../14-operacion.md).

## Salud y monitoreo

Todas en la única dirección pública (`PUBLIC_URL`, aquí `https://desk.tuempresa.com`): `/v1` va a la API y el resto al
panel.

| Comprobación | Cómo |
|---|---|
| La API vive | `GET https://desk.tuempresa.com/v1/health` → 200 `{"status":"ok"}` (no depende de MongoDB) |
| La API puede atender | `GET https://desk.tuempresa.com/v1/health/ready` → 200 `{"status":"ready"}`; 503 si MongoDB no responde (el motivo, en el log: `readiness_check_failed`) |
| El panel responde | `GET https://desk.tuempresa.com/login` → 200 |
| Estado de los contenedores | `docker compose ps` (columna de estado: `healthy`, `unhealthy`, `starting`) |
| Espacio en disco | `docker system df -v` (volumen `mongo-data`) y `df -h` |
| Certificados | Caddy los renueva solo antes de que venzan; los errores aparecen en `docker compose logs caddy` |

Un monitor externo de disponibilidad debería consultar `/v1/health/ready` y `/login` por sus nombres públicos: así
también prueba DNS, TLS y Caddy. Docker reinicia un contenedor que termina (`restart: unless-stopped`), pero **no**
uno que solo queda `unhealthy`: eso lo detecta el monitor.

## Métricas

La API puede exponer métricas operativas en el formato de texto de Prometheus, en un puerto propio del contenedor que
Caddy, el Ingress y el ALB nunca publican. Vienen **apagadas**: una instalación sin nadie que las recolecte no gana nada
y abriría un puerto más y consultas a la base en cada lectura. Se encienden en `api.env` (Kubernetes:
`api.metrics.enabled`, [15](../15-despliegue-en-kubernetes/07-operacion.md#métricas)):

```bash
METRICS_ENABLED=true
METRICS_PORT=9464          # opcional; nunca el PORT de la API
```

`GET http://<api>:9464/metrics` responde con todas las series; cualquier otra ruta, 404. En Compose, un Prometheus (o
Grafana Alloy) en la red `edge` lee `http://api:9464/metrics`; para leerlas desde el propio servidor, se publica el
puerto solo en la interfaz local (`"127.0.0.1:9464:9464"`, el ejemplo comentado de `compose.yaml`), nunca en todas.

Ninguna etiqueta lleva un id, una dirección de correo, un número de ticket ni texto de un mensaje (regla de oro 7): solo
conjuntos cerrados (resultado, motivo, estado, canal), el tipo de tarea programada y la plantilla de la ruta HTTP
(`/v1/tickets/:id`, nunca la ruta pedida; una ruta que ninguna plantilla reconoce es `unmatched`). Un valor fuera de su
conjunto aparece como `other`. Los ids siguen en los logs.

### Catálogo

| Métrica | Tipo | Etiquetas | Qué mide |
|---|---|---|---|
| `tasuke_http_server_request_duration_seconds` | histograma | `method`, `route`, `status_class` | Tiempo de respuesta de la API; su `_count` es la cantidad de pedidos |
| `tasuke_scheduler_task_runs_total` | contador | `type`, `outcome` | Ejecuciones de tareas programadas por resultado: `COMPLETED`, `RESCHEDULED`, `DEFERRED` (pausa sin gastar intento), `RETRY`, `FAILED` |
| `tasuke_scheduler_task_run_duration_seconds` | histograma | `type` | Duración de cada ejecución |
| `tasuke_scheduler_lease_lost_total` | contador | `type` | Ejecuciones cuyo resultado no se guardó porque otro proceso ya había tomado la tarea (el plazo venció a mitad de camino) |
| `tasuke_scheduler_due_tasks` | gauge | `type` | Tareas vencidas que esperan quién las ejecute |
| `tasuke_scheduler_oldest_due_task_age_seconds` | gauge | `type` | Cuánto lleva esperando la más vieja de ellas |
| `tasuke_scheduler_failed_tasks` | gauge | `type` | Tareas abandonadas (`FAILED`), guardadas hasta que alguien decida |
| `tasuke_outbox_pending_events` | gauge | — | Eventos de dominio aún no entregados a sus manejadores |
| `tasuke_outbox_oldest_due_event_age_seconds` | gauge | — | Cuánto lleva esperando el evento vencido más viejo (0 si no hay) |
| `tasuke_outbox_failed_events` | gauge | — | Eventos que el despachador abandonó |
| `tasuke_email_inbound_messages_total` | contador | `outcome` | Correos leídos de las casillas: `ACCEPTED` (es ticket o mensaje), `IGNORED`, `QUARANTINED` (`Tasuke/Error`), `DEFERRED` (caída o conflicto: el sondeo espera), `FAILED` (se reintenta hasta la cuarentena). Los tres primeros se cuentan cuando la etiqueta de Gmail se pudo poner: un correo que se relee porque falló la etiqueta se cuenta una sola vez |
| `tasuke_email_ignored_messages_total` | contador | `reason` | Correos ignorados por motivo (los de `email_ignored`, ADR-0024) |
| `tasuke_email_mailbox_poll_duration_seconds` | histograma | `result` | Duración de cada sondeo de una casilla: `NEXT`, `PAUSED` (sin conectar o Gmail no disponible), `STOPPED` |
| `tasuke_email_mailboxes` | gauge | `status` | Casillas por estado: `NOT_CONNECTED`, `CONNECTED`, `DISCONNECTED` (Google revocó el acceso); siempre las tres |
| `tasuke_email_signatures_detected_total` | contador | `source` | Firmas del cliente marcadas en correos aceptados ([ADR-0073](../adr/0073-firma-y-limpieza-del-correo-entrante.md)), por la señal que las encontró: `html`, `delimiter`, `heuristic` (las de `signature_detected`) |
| `tasuke_email_body_cleaned_total` | contador | `kind` | Lo que la limpieza quitó del cuerpo de los correos aceptados (ADR-0073): `link` (enlace repetido), `phone` (teléfono repetido), `image` (marca `[image: …]` de una imagen remota en la firma). Solo cantidades, nunca el texto, la URL ni el teléfono |
| `tasuke_replies_sent_total` | contador | `channel` | Respuestas entregadas: `EMAIL`, o `IN_APP` (widget y API: el cliente la lee donde escribió) |
| `tasuke_reply_delivery_delay_seconds` | histograma | `channel` | Desde que la respuesta venció (terminó la ventana para deshacer) hasta que salió |
| `tasuke_replies_failed_total` | contador | `reason` | Respuestas que quedaron «Fallida»: `RECIPIENT_REJECTED`, `MESSAGE_REJECTED`, `RETRIES_EXHAUSTED`, `ATTACHMENTS_NOT_CLEARED`, `ATTACHMENTS_EXPIRED` (un adjunto expiró antes de salir), `MAILBOX_READ_ONLY`, `DATA_FROZEN` (los datos del cliente se congelaron mientras esperaba) |
| `tasuke_reply_transient_failures_total` | contador | — | Intentos que el canal falló por ahora (se reintentan) |
| `tasuke_reply_channel_waits_total` | contador | — | Entregas que encontraron el canal no disponible (sin casilla o desconectada) y esperaron sin gastar intento |
| `tasuke_system_notices_sent_total` | contador | `kind` | Avisos automáticos enviados (`ACKNOWLEDGEMENT`, `NOT_SUPPORT`, `ESCALATION_NOTICE`) |
| `tasuke_system_notices_skipped_total` | contador | `kind`, `reason` | Avisos que no salieron por regla; `RATE_LIMITED` es el límite por dirección. Del aviso de derivación: `TICKET_RESOLVED` (el ticket ya estaba resuelto o cerrado), `WINDOW_CLOSED` (las derivaciones de la ventana se cerraron antes, o otra ventana la reemplazó) y `NOTIFIED_RECENTLY` (ya hubo un aviso de derivación en las últimas 24 horas, o uno de otra ventana pudo salir sin respuesta). Del aviso que pide los campos que faltan (ADR-0145): `NO_MISSING_FIELDS` (ya no falta ninguno) y `ALREADY_REQUESTED` (ya se pidieron en ese ticket); si lleva el enlace, también `LINK_UNAVAILABLE` (la instalación no tiene clave de sellado para armarlo) |
| `tasuke_system_notices_failed_total` | contador | `kind`, `reason` | Avisos abandonados |
| `tasuke_attachment_store_up` | gauge | — | Resultado de la última prueba del almacén de adjuntos (1 pasó, 0 falló); la corren las comprobaciones de disponibilidad |
| `tasuke_attachment_scans_total` | contador | `result` (`CLEAN`, `INFECTED`, `UNSCANNABLE`, `PENDING`, `UNAVAILABLE`) | Análisis del [antivirus](03-logs.md#antivirus), por resultado; `UNAVAILABLE`: no respondió. Un archivo retenido cuenta una vez por intento. Sin antivirus no hay serie |
| `tasuke_attachment_scan_duration_seconds` | histograma | `result` | Cuánto tardó el antivirus con cada archivo |
| `tasuke_attachments_held` | gauge | — | Archivos de mensajes que esperan al antivirus: nadie puede descargarlos todavía |
| `tasuke_attachments_expired_total` | contador | — | Adjuntos cuya retención venció y cuyo contenido y nombre se borraron ([ADR-0072](../adr/0072-almacenamiento-s3-y-retencion-de-adjuntos.md)); sin etiquetas. Cada corrida deja además `attachments_expired` (o, mientras la organización no guardó su retención, `attachments_expiry_previewed`) en el log, con `count` y `bytes` ([Logs](03-logs.md#adjuntos)) |
| `tasuke_signature_attachments_expired_total` | contador | — | Imágenes quitadas de la firma de un producto cuya retención venció y cuyo contenido y nombre se borraron ([ADR-0087](../adr/0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) §5); sin etiquetas. Cada corrida deja además `signature_attachments_expired` (o, mientras la organización no guardó su retención, `signature_attachments_expiry_previewed`) en el log, con `count` y `bytes` ([Logs](03-logs.md#adjuntos)) |
| `tasuke_ticket_searches_total` | contador | `engine`, `fallback`, `outcome` | Búsquedas de texto de la bandeja ([ADR-0082](../adr/0082-busqueda-de-texto-en-tickets.md)) por el motor que respondió o falló (`text`, `atlas`), por qué cayeron a los índices de texto aunque la organización eligió Atlas Search (`none` si no cayeron; `not_ready`, `outdated`, `catalog_failed`, `catalog_timeout`, `unavailable`, `timeout`, `failed`, `candidate_cap`) y el resultado (`ok`, o `failed` cuando fallaron también los índices de texto). Nunca el texto buscado, el agente ni la organización |
| `tasuke_ticket_search_duration_seconds` | histograma | `engine`, `outcome` | Duración de cada búsqueda de texto, con la lectura de las filas |
| `tasuke_ticket_search_engine_view_failures_total` | contador | `engine` | Cambios de motor guardados cuyo índice de Atlas Search no se pudo consultar justo después (el panel lo muestra como «no se sabe»), por el motor elegido |
| `tasuke_migrations_pending` | gauge | — | Migraciones de datos de esta versión sin aplicar, contadas al arrancar el proceso |

Los gauges que consultan la base (scheduler, outbox, casillas) se calculan al leer `/metrics`, con conteos sobre índices
y un límite de 2 segundos por consulta, y se guardan 15 segundos: lecturas más seguidas no vuelven a consultar. Ese
límite lo aplican la base (`maxTimeMS`) y también el propio cliente (`timeoutMS` del driver): una conexión medio abierta
(el otro extremo desapareció sin cerrarla, o un firewall descarta los paquetes) no responde nunca, y sin el límite del
cliente esa consulta no terminaría y su ubicación quedaría fuera de todas las lecturas siguientes. Al vencer, el driver
cierra esa conexión y la próxima lectura abre otra. Cada
ubicación de datos se lee por separado y tiene 3 segundos: una base que falla o no responde queda fuera de esa lectura
(`metrics_gauge_location_failed` en el log, con el gauge y la clase del error) y el gauge informa lo de las demás. Si
ninguna responde, o la lectura entera pasa de 5 segundos (`metrics_gauge_failed`), ese gauge falta en esa lectura de
`/metrics` y la siguiente vuelve a consultar: una base colgada nunca deja colgado `/metrics`. El conteo de migraciones
pendientes del arranque tiene el mismo límite de 5 segundos: si no termina, el arranque sigue y el gauge queda sin
valor (`migrations_pending_count_failed`). Abarcan
todas las organizaciones de la instalación, por eso con varias réplicas cada una informa el mismo valor (usar `max`);
los contadores e histogramas son de cada proceso (usar `sum(rate(...))`). Un contador vuelve a cero al reiniciar el
proceso, como en todo Prometheus.

### Alertas sugeridas

| Alerta | Expresión (PromQL) | Qué hacer |
|---|---|---|
| Scheduler atrasado | `max(tasuke_scheduler_oldest_due_task_age_seconds) > 300` durante 10 min | Ver si algún proceso corre el scheduler (`SCHEDULER_ENABLED`) y su log (`scheduler_tick_failed`) |
| Tareas abandonadas | `max(tasuke_scheduler_failed_tasks) > 0` | Buscar `scheduled_task_failed` en el log por tipo |
| Outbox atrasado | `max(tasuke_outbox_oldest_due_event_age_seconds) > 300` o `max(tasuke_outbox_failed_events) > 0` | Log `outbox_event_failed` / `outbox_dispatch_tick_failed` |
| Correo en cuarentena | `sum(increase(tasuke_email_inbound_messages_total{outcome="QUARANTINED"}[1h])) > 0` | Revisar la etiqueta `Tasuke/Error` en Gmail ([casillas](03-logs.md#casillas-de-correo)) |
| Casilla desconectada | `max(tasuke_email_mailboxes{status="DISCONNECTED"}) > 0` durante 5 min | **Reconectar** en el panel |
| Respuestas fallidas | `sum(increase(tasuke_replies_failed_total[15m])) > 0` | El panel ofrece reenviarlas; el motivo está en la etiqueta `reason` |
| Respuestas que esperan | `sum(increase(tasuke_reply_channel_waits_total[30m])) > 0` | Casilla sin conectar o desconectada |
| Adjuntos | `min(tasuke_attachment_store_up) == 0` | El log `attachment_store_probe_failed` nombra el permiso que falta |
| Antivirus caído | `max(tasuke_attachments_held) > 0` durante 30 min, o `sum(increase(tasuke_attachment_scans_total{result="UNAVAILABLE"}[15m])) > 0` durante 15 min | `doctor` dice por qué no responde. Los tickets entran igual y lo retenido se analiza solo cuando vuelve |
| Archivo infectado | `sum(increase(tasuke_attachment_scans_total{result="INFECTED"}[1h])) > 0` | La línea `attachment_infected` del log nombra la firma ([Antivirus](03-logs.md#antivirus)) |
| Búsqueda en modo reducido | `sum by (fallback) (increase(tasuke_ticket_searches_total{fallback!~"none\|not_ready"}[30m])) > 0` | Buscar `ticket_search_fell_back` en el log ([Búsqueda de texto](03-logs.md#búsqueda-de-texto)); `not_ready` es normal mientras Atlas prepara el índice; `outdated` no se arregla solo: el administrador pulsa **Reintentar** en el panel |
| Búsquedas fallidas | `sum(increase(tasuke_ticket_searches_total{outcome="failed"}[15m])) > 0` | Buscar `ticket_search_failed` en el log: fallaron los índices de texto, que no tienen respaldo |
| Errores del servidor | `sum(rate(tasuke_http_server_request_duration_seconds_count{status_class="5xx"}[5m])) > 0.1` | Buscar `request_failed` en el log |
| Migraciones pendientes | `max(tasuke_migrations_pending) > 0` durante 30 min | Correr `migrate` ([Actualizar](01-actualizar.md)) |
| Disponibilidad | `up == 0` para el trabajo que lee la API, junto al monitor externo de `/v1/health/ready` | Ver [Salud y monitoreo](#salud-y-monitoreo) |
