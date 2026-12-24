# ADR-0015: El panel es exclusivo de Tasuke Desk; el backoffice de la empresa es otra aplicación

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0030](0030-workspace-multi-tenant.md) (modelo de varias organizaciones),
  [ADR-0170](0170-academia-para-clientes.md) (el panel suma una segunda aplicación, Tasuke Dojo)
- Fecha: 2026-10-03

## Contexto
Existe la necesidad de un backoffice interno con funciones ajenas a la atención de tickets:
ejecutar scripts de mantenimiento sobre los productos, indicadores para Success y Ventas,
entre otras. El panel de Tasuke Desk (`apps/admin`, ADR-0009) podría parecer el lugar natural
para alojarlas, pero esas funciones operan sobre datos y sistemas de cada producto, no sobre
tickets, y Tasuke Desk debe ser agnóstica respecto de los productos que atiende.

## Decisión
- `apps/admin` contiene solo funciones de Tasuke Desk: configuración de productos, equipos,
  flujos, SLA, respuestas rápidas, búsqueda e historial de tickets, estadísticas de soporte
  y casos complejos.
- El backoffice es una aplicación separada, fuera de este monorepo, con su propia
  autorización. El primero es el backoffice de iBuilder, que vive en el repositorio de la
  plataforma iBuilder. Si necesita datos de soporte, los consume a través de `@tasuke/sdk` o
  la API pública, como cualquier otro consumidor.
- Los roles y permisos de Tasuke Desk cubren únicamente la operación de la ticketera. Los
  permisos del backoffice (por ejemplo, quién puede ejecutar un script) no se modelan en
  Tasuke Desk.
- Ningún producto se modela de forma especial: la integración con cada uno (identidad de
  agentes y clientes, intake) se hace mediante los puertos y proveedores genéricos existentes.

## Consecuencias
- Tasuke Desk mantiene un modelo de permisos acotado y no depende de los datos internos de
  ningún producto.
- El backoffice y el panel pueden compartir el mecanismo de inicio de sesión (el mismo
  proveedor de identidad), pero son aplicaciones y despliegues distintos.
- La frontera de ADR-0009 (el panel solo importa `@tasuke/sdk`) se mantiene.

## Alternativas consideradas
- **Backoffice dentro del panel de Tasuke:** un solo lugar para el equipo interno, pero mezcla
  dominios, amplía el modelo de permisos y acopla Tasuke Desk a los productos.
- **Panel como contenedor de módulos de varias aplicaciones:** flexible, pero exige una
  plataforma de micro-frontends y una autorización compartida que hoy no se necesita.
