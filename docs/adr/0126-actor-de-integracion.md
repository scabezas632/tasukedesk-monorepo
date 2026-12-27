# ADR-0126: Actor de integración

- Estado: Aceptada (2026-11-29)
- Implementación: Completa
- Decisiones del dueño del producto: 2026-11-29. Un actor propio para las integraciones, en lugar de ignorar los cambios
  hechos sin una persona detrás o de dar permisos nuevos al actor `SYSTEM`.
- Fecha: 2026-11-29
- Modifica: [ADR-0124](0124-sincronizacion-de-tickets-con-linear.md) (§6: quién aplica un cambio de estado que viene de
  una automatización de Linear y quién escribe la nota de un cambio rechazado)
- Modificada por: [ADR-0173](0173-comunicados-y-estado-del-servicio.md) (§6: `integration` también puede ser `MONITORING`,
  una herramienta de monitoreo de la organización. No lleva producto, así que ninguna política de tickets la deja actuar)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0085](0085-automatizaciones-de-tickets.md) (§5: el
  actor de automatización), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría)

## Contexto

ADR-0124 §6 pide que un cambio de estado hecho en Linear por una automatización, sin una persona detrás, lo aplique «el
actor de la integración», y que ese mismo actor escriba la nota interna cuando una regla de Tasuke rechaza el cambio
(por ejemplo, Done con derivaciones abiertas, regla de oro 6).

Ese actor no existe. `ActorRef` (`apps/api/src/shared/kernel/actor-ref.ts`) tiene `AGENT`, los contactos, `SERVICE`,
`AUTOMATION` y `SYSTEM`:

- `AUTOMATION` identifica una regla de ADR-0085 por su `ruleId`, y el panel la muestra como una regla. Usarlo para Linear
  obligaría a inventar una regla.
- `SYSTEM` identifica tareas fijas del sistema. `TransitionTicket` y `AddInternalNote` lo rechazan, y darle esos
  permisos abriría la puerta a cualquier tarea del sistema, no solo a Linear.

Un cambio hecho por una persona de Linear mapeada a un agente se aplica como ese agente (regla de oro 3); este ADR no lo
cambia.

## Decisión

**En una línea:** un tipo de actor nuevo, `INTEGRATION`, que identifica la conexión de una integración con un producto y
solo puede hacer lo que cada política le permite de forma explícita: hoy, mover el estado de un ticket de ese producto y
dejar la nota interna fija que explica un cambio rechazado.

### 1. Forma

- **Decisión:** `{ type: 'INTEGRATION', tenantId, integration: 'LINEAR', productId, connectionId }`. `connectionId` es la
  conexión de la organización con Linear (ADR-0124 §1); `productId`, el producto vinculado al issue.
- No tiene rol ni equipo: nunca es un agente, como `AUTOMATION` (ADR-0085 §5). Se construye solo en el contexto de la
  integración, a partir de su conexión y de su vínculo con el producto, nunca a partir de datos de un webhook.
- **Razón:** identifica quién actuó (regla de oro 3) sin prestar la identidad de una persona ni de una regla.

### 2. Qué puede hacer

- **Decisión:** cada política que lo deja actuar lo dice de forma explícita; ninguna lo trata como agente. Hoy, solo dos:
  - `TransitionTicket`: mover un ticket de su producto a un estado, con las mismas condiciones del flujo que cualquier
    actor (`canTransition`, regla de oro 6).
  - `AddInternalNote`: dejar en un ticket de su producto la nota fija que explica un cambio rechazado (texto del
    contexto de Linear, sin contenido de terceros).
- No puede responder al cliente (regla de oro 1), asignar, cambiar otros campos ni leer tickets fuera de esos dos casos.
- **Razón:** el permiso mínimo para ADR-0124 §6; cualquier otro uso pide su propio ADR.

### 3. Cómo se muestra

- **Decisión:** el historial del ticket, la actividad y la conversación muestran el actor como «Linear» (clave i18n).
  La auditoría y los eventos guardan el actor como `{ type: 'INTEGRATION', id }`, con el id de la conexión como `id`,
  sin nombres; el producto queda en el campo de producto de la propia entrada.
- **Razón:** quien lee el ticket tiene que saber que el cambio vino de Linear y no de una persona de Tasuke.

### 4. ADR-0124 §6

- **Decisión:** «el actor de la integración» de ADR-0124 §6 es este actor. Un cambio hecho en Linear por una persona sin
  cuenta de agente sigue sin aplicarse: el actor de integración solo cubre los cambios sin una persona detrás
  (automatizaciones e integraciones de Linear).

## Consecuencias

- El kernel, las políticas de ticketing que lo admiten, el contrato del historial y el panel conocen un tipo de actor
  más.
- Las políticas existentes no cambian para los demás actores; un actor `INTEGRATION` es rechazado en todo lo que no está
  en el punto 2.
- Otra integración (por ejemplo, otra herramienta de tickets) puede reutilizar el tipo con su propio valor de
  `integration`, con un ADR que diga qué puede hacer.
