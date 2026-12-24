# ADR-0058: Relojes de SLA y calendario laboral

- Estado: Aceptada (2026-10-15)
- Implementación: Completa
- Fecha: 2026-10-14
- Modificada por: [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md) (§8: un ticket
  recibe reloj solo si se creó con el SLA ya activado, también al llegar por triage; las metas quedan fijas en cada reloj
  y el calendario aplica al tiempo que falta)
- Modificada por: [ADR-0060](0060-politicas-de-sla-por-empresa.md) (§1 y §6: las metas del cliente y por nivel pasan a
  ser de una política de SLA del producto, elegida por la empresa del ticket)
- Modificada por: [ADR-0135](0135-meta-de-primera-respuesta-opcional-por-producto.md) (§1, §4, §5 y §8: un producto
  puede no medir la primera respuesta; sus tickets tienen solo el reloj de resolución)
- Modificada por: [ADR-0136](0136-tiempo-para-tomar-opcional-por-equipo-derivado.md) (§6: un equipo derivado puede no
  medir el tiempo para tomar; sus tramos tienen solo el de resolver)
- Modificada por: [ADR-0159](0159-rediseno-de-la-tabla-el-kanban-y-los-filtros-de-la-bandeja.md) (§4: la insignia de SLA pasa a su propia columna de
  la tabla y se suma el filtro «En riesgo»)
- Modificada por: [ADR-0168](0168-la-pausa-en-espera-interna-alcanza-los-tickets-abiertos.md) (§3: activar o desactivar la pausa en `ON_HOLD`
  alcanza a los tickets abiertos)
- Implementa y modifica a: [ADR-0019](0019-sla-por-nivel.md) (el calendario y los relojes dejan de ser de la Fase 4; la
  pausa en `ON_HOLD` queda desactivada por defecto)
