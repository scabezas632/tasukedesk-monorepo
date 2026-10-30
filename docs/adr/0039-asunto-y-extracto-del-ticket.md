# ADR-0039: Asunto opcional y extracto del primer mensaje en el ticket

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-07
- Modifica a: [ADR-0034](0034-nucleo-de-tickets.md) §3 («`Ticket` no tiene asunto»)
- Modificada por: [ADR-0043](0043-lo-que-ve-el-cliente-estado-y-asunto.md) (el cliente ve el asunto original)
- Relacionada con: [ADR-0021](0021-outbox-y-auditoria.md) (los eventos y la auditoría llevan ids, no datos personales), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo completo)

## Contexto
[ADR-0034](0034-nucleo-de-tickets.md) §3 decidió que un ticket no tiene asunto: su primer mensaje es el pedido del cliente. La bandeja del panel (ADR-0037) tiene que
decirle a un agente de qué trata cada ticket de un vistazo, y hoy el listado solo trae hechos y el nombre del solicitante: para saber de qué trata un ticket hay que abrirlo.
Un asunto elegido por quien crea el ticket (el correo lo trae; un widget o un servidor pueden enviarlo) y un extracto del primer mensaje cuando no hay asunto resuelven la
bandeja sin cargar los mensajes en el listado.

## Decisión

### 1. `subject`: asunto opcional
- `OpenTicketRequest` acepta `subject` opcional (token del widget o API key; el asunto del correo, en la Fase 2). Se guarda recortado (`trim`) y en NFC, de 1 a 200
  caracteres y en una sola línea (sin caracteres de control ni separadores de línea o párrafo). Las mismas reglas de texto libre que los nombres de la configuración (el largo se mide en caracteres, los puntos de código de la forma NFC: nota del 2026-10-09, ver docs/03 «Nombres»). Un
  valor que no cumple es 422 (`VALIDATION_FAILED` en el cuerpo, o `INVALID_TICKET_DATA` con el campo `subject` si lo rechaza el dominio); el error nunca repite el texto.
- Es un **dato personal** (lo escribió una persona): se guarda bajo `pii` del ticket (`pii.subject`) y **nunca** en eventos, logs, spans ni auditoría.
- Lo pueden **cambiar o borrar** (`null`) los miembros del equipo dueño del ticket (la mesa de ayuda, con al menos `AGENT` en el producto; la regla de descartar,
  ADR-0024) con `PUT /v1/tickets/{id}/subject`, cuerpo estricto `{ subject: string | null }`, 204. Un supervisor que no es del equipo ve el ticket y recibe 403
  `SUBJECT_CHANGE_NOT_ALLOWED`; quien no lo ve, 404. Un ticket `CLOSED` o descartado no cambia (409). Poner el asunto que ya tiene no escribe nada.
- El cambio emite `ticketing.ticket-subject-changed` con `ticketId` y `productId` solamente (ni el asunto nuevo, ni el anterior, ni si se borró) y queda en la auditoría por ids.
- **El cliente no lo ve.** Las vistas del cliente (`GET /v1/tickets/{id}` con su token, `GET /v1/me/tickets`) siguen exactamente igual: un asunto reescrito por la mesa
  de ayuda es interno (regla de oro 2).

### 2. `excerpt`: extracto del primer mensaje del cliente
- Los primeros ~140 caracteres (140 unidades UTF-16 como máximo) del primer mensaje del ticket, con los espacios y saltos de línea colapsados a un espacio y recortado. El
  corte cae en un límite de grafema: nunca parte un par sustituto, una letra de su acento ni una secuencia de emoji; lo que no cabe entero se deja fuera.
- Se calcula **al abrir** el ticket, porque ese mensaje no cambia. Vale también para el ticket que nace de dividir un mensaje y para el de seguimiento de un `CLOSED`
  (ADR-0035), cuyo primer mensaje se fija al nacer: su extracto es el de ese mensaje y el asunto del original **no** los acompaña.
- Es un dato personal, igual que el asunto: se guarda en `pii.excerpt` y no sale en eventos, logs ni auditoría. El listado y el ticket lo traen para el agente, y el
  mensaje completo sigue siendo del mensaje.

### 3. En la API
- `TicketListItem` (`GET /v1/tickets`) y `AgentTicketView` (`GET /v1/tickets/{id}`) ganan `subject: string | null` y `excerpt: string`. El cambio es aditivo (sin
  rupturas en el contrato, `oasdiff` sin errores) y el SDK se regenera.
- El panel muestra el asunto y, si no hay, el extracto.

### 4. Retención
El anonimizador de la Fase 4 ([ADR-0021](0021-outbox-y-auditoria.md), Ley 21.719) **debe vaciar `pii.subject` y `pii.excerpt`** del ticket además de `contact.pii` y del
cuerpo de los mensajes. Por eso viven juntos bajo `pii`: es una sola actualización.

## Consecuencias
- La bandeja puede mostrar de qué trata cada ticket sin leer los mensajes, y la mesa de ayuda puede dejar un asunto más útil que el original.
- Un ticket guardado antes de este cambio no tiene `pii`: se lee como sin asunto y con extracto vacío (no hay datos que migrar, ADR-0034).
- Hay un evento nuevo, `ticketing.ticket-subject-changed`, sin datos personales; la lista de claves de la auditoría no cambia.
- `Ticket.open` recibe el texto del primer mensaje para derivar el extracto: la regla vive en un solo lugar del dominio.

## Alternativas consideradas
- **Seguir sin asunto (ADR-0034 §3):** obliga a la bandeja a cargar los mensajes de cada ticket para mostrar de qué trata, o a mostrar solo números.
- **Solo el extracto, sin asunto:** el correo ya trae un asunto escrito por una persona y la mesa de ayuda querría poder reescribirlo; un extracto no se edita.
- **Calcular el extracto al leer, desde el primer mensaje:** una consulta por ticket en cada página del listado, justo lo que el extracto guardado evita.
- **Dejar que cualquier agente con acceso edite el asunto:** el asunto es de la mesa de ayuda, dueña de la relación con el cliente (ADR-0025).
