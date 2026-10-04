# 09 — Autenticación e identidad

Principio: **los guards autentican y los casos de uso autorizan.** Todo camino de
autenticación produce un `ActorRef` (agente, contacto, servicio o sistema). Los roles,
equipos y productos de un agente siempre vienen de Tasuke Desk, nunca de un token externo.

## Actores

| Actor | Canal | Mecanismo |
|---|---|---|
| Agente | Panel | Proveedor de identidad enchufable → sesión en Nuxt (BFF) |
| Agente | Slack | Firma de Slack + usuario de Slack mapeado a agente por correo |
| Cliente | Widget / front del producto | JWT firmado por el producto |
| Servicio | Backend de otro producto | API key por producto (solo servidor) |
| Webhooks | Slack, Linear, correo | Firma del proveedor |

## Agentes: proveedores enchufables

- **Google Workspace (objetivo):** OIDC con PKCE, restringido al dominio de la empresa.
- **Usuarios del producto propio (inicio):** si el producto expone OIDC, se configura como
  un segundo proveedor OIDC. Si no, se usa un traspaso firmado: el panel redirige al
  producto, el producto firma un JWT de un solo uso (60 s, audiencia `tasuke-agent`) y
  redirige de vuelta; la API valida firma, audiencia, expiración y que no se haya usado antes.
- El agente debe existir, estar activo y tener la identidad vinculada en Tasuke Desk antes de
  poder entrar; no hay autoaprovisionamiento. Lo crea un administrador de plataforma
  (`PLATFORM_ADMIN`). Un agente puede tener varias identidades vinculadas, lo que permite
  migrar al SSO de Workspace sin perder historial y luego desactivar el proveedor del producto.
- Roles: membresía por producto (`AGENT`, `SUPERVISOR`, `PRODUCT_ADMIN`) y marca global
  `PLATFORM_ADMIN`, almacenadas en el agregado `Agent`; la pertenencia a equipos, en `Team`.
  Ver ADR-0017.
- Baja: deshabilitar la identidad en el proveedor corta el acceso por panel y por intercambio
  de token en como máximo 15 minutos; el acceso por Slack (por correo verificado) se corta al
  desactivar el agente, lo que siempre debe hacerse.

## Panel (Nuxt como BFF)

El servidor de Nuxt hace el login y guarda la sesión en una cookie cifrada `httpOnly`. El
navegador no maneja tokens; las llamadas pasan por rutas del servidor de Nuxt que usan el SDK.

## Clientes

El producto firma un JWT corto, con algoritmo asimétrico, con los datos de su usuario (audiencia
`tasuke-contact`, vigencia de minutos). Tasuke Desk lo verifica con las claves del producto
(URL de JWKS configurada por producto; clave pública configurada solo si el producto no tiene
JWKS), exige que `iss` coincida con el emisor configurado del producto que identifica el
`product-key` del widget, y el `ContactResolver` mapea las claims a un contacto (`productId` +
`sub`). No se consulta ningún directorio de usuarios. Solo ve sus tickets, o los de su empresa
si el producto lo indica explícitamente. Los tokens de cliente y de agente nunca son
intercambiables (audiencia y configuración de emisores distintas). Ver ADR-0023.

`ContactAuthGuard` (ADR-0023, detalles en ADR-0032): el `product-key` del widget (por ahora, el id del
producto) elige el producto; el token se verifica solo con sus claves y su emisor, con audiencia
`tasuke-contact`, vigencia máxima de 15 minutos y los claims `sub`, `email` y `name`. Un emisor pertenece a
un solo producto. Todo fallo es el mismo 401 genérico; si el JWKS del producto no responde, 503. La URL de
JWKS se acota al configurarla y al leerla: HTTPS, nombre público, solo direcciones públicas al conectar,
sin redirecciones y con un tope de 64 KiB.

## Servicios

API keys por producto con permisos acotados, guardadas hasheadas, rotables y revocables.
Nunca se usan desde el navegador.
