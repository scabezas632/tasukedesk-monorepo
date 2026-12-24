# ADR-0168: La pausa en espera interna alcanza a los tickets abiertos

- Estado: Aceptada (2026-12-24)
- Implementación: Completa
- Fecha: 2026-12-24
- Decidido por el dueño del producto, 2026-12-24: el ajuste alcanza solo a los tickets abiertos.
- Modifica a: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§3: activar o desactivar la pausa en `ON_HOLD`
  alcanza a los tickets abiertos), [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md)
  (§3: el tiempo ya contado puede reducirse al activar esa pausa)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (planificador en MongoDB),
  [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (historial del ticket)

## Contexto

El ajuste «Pausar en espera interna» (`pauseOnHold`) del SLA de un producto solo se aplicaba en el siguiente cambio de
cada ticket. Un ticket en `ON_HOLD` seguía contando, y el tiempo que ya había pasado en espera interna quedaba contado.

## Decisión

1. Al guardar el SLA del producto, la tarea `ticketing.recompute-sla-due` recorre sus tickets **abiertos** con reloj
   (categorías `NEW`, `OPEN`, `WAITING_CUSTOMER` y `ON_HOLD`) que aún no siguen el valor vigente. Los resueltos,
   cerrados y descartados no se tocan. Cada reloj recuerda el valor que ya sigue (`pauseOnHoldFollowed`; ausente es
   `false`), así que repetir la tarea no cambia nada. Un ticket que la tarea saltó por estar resuelto o descartado al
   apagarla deja de recordarla en su siguiente cambio, y así la próxima activación también lo alcanza.
2. **Al activarla**, un ticket en `ON_HOLD` se pausa de inmediato, y cada reloj que no está cumplido ni detenido queda con
   `min(tiempo contado, minutos hábiles pasados en NEW y OPEN desde que empezó el reloj)`, con el calendario vigente en
   cada momento. La fórmula nunca agrega tiempo, es idempotente y no devuelve dos veces lo que ya había excluido la pausa
   de «Esperar respuesta del cliente». El tiempo en triage cuenta; el tiempo descartado no. Un reloj que deja de superar
   su meta pierde el incumplimiento, se recalcula su vencimiento y sus avisos se rearman.
3. **Al desactivarla**, los relojes pausados por la espera interna vuelven a correr desde ese momento. No se quita nada.
4. **Historial.** El tiempo en cada categoría sale del historial del ticket. Si no llega hasta la apertura, tiene un
   hueco, supera 1000 líneas, no coincide con la categoría actual o el ticket fue importado, no se devuelve nada: solo se
   pausa desde ahora, y queda un aviso en el log con ids.
5. **Historial atrasado.** El historial es una proyección del outbox y puede ir detrás del ticket: se detecta porque su
   último cambio es anterior al último cambio de estado del ticket. Mientras ese cambio tenga menos de 5 minutos, el
   ticket queda pendiente y la tarea se reprograma a los 30 segundos. Pasado ese plazo se trata como incompleto. Así un
   retraso normal no cuesta la devolución y una proyección detenida no deja la tarea repitiéndose sin fin.
6. Los relojes por nivel de las derivaciones no cambian.

## Consecuencias

- El cumplimiento de SLA de los tickets abiertos puede mejorar al activar el ajuste; los reportes de tickets ya
  resueltos no cambian.
- La tarea solo corre cuando el SLA del producto cambia. Un producto que ya tenía la pausa activada antes de esta
  decisión alcanza a sus tickets abiertos la próxima vez que cambie su SLA (por ejemplo, al desactivar y volver a activar
  la pausa).
- Un ticket que estaba resuelto al activar la pausa y se reabre después queda pendiente hasta el siguiente cambio del SLA,
  y en ese momento recibe la devolución.
- Un cambio de ida y vuelta que faltara por completo en el historial no se puede detectar.

## Alternativas consideradas

- **Alcanzar también a los tickets resueltos:** se descarta porque cambia reportes de SLA ya leídos.
- **Aplicar el ajuste solo desde ahora:** deja contado el tiempo en espera interna de los tickets abiertos, que es lo que
  se quiere corregir.
- **Guardar en el ticket el tiempo pasado en cada categoría:** exige migrar los tickets existentes; el historial ya lo
  tiene.
