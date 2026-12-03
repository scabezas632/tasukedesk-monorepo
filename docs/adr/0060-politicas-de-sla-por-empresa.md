# ADR-0060: Políticas de SLA por empresa

- Estado: Aceptada (2026-10-16)
- Implementación: Completa
- Fecha: 2026-10-16
- Modifica a: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§1 y §6: las metas dejan de ser una sola
  configuración por producto y pasan a ser de una política del producto),
  [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md) (§2: el cambio de empresa del ticket
  se suma al cambio de prioridad como excepción que recalcula los relojes)
- Modificada por: [ADR-0092](0092-vinculo-de-contactos-por-dominio-y-sugerencia-de-empresas.md) (§4 y §5: al agregar un
  dominio a una empresa, los tickets no cerrados ni descartados sin empresa de los contactos que se vinculan toman la
  empresa y recalculan sus relojes; es una tercera vía que recalcula)
- Modificada por: [ADR-0135](0135-meta-de-primera-respuesta-opcional-por-producto.md) (§2: el producto guarda también
  si mide la primera respuesta, para todas sus políticas)
- Modificada por: [ADR-0136](0136-tiempo-para-tomar-opcional-por-equipo-derivado.md) (§2: el producto guarda también en
  qué equipos derivados no se mide el tiempo para tomar)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (el `PRODUCT_ADMIN` configura el SLA),
  [ADR-0019](0019-sla-por-nivel.md) (metas del cliente y metas por nivel),
  [ADR-0030](0030-workspace-multi-tenant.md) (empresas por organización),
  [ADR-0032](0032-contactos-resolucion-y-administracion.md) (resolución de la empresa por el dominio del correo),
  [ADR-0036](0036-lectura-de-agentes-y-empresas-para-product-admin.md) (el `PRODUCT_ADMIN` lee el registro de empresas),
  [ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md) (los miembros leen la configuración),
  [ADR-0041](0041-vinculo-de-empresa-desde-el-ticket.md) (la empresa de la instantánea de un ticket abierto puede cambiar)

## Contexto
[ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) dio a cada producto **una** configuración de SLA: el calendario
(zona IANA, horario semanal y feriados), las metas del cliente por prioridad (primera respuesta y resolución), las metas
por nivel × prioridad (tomar y resolver), la pausa en `ON_HOLD` y el interruptor de encendido con su `enabledAt`
([ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md) §1). En el código vive en
`apps/api/src/products` (`ProductSlaSettings`). Cada reloj guarda la meta con la que empezó y solo el cambio de prioridad
la recalcula (ADR-0059 §2); los relojes de los tramos de una derivación siguen la misma regla.

Un producto atiende a empresas con contratos distintos: un cliente con un contrato «Premium» espera una primera respuesta
más rápida que uno «Estándar», y hoy la única forma de distinguirlos es la prioridad, que el agente pone a mano y que mezcla
la urgencia del caso con el contrato del cliente. La empresa de un ticket ya existe: se resuelve por el dominio del correo
o se vincula a mano ([ADR-0032](0032-contactos-resolucion-y-administracion.md)) y queda en la instantánea del contacto del
ticket (`contact.companyId`), que mientras el ticket está abierto puede cambiar desde el propio ticket
([ADR-0041](0041-vinculo-de-empresa-desde-el-ticket.md)). Las empresas son de la organización
([ADR-0030](0030-workspace-multi-tenant.md)); el SLA es de cada producto.

El dueño del producto tomó las decisiones 1 a 6 de este ADR de forma explícita (2026-10-16) y aceptó los valores por
defecto y las reglas de detalle del punto 8 al aceptar este ADR (2026-10-16).

## Decisión

### 1. Varias políticas con nombre por producto, una por defecto
- Un producto puede tener varias **políticas de SLA** con nombre (por ejemplo, «Estándar», «Premium», «Crítica»).
- Exactamente una es la **política por defecto** del producto.

### 2. Qué tiene una política y qué sigue siendo del producto
- Una política tiene **solo metas**:
  - las metas del cliente (N1) por prioridad: primera respuesta y resolución (ADR-0058 §1);
  - las metas por nivel × prioridad: tomar y resolver (ADR-0058 §6), con la misma forma de hoy (un valor para todo
    nivel 2 o superior y filas para los niveles que difieren).
- Siguen siendo **del producto**, compartidos por todas sus políticas: el **calendario** (zona, horario semanal y
  feriados, ADR-0058 §2), la **pausa en `ON_HOLD`** (ADR-0058 §3) y el **encendido** del SLA con su `enabledAt`
  (ADR-0059 §1). Encender o apagar el SLA vale para todas las políticas del producto a la vez.
