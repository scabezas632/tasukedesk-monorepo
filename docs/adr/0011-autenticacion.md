# ADR-0011: Autenticación por tipo de actor con proveedores de agentes enchufables

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03

## Contexto
Hay agentes (panel y Slack), clientes de varios productos, servicios y webhooks. Los
agentes usarán el SSO de Google Workspace, pero al inicio se quiere permitir el login con
usuarios del producto propio.

## Decisión
- Agentes: puerto `AgentIdentityProvider` con adaptadores para Google Workspace (OIDC) y
  para usuarios del producto (OIDC genérico o traspaso firmado de un solo uso). El agente
  debe estar registrado en Tasuke Desk; roles y equipos nunca vienen del token externo.
- Panel: Nuxt como BFF con sesión en cookie cifrada `httpOnly`.
- Clientes: JWT corto firmado asimétricamente por cada producto.
- Servicios: API keys por producto, hasheadas y con permisos acotados.
- Todos los guards producen un `ActorRef`; la autorización vive en los casos de uso.

## Consecuencias
Migrar a Workspace es vincular una nueva identidad al mismo agente y desactivar el
proveedor del producto. Mientras el proveedor del producto esté activo, la seguridad del
acceso de agentes depende también de la del producto (MFA, sesiones), por lo que conviene
limitar su vigencia.

## Alternativas consideradas
Usuarios y contraseñas propios de Tasuke Desk (más superficie de ataque y gestión);
confiar en roles enviados por el producto (riesgo de escalamiento de privilegios).
