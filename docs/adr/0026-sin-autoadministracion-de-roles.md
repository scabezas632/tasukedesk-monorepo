# ADR-0026: Nadie administra sus propios roles

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0030](0030-workspace-multi-tenant.md) (último administrador por organización y dueño inicial del producto)
- Fecha: 2026-10-04

## Contexto
ADR-0017 aceptó que un `PLATFORM_ADMIN` pudiera otorgarse a sí mismo una membresía y apoyó el
mínimo privilegio solo en la auditoría. Al diseñar el agregado `Agent` se decidió cerrar esa
puerta en el origen.

## Decisión
La política de administración de agentes rechaza (`SelfAdministrationNotAllowedError`, 403) que un
agente otorgue o revoque roles de producto, cambie la marca `platformAdmin` o se desactive a sí
mismo. Vincular otra identidad a la propia cuenta sigue permitido: no amplía privilegios.
Estas acciones las ejecuta siempre otro `PLATFORM_ADMIN`; las demás reglas de ADR-0017 no cambian.

## Consecuencias
- Sustituye la consecuencia de ADR-0017 sobre la autoconcesión: el control es preventivo y la
  auditoría queda como respaldo.
- Una instalación con un único `PLATFORM_ADMIN` no puede darse a sí mismo acceso a un producto
  (tampoco ver tickets): necesita un segundo administrador o la semilla de despliegue. Por eso
  la operación debe mantener siempre al menos dos `PLATFORM_ADMIN` activos.
- Pendiente: impedir que se revoque o desactive al último `PLATFORM_ADMIN` (otro administrador sí puede hacerlo).

## Alternativas consideradas
- **Permitir la autoconcesión y auditarla (ADR-0017):** más cómodo, pero la detección llega
  después del daño.
- **Permitir la autoconcesión con motivo obligatorio y alerta inmediata a los demás
  administradores:** más ágil ante urgencias, pero sigue siendo un control que detecta en lugar
  de prevenir.
