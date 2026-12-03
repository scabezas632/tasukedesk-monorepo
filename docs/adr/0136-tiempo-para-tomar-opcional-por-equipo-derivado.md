# ADR-0136: Tiempo para tomar opcional por equipo derivado

- Estado: Aceptada (2026-12-02)
- Implementación: Pendiente (aceptada el 2026-12-02; en curso en la rama `feat/team-take-sla-switch`)
- Decidida por: el dueño del producto, que el 2026-12-02 pidió poder apagar «el SLA de primera respuesta en equipos
  específicos de un producto» y resolvió una a una las tres decisiones de fondo (ver «Decisiones ya tomadas»). Lo aceptó ese mismo día.
- Fecha: 2026-12-02
- Modifica a: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§6: el reloj «Tomar» de un tramo deja de ser
  obligatorio) y [ADR-0060](0060-politicas-de-sla-por-empresa.md) (§2: el producto guarda también en qué equipos
  derivados no se mide «Tomar»)
- Relacionada con: [ADR-0135](0135-meta-de-primera-respuesta-opcional-por-producto.md) (el mismo mecanismo para la
  primera respuesta al cliente), [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md)
  (activación y metas fijas), [ADR-0071](0071-asignar-una-derivacion.md) y
  [ADR-0130](0130-asignar-una-derivacion-no-la-toma.md) (asignar no toma la derivación),
  [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (una mesa de ayuda por producto)

## Contexto

Una derivación tiene dos relojes por tramo (ADR-0058 §6): **«Tomar»**, el tiempo hábil hasta que alguien del equipo
derivado la toma (`PENDING → IN_PROGRESS`), y **«Resolver»**, hasta que se resuelve. Sus metas son por nivel y por
prioridad, de la política del producto que corresponda (ADR-0060).

Algunos equipos derivados no trabajan con el paso de «tomar»: un responsable reparte las derivaciones con «Asignar» y el
asignado las atiende sin tocar «Tomar». Como asignar no toma la derivación (ADR-0130 §1), su reloj «Tomar» sigue
corriendo, llega a «en riesgo» y a «vencido», y el equipo recibe avisos que no le sirven. Es la misma situación que
resolvió ADR-0135 para la primera respuesta al cliente, pero en equipos concretos: otros equipos del mismo producto sí
usan «Tomar» y quieren seguir midiéndolo.

La primera respuesta al cliente no entra aquí: pertenece a la única mesa de ayuda del producto (ADR-0025), así que
apagarla «por equipo» es lo mismo que apagarla por producto, que ya resuelve ADR-0135.

### Lo que hay hoy en el código

- `startedLegSla` (`apps/api/src/escalations/domain/level-sla.ts:82`) arranca siempre los dos relojes de un tramo, y
  `LegSlaSnapshot.take` no admite `null`.
- El único interruptor es el del SLA entero: `levelSlaSuspended` (`escalation.ts:174`), que sigue
  `ProductSlaSettings.enabled` y apaga los dos relojes. Lo aplican el keeper (`escalation-sla-keeper.ts:43-56`) al tocar
  una derivación y, para todo el producto, `switchAll` de `recompute-level-sla.ts:161`, que agenda
  `products.sla-configured`.
- Los avisos (`level-sla-notices.ts`, `check-level-sla-notice.ts`), las vistas (`level-sla-views.ts`), la clave de la cola
  (`levelSlaDueKeyOf`, `nearestRunningDueOf`), Slack Home (`compose-slack-home.ts:249`), el servidor MCP
  (`tool-output.ts:47`) y el contrato (`escalationSlaSchema.take`, requerido) dan por hecho que «Tomar» existe.
- Ninguna regla de automatización usa los relojes de las derivaciones, y no hay métricas de cumplimiento de «Tomar».

## Decisiones ya tomadas

El dueño del producto las resolvió el 2026-12-02, una por una:

1. Solo se deja de medir **«Tomar»**. «Resolver» se sigue midiendo en todos los equipos.
2. Se elige en la **página SLA del producto**, pestaña «General», con un interruptor por equipo derivado. Lo cambia el
   `PRODUCT_ADMIN`, como el resto de los interruptores del SLA (ADR-0060 §2, ADR-0135 §1).
3. Al apagarlo, las derivaciones pendientes de ese equipo **suspenden** su reloj «Tomar», como ADR-0135 §3. Las que
   lleguen al equipo con el interruptor apagado nunca lo tienen.

## Decisión

### 1. Un interruptor por equipo derivado: «Medir el tiempo para tomar»

- En «SLA → General», debajo de «Medir la primera respuesta», la sección **«Tiempo para tomar por equipo»** lista los
  equipos derivados del producto (nivel 2 o superior), cada uno con el interruptor **«Medir el tiempo para tomar»**,
  encendido por defecto. Ayuda: «Apágalo en los equipos que reparten las derivaciones con “Asignar” y no usan “Tomar”.
  “Resolver” se sigue midiendo.» La mesa de ayuda no aparece: no tiene reloj «Tomar».
- Es del producto, como el calendario y la pausa en espera: vale para todas las prioridades, todos los niveles y todas
  las políticas. Las metas de «Tomar» de cada política se conservan y se siguen validando, porque valen para los demás
  equipos del mismo nivel.
- Solo lo cambia el `PRODUCT_ADMIN`; los demás roles lo ven en el resumen de solo lectura.
- Con el SLA del producto apagado no cambia nada: ya no corre ningún reloj.
- El interruptor sigue al equipo, no a su nivel: si el equipo cambia de nivel, conserva lo elegido.

### 2. Derivaciones que llegan a un equipo que no mide «Tomar»

Cuando una derivación empieza un tramo en un equipo (al abrirse o al redirigirse), se lee el interruptor de ese equipo.
Si está apagado, el tramo arranca solo con «Resolver». No se vuelve a crear después: encender el interruptor no le da
«Tomar» a un tramo que nació sin él.

### 3. Derivaciones en curso al apagarlo o encenderlo

- Al apagarlo, el reloj «Tomar» del tramo actual de cada derivación pendiente de ese equipo queda **suspendido**: sigue
  contando, pero no se muestra, no avisa, no ordena la cola y no cuenta como vencido. Lo aplica una tarea en segundo
  plano, como `switchAll`, y el keeper lo sigue en cada derivación que se toca.
- Al encenderlo, vuelve con el tiempo acumulado, así que puede quedar en riesgo o vencido al instante.
- Un tramo ya tomado, o ya terminado, no cambia: su «Tomar» se cumplió o se detuvo.

### 4. Qué cambia sin «Tomar»

- **Insignia** (cola, kanban, detalle, fila de derivación del ticket; Slack Home): muestra solo «Resolver».
- **Orden de la cola**: por el vencimiento de «Resolver».
- **Avisos**: no hay `ESCALATION_SLA_AT_RISK` ni `ESCALATION_SLA_BREACHED` de «Tomar». Los ya agendados no se envían.
- **«Tomar» como acción** no cambia: se puede seguir tomando, y `takenAt` se sigue guardando.

### 5. Persistencia y API

- `ProductSlaSettings` suma la lista de equipos sin «Tomar» (`unmeasuredTakeTeamIds`, vacía por defecto). Un producto
  guardado sin ella se lee como vacía, así que no hay migración. `GET /v1/products/:productId/sla` la devuelve siempre.
  En `PUT` es opcional y, si falta, vale vacía, como `measureFirstResponse` (ADR-0135 §5). Solo admite equipos
  derivados del producto: la mesa de ayuda o un equipo de otro producto son un 422 `INVALID_SLA_SETTINGS`. Un id que
  después deja de ser un equipo derivado del producto no tiene efecto y se quita en el siguiente guardado.
- El tramo guarda `take` opcional (`null`: sin reloj) y su propia suspensión (`takeSuspended`). Los documentos
  guardados siguen valiendo tal como están: staging y producción tienen datos.
- La API envía `take: null` en `EscalationSla` cuando el tramo no tiene ese reloj o lo tiene suspendido. El SDK se
  regenera. El servidor MCP da `take: null` igual. Es el mismo cambio que rompe solo en el papel de ADR-0135 §5: el SDK
  no tiene consumidores fuera de este repositorio.

### 6. Rollout

Encendido por defecto en todos los equipos: nada cambia hasta que un `PRODUCT_ADMIN` lo apague. Una réplica de la
versión anterior no conoce el interruptor, así que se apaga recién cuando termina la actualización.

## Consecuencias

- Un equipo que reparte con «Asignar» deja de recibir avisos de «Tomar» que no le sirven, sin perder «Resolver» ni
  apagar «Tomar» en los demás equipos del producto.
- La cola de ese equipo se ordena por «Resolver».
- Un cambio más en el contrato de las derivaciones (`take` puede ser `null`), del mismo tipo que el de ADR-0135.

## Fuera de alcance

- Apagar «Resolver» por equipo.
- Metas distintas para equipos del mismo nivel.
- Que «Asignar» cumpla «Tomar»: ADR-0130 sigue igual.

## Alternativas consideradas

- **Una meta de «Tomar» muy alta**: no requiere cambios, pero el reloj sigue visible y vale para todos los equipos del
  nivel, no para uno.
- **Apagar todo el SLA del producto**: apaga también los relojes del cliente y los de los demás equipos.
- **El interruptor en la ficha de cada equipo**: descartado por el dueño del producto (decisión 2), porque reparte el
  SLA del producto en dos pantallas.

## Preguntas abiertas

Ninguna: las tres decisiones de fondo están resueltas.