> Modificado por [ADR-0135](0135-meta-de-primera-respuesta-opcional-por-producto.md): también es del producto si mide
> la primera respuesta; apagado, las metas de primera respuesta de sus políticas se conservan pero no valen.

> Modificado por [ADR-0136](0136-tiempo-para-tomar-opcional-por-equipo-derivado.md): también es del producto en qué
> equipos derivados no se mide el tiempo para tomar; sus metas de tomar se conservan y valen para los demás equipos.

### 3. Una política por empresa y producto
- A cada **empresa** se le puede asignar **una política por producto**: las empresas son de la organización y las
  políticas de cada producto, así que una empresa puede tener «Premium» en un producto y «Estándar» en otro.
- Una empresa sin asignación en el producto, y un cliente sin empresa (por ejemplo, una dirección de un proveedor de
  correo gratuito, ADR-0032), usan la **política por defecto** del producto.

### 4. La política se elige al empezar el reloj
- La política se elige cuando un reloj **empieza**: al entrar el ticket en el producto (los relojes del cliente) y al
  empezar un tramo de la derivación (los relojes del nivel), con la empresa que el ticket tiene **en ese momento** (la de
  su instantánea del contacto).
- Desde ahí las metas quedan fijas en el reloj, como dice ADR-0059 §2. Cambiar la asignación de una empresa o editar una
  política **no** toca los relojes en curso: vale para los que empiezan después.
- Una redirección que empieza un tramo nuevo (ADR-0058 §6) elige la política de nuevo, con la empresa del ticket en ese
  momento.
- Cambiar la empresa de un **contacto** por la ruta del contacto (ADR-0032) no reescribe ningún ticket
  (ADR-0041 §1), así que no cambia la política de sus relojes en curso; la toman los relojes que empiecen después en
  tickets nuevos.
> Modificado por [ADR-0092](0092-vinculo-de-contactos-por-dominio-y-sugerencia-de-empresas.md): la excepción es el
> vínculo por dominio. Cuando un dominio se agrega a una empresa, los contactos sin empresa de ese dominio se vinculan a
> ella y sus tickets no cerrados ni descartados **sin empresa** toman la empresa (un actor de sistema); los tickets con
> empresa no cambian. La regla de arriba sigue para la ruta del contacto y para la resolución de contacto.

### 5. Excepción: cambia la empresa de un ticket abierto
- Si cambia la **empresa de un ticket abierto** (el vínculo hecho desde el ticket de ADR-0041 o cualquier otro cambio de
  la empresa de la instantánea del contacto del ticket), sus relojes en curso se **recalculan desde su inicio** con la
  política de la nueva empresa para la **prioridad actual**, igual que un cambio de prioridad (ADR-0059 §2). El tiempo ya
  transcurrido no cambia.
- Lo mismo vale para los relojes de nivel de sus **derivaciones abiertas**: el tramo en curso toma las metas de nivel de
  la política de la nueva empresa para su nivel y la prioridad actual.
- Desvincular (la empresa pasa a ser ninguna) es un cambio de empresa: los relojes toman la política por defecto.
- Desde ese momento las nuevas metas quedan fijas en el reloj, y los avisos de en riesgo y vencido se reagendan como con
  un cambio de prioridad (ADR-0058 §5).
- Es la segunda excepción a «las metas quedan fijas en cada reloj» (ADR-0059 §2), al lado del cambio de prioridad: las
  dos son un cambio explícito de un dato del ticket que define su meta.
> Modificado por [ADR-0092](0092-vinculo-de-contactos-por-dominio-y-sugerencia-de-empresas.md): una tercera vía
> recalcula por este mismo camino: el ticket sin empresa que la toma porque su dominio se agregó a una empresa (ADR-0092
> §2). Sus relojes en curso se recalculan desde su inicio con la política de esa empresa, la resolución detenida de un
> `SOLVED` como dice §8.9, y emite `ticketing.ticket-company-changed`; los `CLOSED` y los descartados no cambian.

### 6. Quién y dónde
- El `PRODUCT_ADMIN` del producto ([ADR-0017](0017-roles-y-permisos.md)) crea, nombra, edita y borra las políticas,
  marca la política por defecto y asigna empresas a políticas, en **Producto › SLA**, con dos pestañas nuevas:
  **«Políticas»** y **«Empresas»**. El calendario, la pausa en `ON_HOLD` y el encendido siguen en Producto › SLA como
  hoy.
- La página de una **empresa** muestra, solo lectura, qué política le aplica en cada producto (la asignada o la por
  defecto).