- Relacionada con: [ADR-0008](0008-envio-diferido.md) (la primera respuesta se mide al envío real),
  [ADR-0017](0017-roles-y-permisos.md) (el `PRODUCT_ADMIN` configura el SLA),
  [ADR-0018](0018-triage-y-numeracion.md) (el reloj corre desde la creación del ticket),
  [ADR-0020](0020-valores-iniciales-de-un-producto.md) (valores iniciales de un producto),
  [ADR-0025](0025-una-mesa-de-ayuda-por-producto.md) (la mesa de ayuda del producto),
  [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (tramos de la derivación y eventos preparados para el SLA)

## Contexto
[ADR-0019](0019-sla-por-nivel.md) definió dos clases de metas: el SLA del cliente sobre el ticket (N1: primera respuesta
y resolución) y las metas internas por nivel de derivación (`LevelTarget`, N2 o superior: tiempo para tomar y para
resolver). Dejó el calendario laboral y los relojes para la Fase 4 ([08](../08-roadmap.md)). Hasta ahora existen las
piezas que lo preparan: `Team.level`, la instantánea del nivel en cada tramo de la derivación, los eventos de la
derivación con el momento de cada hecho (ADR-0055 §8), `firstResponseAt` fijado en `ReplyDelivered`, las prioridades
fijas (`LOW`, `NORMAL`, `HIGH`, `URGENT`), las categorías de estado y un planificador en MongoDB (`scheduled_tasks`) con
claves de deduplicación. Los productos no tienen zona horaria ni calendario, y la bandeja ordena el triage por prioridad
y tiempo de espera, con una nota en el código que dice que el SLA reemplazará esa espera.

Una ticketera sin SLA visible no entra en un piloto real, y los valores por defecto al crear un producto están marcados
como pendientes en [11](../11-oportunidades-y-paridad.md). El dueño del producto decidió los puntos 1 a 6 de forma
explícita (2026-10-14), incluida la pausa mientras el ticket está derivado (punto 3), y aceptó los valores por defecto y
las reglas de detalle del punto 8 al aceptar este ADR (2026-10-15).

## Decisión

### 1. Metas del cliente (N1)
- Dos metas por **producto × prioridad**: **primera respuesta** y **resolución**.
- Un producto nuevo nace con valores por defecto para las cuatro prioridades (punto 8); el
  `PRODUCT_ADMIN` los cambia.
> Modificado por [ADR-0060](0060-politicas-de-sla-por-empresa.md): las metas del cliente son de una
> política de SLA del producto; cada empresa puede tener una asignada por producto y las demás usan la política por
> defecto.

> Modificado por [ADR-0135](0135-meta-de-primera-respuesta-opcional-por-producto.md): un producto puede apagar
> «Medir la primera respuesta»; entonces sus tickets tienen solo el reloj de resolución.

### 2. Reloj: horario laboral y feriados por producto
- Cada producto tiene un **calendario**: una zona horaria IANA (por ejemplo, `America/Santiago`), un horario semanal
  (para cada día, cero o más intervalos de inicio y fin) y una lista de **feriados** con fechas que el administrador
  mantiene a mano. Un feriado es un día completo en la zona del producto.
- Todos los relojes del producto (N1 y metas por nivel) cuentan solo tiempo dentro del horario y fuera de los feriados.
  Los cambios de horario de verano los resuelve la zona IANA.
- No hay calendarios de feriados importados ni compartidos entre productos en el piloto.

### 3. Pausas
- `WAITING_CUSTOMER` **siempre** pausa el reloj del cliente.
- La pausa en `ON_HOLD` es un ajuste por producto, **desactivado por defecto**. Motivo: un ticket derivado está en el
  estado con el rol `INTERNAL_REVIEW` (categoría `ON_HOLD`, ADR-0055 §5) y el cliente sigue esperando; pausar ahí
  ocultaría la demora de una derivación en el SLA del cliente. Las metas por nivel (punto 6) miden la derivación por
  separado.
- **Mientras el ticket está derivado** (en el estado con el rol `INTERNAL_REVIEW`, categoría `ON_HOLD`), una respuesta
  entregada no lo lleva a `WAITING_CUSTOMER` (el paso automático solo sale de `NEW` u `OPEN`, [05](../05-flujos.md), «Estado automático de la conversación»), así que el reloj del
  cliente no se pausaría nunca. Por eso:
  - el reloj **no** se pausa por estar en `ON_HOLD` (salvo que el producto active esa pausa, desactivada por defecto);
  - se pausa **solo** cuando el agente marca una respuesta pública con **«Esperar respuesta del cliente»**, una casilla
    del compositor de respuestas que se muestra mientras el ticket tiene derivaciones abiertas;
  - la marca viaja con la respuesta agendada y la pausa empieza con el `ReplyDelivered` de esa respuesta, nunca al
    agendarla (regla de oro 4): una respuesta deshecha no pausa nada;
  - la pausa termina cuando el cliente vuelve a escribir (un mensaje público del cliente) o cuando el ticket sale del
    estado derivado;
  - el estado del ticket no cambia: lo que ve el cliente sigue igual mientras está derivado
    ([ADR-0053](0053-aviso-al-cliente-al-derivar.md) §7, ADR-0055 §2);
  - una respuesta sin la marca (por ejemplo, «seguimos revisando») no pausa nada.
- **Fuera de una derivación** nada cambia: la respuesta entregada lleva un ticket en `NEW` u `OPEN` a
  `WAITING_CUSTOMER` y esa categoría pausa el reloj.
- Las pausas por estado se deciden por **categoría**, nunca por el nombre del estado (regla de oro 5).

### 4. Panel
- **Insignia de SLA** en la bandeja y en el detalle del ticket, para la meta más próxima: «vence en X», **en riesgo**
  (queda menos del 25 % de la meta), **vencido** y **en pausa**.
- El orden por defecto del triage pasa a ser **prioridad y, dentro de ella, el vencimiento más cercano**; los tickets sin
  reloj van después, con el orden actual (tiempo de espera). Reemplaza la espera en el orden `triage`, como anticipaba el
  código.
- Un filtro **«Vencidos»** en la bandeja.

### 5. Avisos de SLA del cliente
- Un aviso personal en la campana cuando una meta **entra en riesgo** y otro cuando **vence**: al agente asignado al
  ticket o, si no tiene asignado, a los miembros con rol `SUPERVISOR` o superior del equipo de mesa de ayuda del producto
  ([ADR-0025](0025-una-mesa-de-ayuda-por-producto.md)). Tipos nuevos: `SLA_AT_RISK` y `SLA_BREACHED`.
- Cada aviso se agenda en el planificador (`scheduled_tasks`) con una clave de deduplicación por ticket, meta y tipo de
  aviso; una pausa, una reanudación o un cambio de prioridad lo reagenda, y se **cancela** cuando la meta se cumple.
  Un aviso por meta y tipo: no se repite.
- Como todo aviso, lleva tipo, ticket (id y número) y producto: nunca el correo ni el teléfono del cliente, ni texto
  del ticket (regla de oro 7).
- En el piloto no hay avisos de SLA por Slack ni por correo.

### 6. Metas por nivel en el piloto
- Las metas por nivel de [ADR-0019](0019-sla-por-nivel.md) entran en el piloto: **tiempo para tomar** (`PENDING →
  IN_PROGRESS`) y **tiempo para resolver** (→ `RESOLVED`) una derivación, por **producto × nivel × prioridad**.
- El reloj empieza cuando la derivación llega al nivel (alta o redirección), se pausa en `AWAITING_INFORMATION` y usa el
  calendario del producto.
- **Redirigir** a otro equipo del mismo nivel reinicia el reloj de ese nivel; a un equipo de otro nivel, rigen las metas
  del nuevo nivel desde ese momento. El tiempo total de la derivación se conserva siempre para los reportes.
- Avisos: en riesgo y vencida, a quien la tomó o, si nadie la tomó, a los miembros con rol `SUPERVISOR` o superior del
  equipo destino. Tipos nuevos: `ESCALATION_SLA_AT_RISK` y `ESCALATION_SLA_BREACHED`, con las mismas reglas de
  agenda, cancelación y contenido que el punto 5.
> Modificado por [ADR-0060](0060-politicas-de-sla-por-empresa.md): las metas por nivel son de una
> política de SLA del producto (producto × política × nivel × prioridad), elegida con la empresa del ticket al empezar el
> tramo.


> Modificado por [ADR-0136](0136-tiempo-para-tomar-opcional-por-equipo-derivado.md): el `PRODUCT_ADMIN` puede apagar
> «Medir el tiempo para tomar» en equipos derivados; sus tramos tienen solo el reloj de resolver.

### 7. Reglas de oro
- **4:** la primera respuesta se cumple con `ReplyDelivered`, nunca al agendar la respuesta (ADR-0008). El acuse de
  [ADR-0050](0050-acuse-de-recibo-configurable.md) y el aviso de [ADR-0053](0053-aviso-al-cliente-al-derivar.md) no
  cuentan.
- **5:** pausas, detenciones y reanudaciones por estado se deciden por categoría de estado. La pausa de una respuesta
  marcada mientras el ticket está derivado no depende del estado: es una señal explícita de cada respuesta.
- **7:** los avisos y los eventos del SLA llevan ids, número de ticket y producto, nunca datos del cliente.
- **9:** quién configura el SLA y quién recibe un aviso lo deciden políticas de los casos de uso con roles y membresías
  de Tasuke Desk.

### 8. Valores por defecto y reglas de detalle

- **Fin del reloj de resolución:** se detiene al entrar en un estado de categoría `SOLVED`; si el ticket se reabre, se
  reanuda con el tiempo acumulado. `CLOSED` es definitivo.
- **Primera respuesta:** se cumple con el `ReplyDelivered` de la primera respuesta pública al cliente (regla de oro 4).
- **Cambio de prioridad:** recalcula los vencimientos desde el inicio del reloj con las metas de la nueva prioridad; el
  tiempo ya transcurrido no cambia.
- **Metas N1 por defecto**, en horas hábiles (primera respuesta / resolución): `URGENT` 1 h / 8 h; `HIGH` 4 h / 2 días
  hábiles (18 h); `NORMAL` 8 h / 3 días hábiles (27 h); `LOW` 2 días hábiles (18 h) / 5 días hábiles (45 h). Se guardan
  en minutos hábiles; «día hábil» es una jornada del calendario por defecto (9 h).
- **Metas por nivel por defecto**, iguales para todo nivel 2 o superior (tomar / resolver): `URGENT` 30 min / 4 h;
  `HIGH` 2 h / 1 día hábil (9 h); `NORMAL` 4 h / 2 días hábiles (18 h); `LOW` 1 día hábil (9 h) / 4 días hábiles (36 h).
- **Prioridad de una derivación:** la de su ticket; un cambio de prioridad del ticket recalcula las metas de sus
  derivaciones abiertas como en el punto anterior.
- **Calendario por defecto:** lunes a viernes de 09:00 a 18:00, sin feriados, en la zona horaria que elija quien crea
  el producto.
- **Productos existentes:** empiezan con el SLA **desactivado** hasta que un administrador lo configure; los productos
  nuevos nacen con los valores por defecto **activados** ([11](../11-oportunidades-y-paridad.md), defaults opinados).
- **Quién configura:** el `PRODUCT_ADMIN` de su producto (metas, calendario, feriados y la pausa en `ON_HOLD`),
  coherente con [ADR-0017](0017-roles-y-permisos.md). Todo miembro del producto lee la configuración
  ([ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md)).
- **Sin reloj:** un ticket de un producto sin calendario o con el SLA desactivado no muestra insignia; un ticket creado
  antes de activar el SLA no recibe reloj.
- **Ticket que llega por triage:** el SLA del producto se evalúa cuando el ticket entra en él (creación o triage), y el
  reloj cuenta desde la creación del ticket (ADR-0018), con el calendario de ese producto.
- **Cambios de configuración:** un reloj en curso usa las metas vigentes al recalcular (cambio de prioridad o de metas);
  el calendario vale para el tiempo que todavía no transcurrió.
> Modificado por [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md): un ticket recibe
> reloj solo si el SLA del producto ya estaba activado en su creación, también al llegar por triage; cada reloj conserva
> sus metas y solo un cambio de prioridad las recalcula; un cambio de calendario aplica al tiempo que falta de los relojes
> en curso.

## Consecuencias
- [ADR-0019](0019-sla-por-nivel.md) queda modificado: el calendario y los relojes dejan de ser de la Fase 4, y la pausa
  en `ON_HOLD` tiene un valor por defecto (desactivada). Lo demás de ADR-0019 (niveles, metas, redirección) no cambia.
- El producto gana configuración nueva (calendario, feriados, metas N1, metas por nivel, pausa en `ON_HOLD`) y
  `CreateProduct` siembra los valores por defecto, como siembra estados y flujo (ADR-0020).
- Los relojes se calculan a partir de los eventos que ya existen (`ticketing.ticket-status-changed`, `ReplyDelivered`,
  `ticketing.ticket-priority-changed` y los eventos de la derivación) y guardan el vencimiento de cada meta para ordenar
  y filtrar con un índice.
- El orden `triage` cambia de clave: el vencimiento se mueve con pausas y reanudaciones, así que sus páginas siguen sin
  ser una foto.
- El comando de respuesta (`ReplyToCustomer`) gana una marca opcional, «Esperar respuesta del cliente», que se guarda
  con la respuesta agendada y solo tiene efecto al entregarse. El panel muestra la casilla mientras el ticket tiene
  derivaciones abiertas.
- La pausa del SLA pasa a ser un estado del reloj, independiente de la categoría de estado del ticket: la categoría
  sigue pausando como siempre (regla de oro 5 sin cambios) y, además, una respuesta marcada pausa el reloj mientras el
  ticket está derivado.
- Aparecen cuatro tipos de aviso personal y tareas agendadas por meta; el planificador ya deduplica.
- Los reportes de cumplimiento por nivel y del cliente quedan posibles con los datos guardados; sus pantallas siguen en
  la Fase 4.

## Alternativas consideradas
- **Pausar siempre en `ON_HOLD`:** un ticket derivado dejaría de contar para el cliente mientras espera a otro equipo.
- **Pausar con cualquier respuesta entregada mientras está derivado:** una actualización de avance («seguimos
  revisando») detendría el reloj aunque el cliente no tenga nada que hacer.
- **Reloj de 24 × 7 en el piloto:** más simple, pero los vencimientos de fin de semana no serían reales y habría que
  cambiar las metas después.
- **Feriados importados de un servicio externo:** agrega una dependencia y una llamada de red; se mantienen a mano.
- **Avisos por Slack o correo en el piloto:** suman canales sin un caso real todavía; la campana alcanza.
- **Avisar a todo el equipo cuando no hay asignado:** ruido para una mesa de ayuda grande; se avisa a los supervisores.
- **Dejar las metas por nivel para la Fase 4:** el piloto tiene derivaciones (ADR-0055) y no se vería en qué escalón se
  pierde el tiempo.
