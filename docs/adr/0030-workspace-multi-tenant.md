# ADR-0030: Workspace como límite de tenant por encima de Producto

- Estado: Propuesta
- Relacionada con: [ADR-0015](0015-panel-exclusivo-de-tasuke.md) (modelo de una sola empresa); [ADR-0017](0017-roles-y-permisos.md) (`ActorRef` y `PLATFORM_ADMIN`); [ADR-0018](0018-triage-y-numeracion.md) (prefijo, numeración y triage); [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) y [ADR-0032](0032-contactos-resolucion-y-administracion.md) (emisor por producto, contactos y empresas globales)
- Fecha: 2026-10-04

## Contexto
La versión alojada (ADR-0028) atenderá a muchas organizaciones en la misma instalación.
Hoy el límite de configuración es el Producto y los índices comienzan por `productId`
(ver 02). Agregar multi-tenancy después obliga a migrar datos e índices.

## Decisión propuesta
- Nuevo concepto `Workspace` (organización cliente) como límite de aislamiento: todo
  agregado y documento lleva `workspaceId`, y los productos pertenecen a un workspace.
- Índices compuestos que comienzan por `workspaceId` y luego `productId`.
- `ActorRef` incluye el workspace; las políticas validan el workspace antes que el producto.
- Correlativos legibles (`TCK-1042`) por workspace.
- Eventos y mensajes de RabbitMQ con `workspaceId` en los metadatos.
- El modo autohospedado crea un workspace por defecto y lo oculta en la interfaz.

## Consecuencias
Más barato ahora que migrar después. Requiere pruebas de aislamiento entre tenants en CI
y cuotas por workspace en la versión alojada.

## Alternativas consideradas
Base de datos por tenant (aislamiento fuerte con mayor costo operativo; podría ofrecerse a
clientes grandes); posponer la multi-tenancy (migración costosa de datos e índices).
