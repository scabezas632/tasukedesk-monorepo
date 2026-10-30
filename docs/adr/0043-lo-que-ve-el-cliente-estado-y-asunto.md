# ADR-0043: Lo que ve el cliente: estado por categoría y asunto original

- Estado: Aceptada (resuelve el conflicto C14 de [11](../11-oportunidades-y-paridad.md); modifica la sección 1 de
  [ADR-0039](0039-asunto-y-extracto-del-ticket.md))
- Implementación: Completa
- Fecha: 2026-10-09
- Modificada por: [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (§7: los estados con rol `INTERNAL_REVIEW` o `PENDING_COMMUNICATION` se muestran al cliente como `OPEN`)

## Contexto

El widget para clientes (slice 8d) lista las consultas del cliente y muestra su conversación. Hoy las vistas del
cliente (`GET /v1/me/tickets` y `GET /v1/tickets/{id}` con su token) devuelven solo el número, la fecha de apertura,
el origen y los mensajes públicos:

- **Sin estado.** El catálogo de estados ([ADR-0027](0027-estados-flujo-y-temas-del-producto.md)) no tiene un texto
  para el cliente, y los nombres de los estados son internos («En revisión interna», «Pendiente de comunicar»).
  Quedó abierto como C14.
- **Sin asunto.** ADR-0039 decidió que el cliente no ve el asunto porque la mesa de ayuda puede reescribirlo, y un
  asunto reescrito es interno (regla de oro 2).

Una lista de números y fechas no le dice al cliente qué consulta es cuál ni si se espera algo de él.

## Decisión

### 1. Estado: una etiqueta fija por categoría
- Las vistas del cliente suman `statusCategory`, la categoría del estado actual (`NEW`, `OPEN`,
  `WAITING_CUSTOMER`, `ON_HOLD`, `SOLVED`, `CLOSED`). Nunca el id ni el nombre del estado.
- Cada cliente (widget, producto propio) traduce la categoría con sus claves de i18n. Los textos del widget:

  | Categoría | es | en |
  |---|---|---|
  | `NEW` | Recibido | Received |
  | `OPEN` | En curso | In progress |
  | `WAITING_CUSTOMER` | Esperamos tu respuesta | Waiting for your reply |
  | `ON_HOLD` | En pausa | On hold |
  | `SOLVED` | Resuelto | Solved |
  | `CLOSED` | Cerrado | Closed |

- No hay configuración por producto ni por estado: es coherente con la regla de oro 5 (todo trabaja sobre
  categorías) y no expone ningún nombre interno. Una etiqueta configurable por estado (`customerLabel`, la
  recomendación original de C14) queda como extensión aditiva futura si un producto la pide.
- Un ticket descartado sigue fuera de las vistas del cliente (ADR-0024).

### 2. Asunto: el original es del cliente, el de trabajo es interno
- El ticket guarda `originalSubject`: el asunto con el que se abrió (las mismas reglas de texto que ADR-0039),
  **inmutable**. `subject` sigue siendo el asunto de trabajo que la mesa de ayuda cambia o borra con
  `PUT /v1/tickets/{id}/subject`; ese cambio nunca toca `originalSubject`.
- Las vistas del cliente suman `subject`, calculado como `originalSubject` o, si no hay, el `excerpt` del primer
  mensaje (ADR-0039 §2). Ambos son texto que escribió el propio cliente y no cambian, así que no filtran nada
  interno. Un ticket nacido de dividir un mensaje o de seguimiento de un `CLOSED` no tiene asunto original y
  muestra su extracto.
- La vista del agente suma `originalSubject` para que el panel muestre «Asunto del cliente» cuando difiere del
  asunto de trabajo: quien responde sabe qué ve el cliente.
- `originalSubject` es dato personal: se guarda bajo `pii` del ticket y nunca va en eventos, logs, spans ni
  auditoría (regla de oro 7).

### 3. En la API
- `CustomerTicketListItem` y `CustomerTicketView` ganan `subject: string` y `statusCategory`;
  `AgentTicketView` gana `originalSubject: string | null`. Cambios aditivos (`oasdiff` sin errores), SDK
  regenerado. Las vistas del cliente siguen siendo listas permitidas: nada más sale.

## Consecuencias
- El cliente ve cuándo se espera algo de él («Esperamos tu respuesta») y reconoce cada consulta por sus palabras.
- Ver la categoría le dice al cliente que el ticket se movió, pero no por qué ni quién lo movió; no revela notas
  internas ni la cantidad de mensajes internos.
- Sin datos desplegados no hay migración: los tickets existentes del entorno local no tienen `originalSubject` y
  muestran su extracto.

## Alternativas consideradas
- **`customerLabel` por estado (C14 original):** más flexible, pero suma configuración y el riesgo de que un
  administrador escriba un texto interno.
- **Sin estado en el widget:** el cliente no sabría si se espera su respuesta.
- **Solo el extracto, sin asunto original:** seguro, pero más largo y menos claro que el asunto que el cliente
  eligió.
- **Mostrar el asunto de trabajo:** contradice ADR-0039 y la regla de oro 2.
