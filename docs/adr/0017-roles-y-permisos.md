# ADR-0017: Roles y permisos de Tasuke Desk

- Estado: Aceptada
- Modificada por: [ADR-0030](0030-workspace-multi-tenant.md) (administrador de la organización y operador del servicio),
  [ADR-0052](0052-instalacion-sin-friccion.md) (el primer administrador de la instalación propia, con un código de configuración),
  [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (todo agente con un rol en el producto ve sus tickets y los asigna; reasignar ya no exige `SUPERVISOR`)
- Fecha: 2026-10-03

## Contexto
La autorización vive en los casos de uso y los roles, equipos y productos de un agente vienen
siempre de Tasuke Desk (ADR-0011). Faltaba definir qué roles existen, a qué alcance aplican y
dónde se almacenan. ADR-0015 ya fijó que los roles de Tasuke cubren solo la operación de la
ticketera y que los permisos del backoffice no se modelan aquí.

## Decisión

### Alcance
Los roles de Tasuke Desk cubren únicamente la ticketera. Los roles del backoffice (quién ejecuta
scripts de mantenimiento, quién ve indicadores de ventas) viven en el backoffice. Los sistemas
se vinculan por la identidad de la persona (emisor + `sub` en el proveedor de identidad), nunca
sincronizando roles.

### Roles de producto
Cada agente tiene una membresía por producto `{ productId, role }`. Los roles son jerárquicos
(`AGENT` < `SUPERVISOR` < `PRODUCT_ADMIN`) y cada uno incluye al anterior:

| Rol | Puede |
|---|---|
| `AGENT` | Ver y operar los tickets de sus equipos en ese producto; notas internas; transiciones permitidas por las condiciones del flujo; tomar derivaciones de su equipo |
| `SUPERVISOR` | Lo de `AGENT` + ver todos los equipos del producto, reasignar, recibir escalamientos, estadísticas del producto |
| `PRODUCT_ADMIN` | Lo de `SUPERVISOR` + configurar el producto: equipos y sus miembros, flujo, estados, SLA, respuestas rápidas, reglas de notificación, fuentes de ingreso (casillas, claves de widget) |

Responder al cliente exige además ser miembro del equipo mesa de ayuda dueño del ticket
(`ownerTeamId`, ADR-0025; regla de oro 1); ningún rol lo otorga por sí solo. Que un agente sea de mesa de ayuda o
especialista lo decide su **pertenencia a un equipo** (tipo de equipo), nunca un rol.

### Administrador de plataforma
`PLATFORM_ADMIN` es una marca (`platformAdmin`) del agente, no un rol de producto. Puede: crear
productos, crear y desactivar agentes y vincular sus identidades, otorgar y revocar roles de
producto, gestionar proveedores de identidad y API keys. **No** ve contenido de tickets si no
tiene además una membresía en el producto (mínimo privilegio y menor exposición de datos
personales).

### Alta y baja de agentes
- No hay auto-aprovisionamiento: el `Agent` debe existir, estar activo y tener la identidad
  vinculada; de lo contrario el login y el intercambio de token (ADR-0016) se rechazan.
- Baja: deshabilitar la identidad en el proveedor corta el acceso por panel y por intercambio de
  token en como máximo 15 minutos (vigencia del token, ADR-0016). Aun así el `Agent` debe
  desactivarse en Tasuke Desk (se desasignan sus tickets). El acceso por Slack se mapea por
  correo verificado y no depende de ese token: se corta al desactivar el `Agent`.
- Opcional a futuro: el backoffice puede automatizar el alta de agentes mediante la API de
  Tasuke, actuando por intercambio de token como una persona con `PLATFORM_ADMIN`.

### Dónde viven los datos
- Roles de producto, marca `platformAdmin` e identidades vinculadas: agregado `Agent`, contexto
  `identity`.
- Pertenencia a equipos: agregado `Team`, contexto `products`.
- El guard (a través del ensamblador de `ActorRef`) carga ambos desde Tasuke Desk. Un miembro de
  un equipo debe tener una membresía de producto, al menos `AGENT`, en el producto del equipo.

### `ActorRef` de agente
```ts
type ProductRole = 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN';
type AgentActor = {
  type: 'AGENT'; agentId: string; platformAdmin: boolean;
  memberships: ReadonlyArray<{ productId: string; role: ProductRole }>;
  teamIds: readonly string[];
};
```
Las políticas usan helpers de dominio puros (`roleIn(actor, productId)` y
`hasAtLeast(role, required)`); detalle en la skill `auth-and-identity`.

## Consecuencias
- El modelo de permisos es pequeño, jerárquico y acotado al producto; no hereda datos del
  backoffice ni de los productos.
- Un `PLATFORM_ADMIN` puede otorgarse a sí mismo una membresía, por lo que el mínimo privilegio
  se apoya en la auditoría: toda concesión o revocación de rol y todo cambio de la marca
  `platformAdmin` produce una entrada de auditoría inmutable.
- Cada petición carga membresías y equipos del agente; un cambio de rol o de equipo rige de
  inmediato, sin esperar a que expire un token.
- El primer `PLATFORM_ADMIN` se crea en el despliegue (semilla de configuración), no por la API.
  > Modificado por [ADR-0052](0052-instalacion-sin-friccion.md): en la instalación propia (modo `single`), sin
  > `BOOTSTRAP_ADMIN_*`, la primera persona lo reclama con un código de un solo uso que la API escribe en su log; nunca
  > por la API sin ese código, y nunca en el modo `hosted`.
- Tasuke Desk gestiona el ciclo de vida de los agentes; el proveedor de identidad solo prueba
  quién es la persona.
- La **lectura** de agentes no es administración: un `PRODUCT_ADMIN` lee los agentes de su producto
  ([ADR-0036](0036-lectura-de-agentes-y-empresas-para-product-admin.md)); todo lo demás sigue siendo de plataforma.

## Alternativas consideradas
- **Roles en claims del token externo:** riesgo de escalamiento de privilegios y acoplamiento
  con cada proveedor (descartado en ADR-0011).
- **Sincronizar roles con el backoffice:** acopla Tasuke a un sistema que debe ser un
  consumidor más (ADR-0015, ADR-0016).
- **Rol global único (sin alcance por producto):** más simple, pero un supervisor de un
  producto vería los tickets de todos.
- **Rol "mesa de ayuda" como rol de producto:** duplica lo que ya expresa la pertenencia a un
  equipo y permitiría estados inconsistentes (rol sin equipo).
- **`PLATFORM_ADMIN` con acceso implícito a todos los tickets:** más cómodo para soporte, pero
  amplía la exposición de datos personales sin necesidad.