- Todo miembro del producto lee las políticas y las asignaciones como lee hoy el SLA
  ([ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md)).
- Lo deciden políticas de los casos de uso con roles de Tasuke Desk (regla de oro 9); los guards solo autentican.

### 7. Reglas de oro
- **5:** la política solo cambia metas; las pausas siguen decidiéndose por categoría de estado.
- **7:** las asignaciones, los eventos y los avisos llevan ids (empresa, política, producto), nunca el correo ni el
  teléfono del cliente. El nombre de una empresa o de una política no es un dato personal.
- **9:** quién configura y quién lee las políticas lo deciden los casos de uso.

### 8. Valores por defecto y reglas de detalle

1. **Migración:** las metas actuales de cada producto pasan a ser una política «Estándar» marcada por defecto. No hay
   datos desplegados, así que solo afecta a los datos de desarrollo.
2. **Borrar una política con empresas asignadas:** esas empresas pasan a la política por defecto.
3. **La política por defecto no se puede borrar:** solo se reemplaza marcando otra como por defecto.
4. **Nombre:** único por producto, de 1 a 60 caracteres.
5. **Límite:** hasta 20 políticas por producto.
6. **Quién ve la política aplicada:** el agente ve el nombre de la política aplicada en el detalle del ticket, junto al
   SLA, y en el detalle de la derivación; el cliente nunca.
7. **Cambiar la política por defecto:** solo afecta a las empresas sin asignación y solo a los relojes que empiezan
   después.
8. **Política borrada en un reloj:** el reloj conserva el id de la política con la que empezó; si la política se borró,
   el detalle muestra «Política eliminada» en lugar del nombre, y las metas del reloj no cambian.
9. **Empresa cambiada en un ticket resuelto:** ADR-0041 permite cambiar la empresa de un ticket en `SOLVED` desde ese
   ticket. El punto 5 recalcula también su reloj de resolución detenido (que se reanuda si el ticket se reabre); un
   reloj ya cumplido de forma definitiva (la primera respuesta) no cambia.

## Consecuencias
- [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) §1 y §6 quedan modificados: las metas del cliente y las metas
  por nivel son de una política del producto, no del producto. El calendario, las pausas, los avisos y el resto de
  ADR-0058 no cambian.
- [ADR-0059](0059-relojes-de-sla-ante-cambios-de-configuracion-triage-y-descarte.md) §2 queda modificado: el cambio de
  empresa de un ticket abierto es un nuevo disparador del recálculo, como el cambio de prioridad.
- La configuración de SLA del producto (`products`) guarda sus políticas (id, nombre, metas, marca de por defecto) y las
  asignaciones de empresas a políticas, con un índice por empresa para la página de la empresa y para elegir la
  política al empezar un reloj.
- Cada reloj (los dos del ticket y los dos de cada tramo de la derivación) guarda el id de la política con la que
  empezó, para mostrarla y para los reportes de cumplimiento por política.
- El puerto de lectura del SLA devuelve las metas efectivas para (producto, empresa, prioridad, nivel): resuelve la
  asignación de la empresa o la política por defecto. `ticketing` y `escalations` no conocen las asignaciones.
- El cambio de empresa de un ticket (`ticketing.ticket-company-changed`, ADR-0041 §4) pasa a recalcular los relojes del
  ticket en la misma transacción, y los de sus derivaciones abiertas como hoy lo hace
  `ticketing.ticket-priority-changed`.
- `CreateProduct` siembra una política «Estándar» por defecto con los valores de ADR-0058 §8, en lugar de las metas
  sueltas.
- El panel gana las pestañas «Políticas» y «Empresas» en Producto › SLA, la política aplicada en la página de la
  empresa y el nombre de la política en el detalle del ticket y de la derivación.

## Alternativas consideradas
- **Política con calendario propio:** un contrato «24 × 7» necesitaría otro horario, pero obliga a recalcular por
  política los vencimientos tras un cambio de calendario y a elegir calendario por reloj; se deja fuera hasta que haya un
  caso real.
- **Distinguir el contrato con la prioridad:** mezcla la urgencia del caso con el contrato del cliente y depende de que
  el agente la ponga bien.
- **Política por empresa para toda la organización:** las metas de un producto no tienen sentido en otro; la asignación
  es por producto.
- **Recalcular los relojes en curso al editar una política o una asignación:** cambiaría los reportes hacia atrás, lo
  que ADR-0059 §2 quiso evitar.
- **No recalcular al cambiar la empresa de un ticket:** el ticket vinculado tarde a su empresa quedaría con las metas de
  la política por defecto aunque el administrador corrigiera la empresa justo para eso.
