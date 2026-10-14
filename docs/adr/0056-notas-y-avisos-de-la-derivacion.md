# ADR-0056: Notas y avisos de la derivación entre la mesa de ayuda y el especialista

- Estado: Aceptada (2026-10-14)
- Fecha: 2026-10-14
- Modifica a: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§1 y §6: quién agrega notas a una derivación)
- Complementa: [ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) (§6: lo escrito en un hilo de Slack) y
  [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (§7: la derivación en Slack)
- Relacionada con: [ADR-0003](0003-mesa-de-ayuda-duena-del-cliente.md) (la mesa de ayuda es dueña del cliente),
  [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (equipo dueño del ticket),
  [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo completo)

## Contexto
Con [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) la conversación entre la mesa de ayuda y el especialista
tiene dos canales formales: la pregunta del especialista (`RequestInformation`) y la respuesta de la mesa de ayuda
(`ProvideEscalationInformation`). Las notas de la derivación solo las escribe el equipo destino (§1 y §6), así que la
mesa de ayuda no puede agregar contexto sin que se lo pidan, ni seguir la conversación por fuera de una pregunta.

Además, la mesa de ayuda no se entera de lo que pasa con la derivación salvo mirando el ticket: los avisos personales
de la campana ([03](../03-modelo-de-dominio.md), SP-17) solo cubren al equipo destino cuando se le deriva.

En Slack, lo escrito en el hilo del ticket en el canal de un equipo se intenta guardar como nota interna del ticket;
el especialista no puede (lee el ticket en solo lectura, ADR-0055 §6) y recibe un rechazo. El dueño del producto
decidió los tres puntos de este ADR de forma explícita (2026-10-14).

## Decisión

### 1. Notas de la derivación desde los dos lados
- Mientras la derivación está **abierta** (`PENDING`, `IN_PROGRESS` o `AWAITING_INFORMATION`), pueden agregarle notas
  (`AddEscalationNote`):
  - los miembros activos de la **mesa de ayuda dueña del ticket** (`ownerTeamId`), y
  - los miembros activos del **equipo destino actual** (el del último tramo; un equipo del que se redirigió ya no).
- Una derivación **cerrada** (`RESOLVED` o `RETURNED`) no admite notas.
- Un supervisor del producto que no es de ninguno de los dos equipos lee la derivación pero no le agrega notas.
- Las notas son internas, como toda la derivación: nunca llegan al cliente (reglas de oro 1 y 2). El evento
  `escalations.note-added` sigue llevando ids solamente, ahora también los tickets vinculados y el equipo actual, para
  que Slack sepa en qué hilos reflejarla (regla de oro 7).
- **Panel:** el compositor de notas está en la tarjeta de la derivación del panel de derivaciones del ticket (mesa de
  ayuda) y en la página de la derivación (equipo destino). La API decide.
- Modifica ADR-0055 §1 («cualquier miembro activo del equipo destino [...] agrega notas») y §6 («pueden agregar notas a
  la derivación»): la mesa de ayuda dueña también puede.

### 2. Avisos personales a la mesa de ayuda
- El agente **asignado al ticket** recibe un aviso personal en la campana cuando el especialista **solicita
  información**, cuando la derivación se **resuelve** y cuando se **devuelve**. Tipos nuevos:
  `ESCALATION_INFORMATION_REQUESTED`, `ESCALATION_RESOLVED` y `ESCALATION_RETURNED`.
- El asignado es el que tiene el ticket cuando se procesa el evento. **Si el ticket no tiene asignado, no hay aviso**: la
  derivación sigue visible en el ticket y el ticket se mueve de estado como dice ADR-0055 §5 al cerrarse la última.
- Quien hizo la acción nunca recibe aviso de su propio acto (si el asignado es también quien la resolvió, no hay aviso).
- Un aviso por destinatario y evento. Como todo aviso, lleva tipo, ticket, número y producto: nunca la
  pregunta, la nota de resolución ni el motivo (reglas de oro 2 y 7).
- En el panel, cada tipo tiene su texto (español e inglés) y abre el panel de derivaciones del ticket
  (`/inbox/<ticket>#escalations`), como `ESCALATION_OPENED`.

### 3. Slack: lo escrito en el hilo de la derivación
- Lo que un agente escribe en el hilo del ticket en el **canal de un equipo** (el hilo de la derivación) es una **nota de
  la derivación** (`AddEscalationNote`) de la derivación abierta del ticket en ese equipo, por el agente mapeado, con la
  misma autorización que el panel (punto 1: equipo destino o mesa de ayuda dueña, derivación abierta). Si no se puede
  (no hay derivación abierta del ticket en ese equipo, o el agente no es de ninguno de los dos equipos), la persona
  recibe un mensaje efímero que lo explica y no se guarda nada.
- Un canal elegido para un equipo es siempre el canal de ese equipo: lo escrito en sus hilos va a la derivación, aunque
  el mismo canal estuviera elegido también para un producto.
- Lo escrito en el hilo del ticket en el **canal del producto** sigue siendo una nota interna del ticket
  (`AddInternalNote`), como hasta ahora ([ADR-0054](0054-modelo-de-instalacion-de-slack-autohospedado.md) §6).
- **Canales compartidos (`external`):** sin cambios: nada de lo escrito en ellos se ejecuta (regla de oro 2).
- **Reflejo:** cada nota nueva de la derivación, se escriba en el panel o en Slack, se publica como respuesta en el hilo
  del ticket en el canal del producto y en el hilo del ticket en el canal del equipo destino actual, con el nombre del
  autor y el texto, siguiendo las reglas de visibilidad de los hilos: un canal `external` no recibe el texto ni el hecho
  de la nota (una derivación es interna). Una nota escrita desde un hilo de Slack no se repite en ese mismo canal (ya
  está escrita ahí), igual que las notas del ticket.

## Consecuencias
- La mesa de ayuda puede darle contexto al especialista sin esperar una pregunta, y el especialista puede seguir la
  conversación en notas; la pregunta y la respuesta formales (`RequestInformation` y `ProvideEscalationInformation`)
  siguen siendo las que mueven el estado de la derivación.
- El asignado del ticket se entera en la campana de lo que la derivación necesita o de cómo terminó; un ticket sin
  asignado no avisa a nadie (queda para una regla futura de avisos al equipo, si hace falta).
- `escalations.note-added` gana `ticketIds` y `teamId` (ids); los consumidores toleran el cambio porque los eventos son
  aditivos y no hay datos desplegados que migrar.
- En Slack, el especialista deja de recibir un rechazo al escribir en el hilo de su equipo: lo escrito es una nota de la
  derivación, visible en los dos hilos y en el panel.
- La regla de visibilidad de los hilos no cambia: lo interno nunca llega a un canal `external`.

## Alternativas consideradas
- **Avisar a todo el equipo dueño cuando el ticket no tiene asignado:** ruido para una mesa de ayuda grande; se deja
  fuera hasta que haga falta.
- **Que los supervisores del producto también agreguen notas:** ya leen la derivación; agregar notas sin pertenecer a
  ninguno de los dos lados mezcla roles sin un caso real en el piloto.
- **Que lo escrito en el hilo del equipo siga siendo nota del ticket:** el especialista no puede escribir en el ticket
  (ADR-0055 §6), así que el hilo de su equipo quedaba inútil para conversar.
- **Permitir notas en una derivación cerrada:** el historial de una derivación cerrada debe quedar fijo; para seguir
  hace falta una derivación nueva.
