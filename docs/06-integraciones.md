# 06 — Integraciones

Principio: las integraciones son adaptadores. Solo traducen hacia casos de uso con un
actor identificado, y desde eventos de dominio hacia el exterior. Nunca contienen
reglas de negocio.

## Slack (integración opcional de los agentes)

Slack es un adaptador opcional: el panel es el espacio de trabajo completo y ningún caso de uso exige Slack
([ADR-0037](adr/0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md)). Cuando está activo, rige lo siguiente
([ADR-0005](adr/0005-slack-interfaz-principal.md)).

- **Un hilo por ticket** en el canal del producto; **un hilo por derivación** en el canal
  del equipo destino. Las actualizaciones de la derivación también se reflejan en el hilo
  del ticket.
- **Lo escrito en el hilo es interno por defecto.** Responder al cliente requiere una
  acción explícita: botón "Responder al cliente" (modal con respuesta rápida, cambio de
  estado opcional y previsualización) o el shortcut "Enviar al cliente" sobre un mensaje.
- Envío diferido con **Deshacer** y **Enviar ahora** (ver [05 Flujos](05-flujos.md)).
- Acciones: tomar, cambiar estado/prioridad, derivar, redirigir, devolver, solicitar
  información, cerrar.
- **App Home**: bandeja personal (mis tickets, pendientes de comunicar, SLA en riesgo).
- Recordatorios por mensaje directo.
- **Fase 2, triage:** los tickets de triage se anuncian en un canal de triage configurable
  (ajuste de plataforma). Al clasificarse, rigen las reglas de notificación del producto y el
  hilo se mueve o enlaza al canal del producto (ADR-0018).
- **Sin datos de contacto del cliente** (correo, teléfono) en mensajes de Slack: se
  muestra nombre, empresa y enlace al panel.
- Canales marcados `external` (Slack Connect) nunca reciben contenido interno.
- Si un especialista intenta responder al cliente, recibe un mensaje efímero indicando
  que debe dejar una nota para la mesa de ayuda.
- Técnico: ack en menos de 3 s y proceso asíncrono; conversión de mrkdwn a HTML;
  descarga de adjuntos con el token del bot; rate limit (~1 msg/s por canal) mediante
  cola con reintentos; verificación de firma.
- Las ediciones o borrados en Slack después del envío no modifican lo enviado.

## Correo

- Una casilla por producto (el destinatario determina el producto).
- Un correo a una dirección que no corresponde a ningún producto, o dirigido a varias casillas
  de producto a la vez (ambiguo), crea un ticket en triage (`PENDING_TRIAGE`, número `TRI-`).
  El adaptador evalúa todos los destinatarios del mensaje, no cada casilla por separado
  (ADR-0018).
- El número del ticket va en el asunto de las respuestas (ej. `[IBU-1042]`).
- Hilado por `Message-ID` / `In-Reply-To` / `References`.
- `Reply-To` asociado al ticket, nunca la casilla personal de un agente.
- Correo de un remitente interno que no es de la mesa de ayuda dentro de un hilo de
  cliente → se guarda como nota interna y no se reenvía.
- Idempotencia por `Message-ID`.
- **Filtro previo (ADR-0024):** se ignoran, sin almacenar, los mensajes con `Auto-Submitted` distinto
  de `no` (RFC 3834), `Precedence: bulk|list|junk`, rebotes (`multipart/report` con
  `report-type=delivery-status`) y los marcados como spam por el proveedor, tanto para tickets
  nuevos como para respuestas a un hilo existente. Se registra un log sin datos personales y una
  métrica por motivo.

## Linear

- Una derivación puede crear un issue vinculado; el estado se sincroniza solo para la
  derivación.
- Comentarios de Linear → notas internas de la derivación. No existe camino hacia el
  cliente.
- El issue lleva resumen y enlace, sin datos personales. Webhooks firmados.

## Widget y SDK

- Widget en Web Components (Lit), embebible en cualquier producto con `product-key`.
- El host entrega un JWT del usuario firmado por su producto (ADR-0023) para resolver el contacto.
- El SDK en TypeScript es la única forma en que los clientes (incluido el panel) hablan
  con la API. Modos: `bearer` (panel vía BFF, widget, fronts) y `apiKey` (solo servidores).
- Autenticación de cada actor: ver [09 Autenticación](09-autenticacion.md).

## API externa

Para que otros sistemas internos creen tickets. Autenticación por API key asociada a un
producto; idempotencia mediante `externalId`.

Las respuestas de error (4xx y 5xx) son `application/problem+json` (RFC 9457) con `type`,
`title`, `status`, `detail`, `instance`, el código estable `code` y `traceId`; los fallos de
validación incluyen `errors` con `pointer` y `detail` por campo. Los servicios en otros
lenguajes deben decidir a partir de `status` y `code`, no del texto de `title` o `detail`
(ver ADR-0014).

## RabbitMQ

Relay del outbox, correos, notificaciones a Slack y sincronización con Linear. Quorum
queues, publisher confirms, DLQ por consumidor, consumidores idempotentes. No se usa
para retrasos (ver ADR-0006).
