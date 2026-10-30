# ADR-0033: Creación de tickets desde Slack con `/tasuke`

- Estado: Propuesta
- Implementación: Pendiente (propuesta sin aceptar; no existe el comando `/tasuke` ni el shortcut o la reacción, y el
  manifiesto de Slack excluye `commands`)
- Relacionada con: [01 Visión y alcance](../01-vision-y-alcance.md) y [03 Modelo de dominio](../03-modelo-de-dominio.md) (revierte la decisión de que Slack no es una fuente de ingreso); [ADR-0005](0005-slack-interfaz-principal.md) (Slack como adaptador de entrada); [ADR-0032](0032-contactos-resolucion-y-administracion.md) (resolución de contactos)
- Fecha: 2026-10-04

## Contexto
La documentación vigente decide que Slack no es una fuente de ingreso: los tickets entran por
widget, correo y API, y Slack solo recibe el hilo de cada ticket y permite responder desde ahí
([01](../01-vision-y-alcance.md), requisito 2). El modelo lo refleja: `TicketSource` admite `WEB`,
`EMAIL` y `API` ([03](../03-modelo-de-dominio.md)). El comando `/ticket` tampoco figura en el
roadmap vigente ([08](../08-roadmap.md)).

Surge ahora la necesidad de crear tickets desde Slack. El análisis competitivo la respalda: el
emoji 🎫 de Halp es lo más querido de esa herramienta, y su pérdida en los mensajes directos fue
una de las quejas tras migrar a Jira Service Management ([10](../10-analisis-competitivo.md)).

Crear tickets desde Slack cambia una decisión vigente y toca reglas de oro: el adaptador solo
traduce a un caso de uso con un actor identificado y rechaza a los no mapeados (regla de oro 3),
y los mensajes de Slack no pueden llevar correo ni teléfono del cliente (regla de oro 7,
[ADR-0005](0005-slack-interfaz-principal.md)).

## Decisión propuesta
- El comando `/tasuke` (nombre de código del producto, no `/ticket`) abre un flujo de Slack que
  crea un ticket.
- Opcionalmente, un shortcut de mensaje y un emoji de reacción abren el mismo flujo.
- El adaptador de Slack no contiene reglas de negocio: traduce a `OpenTicket` con un actor
  identificado, `source` y `externalId`, y el caso de uso conserva la idempotencia por
  `{source, externalId}` ([05](../05-flujos.md)).

## Preguntas abiertas
1. **Quién puede usarlo:** solo agentes (mapeados por correo verificado, [09](../09-autenticacion.md))
   o cualquier persona del workspace de Slack. Lo segundo exige un tipo de actor o un mapeo que
   hoy no existe, porque los actores no mapeados se rechazan.
2. **En nombre de un cliente o ticket interno:** si el ticket tiene un cliente como solicitante o
   es interno sin cliente, y qué visibilidad (`PUBLIC` o `INTERNAL`) tiene el primer mensaje.
3. **Cómo se elige el producto:** mapeo de canal a producto, selector en el modal, o ambos. Y qué
   ocurre si no se puede resolver: widget y API sin producto se rechazan, y triage solo existe
   para el correo ([ADR-0018](0018-triage-y-numeracion.md)).
4. **Emoji y shortcut:** si también crean tickets, y si funcionan en mensajes directos.
5. **Contacto del solicitante:** cómo se resuelve el contacto cuando quien escribe en Slack es un
   usuario de Slack, sin mostrar correo ni teléfono del cliente en Slack (regla de oro 7), y cómo
   encaja con la cadena de resolución de [ADR-0032](0032-contactos-resolucion-y-administracion.md).
6. **`TicketSource.SLACK`:** si se agrega como valor nuevo del origen y qué `externalId` de Slack
   garantiza la idempotencia.

## Consecuencias
- Mientras esté en estado Propuesta no se implementa ni se modifica la documentación vigente.
- Si se acepta, cambian [01](../01-vision-y-alcance.md) (requisito 2 y la frase sobre Slack) y
  [03](../03-modelo-de-dominio.md) (`TicketSource` y glosario), la skill `integration-adapters` y,
  según la respuesta a la pregunta 6, la skill `tasuke-domain`; además se anota ADR-0005.
- Se agrega una vía de ingreso que debe tener su propio control de abuso y de idempotencia.

## Alternativas consideradas
- **Mantener la decisión vigente (Slack sin ingreso):** conserva el modelo y las skills como
  están; quien necesita un ticket usa el widget, el correo, la API o el panel.
- **Solo shortcut de mensaje y emoji, sin comando:** es lo que el análisis competitivo valora,
  pero deja fuera la creación sin un mensaje de origen.
