# ADR-0135: Meta de primera respuesta opcional por producto

- Estado: Aceptada (2026-12-02)
- Implementación: Pendiente (aceptada el 2026-12-02; en curso en la rama `feat/optional-first-response-sla`)
- Decidida por: el dueño del producto, que la aceptó el 2026-12-02 tras resolver sus cinco preguntas abiertas. La pidió
  ese día al revisar un ticket de prioridad baja «en riesgo» en un producto cuya mesa de ayuda trabaja con notas
  internas y no le responde al cliente por un canal público.
- Fecha: 2026-12-02
- Modifica a: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§1: la meta de primera respuesta deja de ser
  obligatoria; §4, §5 y §8: un ticket sin ese reloj no tiene insignia, aviso ni «Vencidos» por él) y
  [ADR-0060](0060-politicas-de-sla-por-empresa.md) (§2: el producto guarda también si mide la primera respuesta)
- Relacionada con: [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md) (activación del
  SLA y tickets en curso), [ADR-0085](0085-automatizaciones-de-tickets.md) (condiciones sobre el SLA),
  [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (herramientas del MCP que leen el SLA)

## Contexto

- [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) §1 fija dos metas del cliente por producto × prioridad:
  **primera respuesta** y **resolución**. Las dos son obligatorias: cada una es un número entero de minutos hábiles
  entre 1 y un año (`packages/contracts/src/product-sla.ts`, `parseSlaTargets` en
  `apps/api/src/products/domain/product-sla.ts`). Hoy un producto solo puede apagar su SLA completo (ADR-0058 §8,
  ADR-0059 §1).
- La primera respuesta se cumple solo con el `ReplyDelivered` de la primera respuesta pública al cliente (ADR-0058 §8,
  regla de oro 4). Una nota interna, un cambio de estado o el diálogo de una derivación no la cumplen.
- Hay productos cuya mesa de ayuda no le responde al cliente por un canal público (trabaja con notas internas o fuera
  de Tasuke Desk), pero que sí quieren medir cuánto tardan en resolver. En ellos el reloj de primera respuesta siempre
  entra en riesgo y vence: la insignia, el filtro «Vencidos», los avisos `SLA_AT_RISK` y `SLA_BREACHED` y el Inicio de
  Slack alertan de algo que no corresponde a cómo trabaja ese equipo.
- El único parche posible hoy es poner la meta de primera respuesta en el máximo. Funciona, pero la insignia sigue
  diciendo «Vence en …» y cualquier reporte futuro de cumplimiento contaría esos tickets como cumplidos.
- Ningún ADR ni [11](../11-oportunidades-y-paridad.md) trata hasta ahora apagar un solo reloj.

### Lo que hay hoy en el código

- `TicketSlaSnapshot` (`apps/api/src/ticketing/domain/ticket-sla.ts`) guarda siempre los dos relojes; solo el `sla`
  completo puede ser `null`. `startSlaClocks` (`ticket.ts`) crea los dos a la vez, y el esquema de Mongo marca
  `sla.firstResponse` como obligatorio.
- Con el SLA del producto apagado, los relojes de los tickets en curso quedan **suspendidos** (ADR-0058 §8, decisión
  del 2026-10-15): siguen contando, pero el ticket no muestra insignia, no recibe avisos, se ordena como un ticket sin
  reloj y nunca cuenta como vencido. `RecomputeSlaDueInstants.switchAll` y `Ticket.followSlaSwitch` lo aplican.
- En el contrato de la API, `ticketSlaSchema.firstResponse` no admite `null` (`packages/contracts/src/tickets.ts`), y
  el SDK se genera de él.
- Usan el reloj de primera respuesta: la insignia del panel (`SlaBadge.vue`, `TicketHeader.vue`, `utils/sla-badge.ts`),
  los filtros de SLA en riesgo y vencido y el orden por vencimiento de la bandeja (`slaDueKey`, `slaBreachAt`), las
  herramientas `get_ticket`, `search_tickets` y `count_tickets` del MCP, las condiciones de las automatizaciones
  (`sla.FIRST_RESPONSE`), los avisos de SLA (`ticketing.sla-notice`) y el Inicio de Slack (`compose-slack-home.ts`).
- No hay reportes de cumplimiento de SLA. El instante de la primera respuesta (`firstResponseAt`) sale de la entrega
  del mensaje, no del reloj.

## Decisión

### 1. Un interruptor por producto: «Medir la primera respuesta»

- La configuración del SLA del producto suma un interruptor **«Medir la primera respuesta»**, encendido por defecto.
  Un producto guardado sin él se lee encendido, así que no hace falta migración.
- Es del producto, como el calendario, la pausa en `ON_HOLD` y el interruptor del SLA
  ([ADR-0060](0060-politicas-de-sla-por-empresa.md) §2). Vale para las cuatro prioridades y para todas las políticas
  del producto (pregunta 1, resuelta).
- Lo cambia el `PRODUCT_ADMIN` en Configuración → SLA, junto al interruptor del SLA, con la ayuda «Apágalo si la mesa
  de ayuda de este producto no le responde al cliente por un canal público. La primera respuesta solo se cumple con
  una respuesta pública entregada.».
- Apagado, las metas de primera respuesta de cada política se conservan y se siguen validando, pero el editor las
  muestra deshabilitadas con el texto «Este producto no mide la primera respuesta.». Al encenderlo vuelven a valer.
- `PUT /v1/products/:productId/sla` lo recibe como campo opcional (por defecto encendido), para no romper a quien ya
  lo llama. `GET` lo devuelve siempre.
- Con el SLA del producto apagado no cambia nada: ningún reloj corre.

### 2. Tickets nuevos

- Cuando un ticket entra al SLA del producto (ADR-0058 §8: creación o triage), se lee el interruptor. Si está apagado,
  el ticket recibe solo el reloj de resolución.

### 3. Tickets en curso al apagarlo o encenderlo

- **Al apagarlo**, el reloj de primera respuesta de los tickets en curso queda suspendido, igual que con el SLA
  completo: sigue contando, pero no muestra insignia, no avisa, no cuenta para el orden ni para los filtros de SLA. Lo
  aplica una tarea de fondo, como `switchAll` (pregunta 2, resuelta).
- **Al encenderlo**, esos relojes vuelven a verse y pueden aparecer en riesgo o vencidos de inmediato. Los tickets
  creados mientras estuvo apagado siguen sin reloj de primera respuesta, como dice ADR-0059 §1 para el SLA completo
  (pregunta 3, resuelta).

### 4. Qué cambia sin reloj de primera respuesta

- **Insignia** del panel (bandeja, kanban y detalle) y del Inicio de Slack: solo la resolución.
- **Bandeja:** los filtros de SLA en riesgo y «Vencidos» y el orden por vencimiento solo miran la resolución. Lo mismo
  los filtros `slaAtRisk` y `breached` de `search_tickets` y `count_tickets` del MCP.
- **Avisos:** no hay `SLA_AT_RISK` ni `SLA_BREACHED` de primera respuesta. Los ya agendados no se envían, como con el
  SLA suspendido.
- **Automatizaciones** ([ADR-0085](0085-automatizaciones-de-tickets.md)): una condición sobre el SLA de primera
  respuesta no se cumple en un ticket sin ese reloj. El editor de reglas muestra una advertencia cuando la regla la usa
  en un producto que no la mide.
- **Primera respuesta entregada:** se sigue guardando `firstResponseAt` cuando llega la primera respuesta pública. El
  dato existe aunque no haya meta.
- **Analítica:** hoy no hay reporte de cumplimiento de SLA. El que se haga debe excluir los tickets sin reloj de
  primera respuesta, no contarlos como cumplidos.

### 5. Persistencia y API

- En el dominio, `TicketSlaSnapshot.firstResponse` pasa a ser opcional (`null`: el ticket no tiene ese reloj) y suma
  la suspensión propia de ese reloj. Los documentos guardados siguen siendo válidos tal como están: no hace falta
  migración, y staging y producción ya tienen datos.
- En la API, un ticket sin ese reloj, o con él suspendido, envía `firstResponse: null` (`ticketSlaSchema` en
  `packages/contracts/src/tickets.ts`), y el SDK se regenera (pregunta 5, resuelta). Es un cambio incompatible solo en
  el papel: `@tasuke/sdk` es privado (`0.0.0`, nunca publicado) y sus únicos consumidores están en este repositorio (el
  panel, el widget, que no lee ese reloj, y `tools/dev-seed`), así que se ajustan en el mismo cambio. Que el tipo admita
  `null` obliga a cada uso del reloj a contemplar que falte.
- El MCP hace lo mismo: `get_ticket` y `search_tickets` dan `firstResponse: null` en el SLA del ticket.

### 6. Rollout

- Encendido por defecto en todos los productos: nada cambia hasta que un `PRODUCT_ADMIN` lo apague.
- No hace falta migración ni ventana de mantenimiento.

## Consecuencias

- Un producto que no responde públicamente mide solo la resolución, sin alarmas que no corresponden.
- El modelo tiene un caso más: un ticket con un solo reloj del cliente. Cada uso del reloj de primera respuesta
  (sección «Lo que hay hoy en el código») debe aceptar que falte o esté suspendido.
- Apagarlo puede esconder un problema real si la mesa de ayuda sí debería responder. Lo decide el `PRODUCT_ADMIN` y
  queda a la vista en la configuración del SLA.

## Fuera de alcance

- Apagar solo el reloj de resolución (pregunta 4, resuelta): si se apagan los dos, es apagar el SLA.
- Apagar los relojes de las derivaciones (tomar y resolver, ADR-0058 §6).
- Metas distintas para equipos derivados del mismo nivel.

## Alternativas consideradas

- **Meta 0 como «sin meta»:** 0 minutos se lee como «vence al crearse el ticket», y un valor mágico confunde la
  validación y la API; descartada.
- **Meta en el máximo (un año):** funciona hoy sin código, pero la insignia sigue diciendo «Vence en …» y un reporte de
  cumplimiento contaría esos tickets como cumplidos. Es lo que queda mientras este ADR no se acepte.
- **Apagar el SLA completo:** pierde la resolución, que sí se quiere medir.
- **Cumplir la primera respuesta con una nota interna o un cambio de estado:** cambia lo que significa la meta para
  todos los productos y contradice ADR-0058 §8; descartada.
- **Enviar el reloj como detenido sin vencimiento, con un campo nuevo `firstResponseMeasured`:** no rompe el tipo
  del SDK, pero un consumidor que no mire el campo nuevo leería «detenido» como un dato real, y el SDK no tiene
  consumidores fuera del repositorio que proteger; descartada (pregunta 5).
- **Pausar el reloj con un estado `ON_HOLD`:** pausa los dos relojes y depende de que alguien mueva el ticket; no es lo
  que se busca.

## Preguntas abiertas

1. ~~¿Dónde vive el interruptor: por producto, o por prioridad dentro de cada política?~~ **Resuelta el 2026-12-02
   por el dueño del producto: por producto, para todas las prioridades y políticas (punto 1).**
2. ~~¿Qué pasa con los tickets en curso al apagarlo: su reloj queda suspendido, o lo pierden para siempre?~~
   **Resuelta el 2026-12-02 por el dueño del producto: queda suspendido, como con el SLA completo, y reaparece con el
   tiempo acumulado si se vuelve a encender (punto 3).**
3. ~~Al encenderlo, ¿reciben reloj los tickets creados mientras estuvo apagado?~~ **Resuelta el 2026-12-02 por el
   dueño del producto: no, como dice ADR-0059 §1 para el SLA completo (punto 3).**
4. ~~¿Se puede apagar también solo la resolución?~~ **Resuelta el 2026-12-02 por el dueño del producto: no, solo la
   primera respuesta («Fuera de alcance»).**
5. ~~¿Cómo lo ve la API: un campo nuevo `firstResponseMeasured` con el reloj enviado como detenido, o
   `firstResponse: null`?~~ **Resuelta el 2026-12-02 por el dueño del producto: `firstResponse: null` (punto 5). La
   versión mayor y el changelog de [12](../12-modelo-de-producto.md) aplican cuando el SDK tenga consumidores fuera de
   este repositorio; hoy no los tiene.**
