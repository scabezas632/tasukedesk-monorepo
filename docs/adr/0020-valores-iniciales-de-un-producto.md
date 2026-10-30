# ADR-0020: Valores iniciales de un producto

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0030](0030-workspace-multi-tenant.md) (dueño inicial del producto y equipo de mesa de ayuda sembrado por `CreateProduct`)
- Fecha: 2026-10-03

## Contexto
El modelo exige al menos un estado por categoría, un estado `NEW` por defecto y dos estados de
sincronización con las derivaciones, pero no decía con qué nace un producto ni qué flujo tiene
antes de que `PRODUCT_ADMIN` lo configure. Tampoco estaban definidos la prioridad ni la
"categoría" del ticket, que se confundía con la categoría de estado (`StatusCategory`).

## Decisión

### Qué crea `CreateProduct`
`PLATFORM_ADMIN` crea el producto (ADR-0017) con un prefijo único e inmutable de 2 a 5 letras
mayúsculas (`TRI` reservado, ADR-0018). El mismo caso de uso siembra, en una sola transacción:

| Categoría | Estado inicial | Notas |
|---|---|---|
| `NEW` | Nuevo | Estado `NEW` por defecto del producto |
| `OPEN` | En progreso | |
| `OPEN` | Pendiente de comunicar | Estado de sincronización al resolverse una derivación: la mesa de ayuda debe actuar y el reloj del SLA corre |
| `WAITING_CUSTOMER` | Esperando cliente | |
| `ON_HOLD` | En revisión interna | Estado de sincronización al abrirse una derivación |
| `SOLVED` | Resuelto | |
| `CLOSED` | Cerrado | |

Son siete estados: uno por categoría y un segundo en `OPEN`. Los nombres son editables; la
categoría de cada estado no cambia (regla de oro 5). Los dos estados de sincronización se
identifican por su rol, no por el nombre, y no pueden archivarse mientras cumplan ese rol.

### Flujo simple por defecto (versión 1)

| Desde | Hacia | Observaciones |
|---|---|---|
| Nuevo | En progreso | |
| En progreso | Esperando cliente | |
| Esperando cliente | En progreso | Incluye el caso en que el cliente vuelve a escribir |
| En progreso | En revisión interna | Al abrirse una derivación (sincronización) |
| En revisión interna | En progreso | Derivación devuelta a la mesa de ayuda |
| En revisión interna | Pendiente de comunicar | Derivación resuelta (sincronización) |
| Pendiente de comunicar | En progreso | |
| Pendiente de comunicar | Resuelto | |
| En progreso | Resuelto | Validador: sin derivaciones abiertas (regla de oro 6) |
| Resuelto | En progreso | El cliente vuelve a escribir o reapertura manual |
| Resuelto | Cerrado | Manual en la Fase 1 |

- Todo paso a un estado de categoría `SOLVED` lleva el validador de derivaciones abiertas.
- El cierre automático de `Resuelto` a `Cerrado` es una automatización por tiempo: requiere el
  scheduler (Fase 2) y las automatizaciones (Fase 4).
- `PRODUCT_ADMIN` puede editar estados, transiciones y flujo; cada cambio crea una versión nueva
  (los tickets conservan la suya).

### Prioridad
Enumeración fija `LOW`, `NORMAL` (por defecto), `HIGH`, `URGENT`. No es configurable por
producto: las metas de SLA se definen por prioridad (ADR-0019) y necesitan un conjunto estable.

### Tema del ticket (`Topic`)
El campo "categoría" del ticket pasa a llamarse **tema** (`Topic`, `topicId`): una lista plana
por producto de asuntos (ej. "Facturación", "Acceso"), opcional al crear el ticket, que
administra `PRODUCT_ADMIN`. Es independiente de la categoría de estado: ésta queda reservada
a `StatusCategory`. Un tema en uso se archiva, no se borra. El glosario traduce "categoría
(tema) de ticket" como `Topic`.

### Producto listo para recibir tickets
Un producto solo admite tickets cuando tiene su equipo de nivel 1 (ADR-0019). Hasta entonces
`OpenTicket` y `TriageTicket` hacia ese producto se rechazan con un error de dominio. Cada
producto tiene exactamente un equipo de nivel 1 (ADR-0025).

## Consecuencias
- Un producto recién creado ya tiene flujo, estados y prioridades utilizables; la
  configuración es un ajuste, no un requisito previo (salvo el equipo de nivel 1).
- Los estados de sincronización existen siempre, por lo que las derivaciones (Fase 3) no
  necesitan validar su presencia.
- Renombrar "Categoría" a `Topic` obliga a actualizar documentación, contratos y skills; el
  término `category` queda solo para `StatusCategory`.
- `Esperando cliente` no tiene salida directa a `Resuelto`; si el producto la necesita, se agrega
  al flujo.

## Alternativas consideradas
- **Producto sin estados hasta que `PRODUCT_ADMIN` los configure:** más flexible, pero deja
  productos inutilizables y obliga a validar el estado de configuración en cada caso de uso.
- **Estado de sincronización "Pendiente de comunicar" como categoría propia:** las categorías son
  fijas y el reloj del SLA ya corre en `OPEN`; un estado en esa categoría es suficiente.
- **Prioridades configurables por producto:** las metas por prioridad (ADR-0019) perderían una
  base común para reportar.
- **Mantener "categoría" para el tema:** se confunde con `StatusCategory` en código y en
  conversación.
