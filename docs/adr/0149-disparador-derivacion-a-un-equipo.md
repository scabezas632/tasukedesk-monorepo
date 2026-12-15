# ADR-0149: Disparador «Derivación a un equipo» y condición «Equipo de la derivación»

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto. El 2026-12-15 pidió poder armar una regla «derivado a TI → etiqueta Tecnología»
  y eligió un disparador nuevo que corre cada vez que el ticket llega a un equipo, en lugar de agregar la condición solo a
  «Derivación creada». Que el disparador no admita el aviso al cliente (§3) y cómo se prueba la regla (§4) son
  decisiones técnicas de la implementación.
- Fecha: 2026-12-15
- Modifica: [ADR-0085](0085-automatizaciones-de-tickets.md) §1 (disparadores), §2 (condiciones) y §10 (API y panel)
- Relacionada con: [ADR-0148](0148-prueba-e-historial-de-las-automatizaciones.md) §4 (probar con un ticket),
  [ADR-0053](0053-aviso-al-cliente-al-derivar.md) §4 (la ventana de derivación), [ADR-0066](0066-vincular-varios-tickets-a-una-derivacion.md)
  (vincular un ticket a una derivación abierta), [ADR-0004](0004-redireccion-de-derivaciones.md) (redirigir una derivación)

## Contexto
Un administrador quiere etiquetar los tickets que llegan a un equipo, por ejemplo «Tecnología» a todo ticket derivado a
TI. Con lo que hay no puede:

- Ninguna condición mira el equipo de una derivación. «Equipo dueño» mira el equipo dueño del ticket, que es la mesa de
  ayuda.
- «Derivación creada» corre una sola vez por ventana de derivación (ADR-0053 §4): cuando el ticket pasa de no tener
  derivaciones abiertas a tener una. Así el aviso al cliente no se repite. Pero si el ticket ya tiene una derivación
  abierta a Onboarding y después se deriva a TI, la regla no corre. Tampoco corre si una derivación se redirige a TI.

## Decisión

### 1. Disparador por evento «Derivación a un equipo»
Corre cada vez que el ticket llega a un equipo:

- se abre una derivación con el ticket (`escalations.escalation-opened`), una vez por cada ticket de la derivación;
- se vincula el ticket a una derivación abierta (`escalations.ticket-linked`);
- se redirige a otro equipo una derivación del ticket (`escalations.escalation-redirected`), una vez por cada ticket.

Cuando un evento nombra varios tickets, cada ticket corre como un disparo propio: la regla deja su nota y registra su
ejecución en cada uno, y ninguno comparte con otro la clave de esa ejecución (una clave que se deriva del evento y del
ticket, la misma en cada entrega del evento).

Corre aunque el ticket ya tenga otras derivaciones abiertas, y otra vez si el ticket vuelve a llegar al mismo equipo. Una
acción que agrega una etiqueta que el ticket ya tiene no cambia nada.

«Derivación creada» no cambia: sigue corriendo una vez por ventana, y el aviso al derivar sigue en ese disparador.

### 2. Condición «Equipo de la derivación»
- Compara el equipo al que llegó el ticket en el evento que disparó la regla: «es» o «no es» un equipo del producto.
- Solo se puede usar con el disparador «Derivación a un equipo». En otra regla, guardarla da 422
  `INVALID_AUTOMATION_RULE` con `field: conditions`.
- El equipo se valida como en «Equipo dueño»: un equipo que no es del producto da 422
  `AUTOMATION_RULE_TEAM_UNAVAILABLE`.

### 3. Sin aviso al cliente
Una regla con «Derivación a un equipo» no puede enviar un aviso al cliente: guardarla da 422 `INVALID_AUTOMATION_RULE`
con `field: actions`. Un aviso que sale solo cuando el ticket llega a cierto equipo le dice al cliente a qué equipo
interno fue, y el equipo de una derivación es un dato interno (regla de oro 1). El aviso al derivar sigue siendo el de
«Derivación creada». Las notas internas, los avisos a agentes y el resto de las acciones se pueden usar.

### 4. Probar la regla
«Probar con un ticket» supone que el evento acaba de ocurrir (ADR-0148 §4). Para este disparador también hay que saber a
qué equipo llegó el ticket: la prueba acepta `escalationTeamId` y el panel muestra «Derivado a» con los equipos del
producto. Sin un equipo, la condición «Equipo de la derivación» no se cumple, ni con «es» ni con «no es».

### 5. API y panel
- El disparador es `{ "type": "EVENT", "event": "ESCALATED_TO_TEAM" }` y la condición es
  `{ "field": "ESCALATION_TEAM", "operator": "IS" | "IS_NOT", "value": "<teamId>" }`.
- La prueba acepta `escalationTeamId` (opcional).
- En el panel el disparador se llama «Se deriva a un equipo», como «Se crea una derivación», y la condición «Equipo de
  la derivación». La condición aparece en la lista solo con ese disparador, y la acción «Enviar aviso al cliente» no aparece
  con él.

## Consecuencias
- Hay que agregar campos al contrato público. Los clientes que no los usan no cambian.
- No hay migración: las reglas guardadas no cambian.
- Una regla con este disparador puede correr varias veces en el mismo ticket. Con acciones que no cambian nada al
  repetirse (agregar una etiqueta) no importa; una nota interna o un aviso a agentes se repite una vez por cada llegada.
