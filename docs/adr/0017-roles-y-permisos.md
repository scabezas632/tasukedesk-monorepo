# ADR-0017: Roles y permisos de Tasuke Desk

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0026](0026-sin-autoadministracion-de-roles.md) (nadie administra su propia cuenta; el último administrador no se quita),
  [ADR-0030](0030-workspace-multi-tenant.md) (administrador de la organización y operador del servicio),
  [ADR-0036](0036-lectura-de-agentes-y-empresas-para-product-admin.md) (un `PRODUCT_ADMIN` lee los agentes de su producto),
  [ADR-0052](0052-instalacion-sin-friccion.md) (el primer administrador de la instalación propia, con un código de configuración),
  [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (todo agente con un rol en el producto ve sus tickets y los asigna; reasignar ya no exige `SUPERVISOR`),
  [ADR-0170](0170-academia-para-clientes.md) («Roles de producto»: un rol aparte en Tasuke Dojo),
  [ADR-0173](0173-comunicados-y-estado-del-servicio.md) (§9: Publicador, un rol de la organización que no la administra)
- Fecha: 2026-10-03
- Actualizada: 2026-10-29, para describir lo que hace hoy el código. La tabla completa de permisos por acción
  está en la guía [18 — Roles y permisos](../18-roles-y-permisos.md).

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

### Tres ejes: rol, equipo y administrador de la organización
Un permiso depende de tres cosas, y el equipo pesa tanto como el rol:

1. **Rol de producto.** Cada agente tiene una membresía por producto `{ productId, role }`. Los roles
   son jerárquicos (`AGENT` < `SUPERVISOR` < `PRODUCT_ADMIN`) y cada uno incluye al anterior. Un rol en
   un producto no da nada en otro.
2. **Pertenencia a equipos.** Ser del equipo dueño del ticket (`ownerTeamId`, ADR-0025) o del equipo que
   tiene la derivación decide el trabajo de mesa de ayuda o de especialista. Que un agente sea de mesa de
   ayuda o especialista lo decide su pertenencia a un equipo (tipo de equipo), nunca un rol.
3. **Administrador de la organización** (`tenantAdmin`, ADR-0030; aquí se llamaba `PLATFORM_ADMIN`): una
   marca del agente, no un rol de producto.

### Roles de producto

| Rol | Puede |
|---|---|
| `AGENT` | Ver todos los tickets del producto y cambiar su prioridad, tema y asignado (ADR-0063). Trabajar el ticket (notas internas, adjuntos, dividir, cambiar el estado) si es del equipo dueño o es el asignado. Tomar, pedir información, devolver, redirigir y resolver (si la tomó) las derivaciones de su equipo. Usar las respuestas rápidas del producto y de sus equipos, y administrar las de sus equipos y las personales. Ver la configuración del producto y sus contactos |
| `SUPERVISOR` | Lo de `AGENT` + trabajar cualquier ticket del producto aunque no sea de su equipo; ver cualquier derivación o cola de equipo y asignarla o liberarla; resolver derivaciones de su equipo aunque no las haya tomado; desglose por asignado del reporte de satisfacción |
| `PRODUCT_ADMIN` | Lo de `SUPERVISOR` + configurar el producto: equipos y sus miembros, estados, flujos, temas, SLA, reglas de automatización, respuestas rápidas del producto, ajustes de respuesta, acuse de recibo y aviso de derivación, encuesta de satisfacción, identidad de clientes, casillas de correo y canales de Slack del producto o sus equipos; renombrarlo; editar contactos y vincular un cliente con una empresa; leer los agentes de su producto (ADR-0036) |

Siempre se exige además la pertenencia a un equipo, sea cual sea el rol, para:

- **Responder al cliente**, reenviar una respuesta, enviar una respuesta común y relacionar tickets: solo
  los miembros del equipo dueño del ticket (regla de oro 1). Un `SUPERVISOR` o `PRODUCT_ADMIN` fuera del
  equipo ve el ticket y no le escribe al cliente.
- **Descartar o restaurar**, cambiar el asunto y omitir la encuesta de satisfacción: solo el equipo dueño.
- **Derivar** y contestar una solicitud de información: el equipo dueño. **Tomar, pedir información,
  devolver, redirigir y resolver** una derivación: el equipo que la tiene. Las notas de una derivación
  son de cualquiera de los dos equipos; un supervisor que solo la lee no las escribe.
- **Cambiar el estado:** además del permiso de trabajar el ticket, deben cumplirse las condiciones de la
  transición del flujo (rol mínimo, solo el asignado, equipos); ningún rol se las salta.
- **Ver el correo de un contacto:** solo los miembros del equipo dueño en ese producto.

El reporte de satisfacción lo ve el rol mínimo que elige cada producto; por defecto, `PRODUCT_ADMIN`.

La bandeja de triaje (tickets sin producto) la ve, clasifica y descarta cualquier agente que pertenezca
al menos a un equipo.

### Administrador de la organización
`tenantAdmin` es una marca del agente, no un rol de producto. Puede: crear productos y renombrarlos;
registrar, invitar, desactivar y reactivar agentes y vincular sus identidades; otorgar y revocar roles de
producto y la propia marca; gestionar proveedores de identidad, claves de API, el registro de empresas,
la casilla de correo por defecto y las de cualquier producto, la conexión con Slack y su canal de triaje,
el cliente de Gmail, la importación desde Zendesk, el motor de búsqueda, la retención de adjuntos y el
contenido en integraciones. **No** ve tickets, contactos ni configuración de trabajo diario si no tiene
además una membresía en el producto (mínimo privilegio y menor exposición de datos personales).

Nadie administra su propia cuenta (ADR-0026): otorgarse o quitarse roles o la marca, desactivarse o
reactivarse se rechaza. El último administrador de la organización no se puede quitar ni desactivar.

### Alta y baja de agentes
- No hay auto-aprovisionamiento: el `Agent` debe existir, estar activo y tener la identidad
  vinculada; de lo contrario el login y el intercambio de token (ADR-0016) se rechazan.
- Baja: deshabilitar la identidad en el proveedor corta el acceso por panel y por intercambio de
  token en como máximo 15 minutos (vigencia del token, ADR-0016). Aun así el `Agent` debe
  desactivarse en Tasuke Desk (se desasignan sus tickets). El acceso por Slack se mapea por
  correo verificado y no depende de ese token: se corta al desactivar el `Agent`.
- Opcional a futuro: el backoffice puede automatizar el alta de agentes mediante la API de
  Tasuke, actuando por intercambio de token como un administrador de la organización.

### Otros actores
- **`CONTACT`** (cliente): abre tickets en el producto de su token, ve los suyos y escribe en ellos; nunca
  cambia prioridad, tema, asunto ni estado.
- **`SERVICE`** (clave de API de un producto): crea tickets con el alcance `tickets:create`; no administra
  nada.
- **`AUTOMATION`** (regla de un producto): sobre los tickets de su producto asigna, cambia prioridad y
  tema, agrega notas de texto y solo toma transiciones sin condiciones de rol, asignado o equipo.
- **`SYSTEM`**: avisos automáticos (por su propio puerto, regla de oro 1) y limpiezas, como desasignar
  los tickets de un agente desactivado.

### Dónde viven los datos
- Roles de producto, marca `tenantAdmin` e identidades vinculadas: agregado `Agent`, contexto
  `identity`.
- Pertenencia a equipos: agregado `Team`, contexto `products`.
- El guard (a través del ensamblador de `ActorRef`) carga ambos desde Tasuke Desk. Un miembro de
  un equipo debe tener una membresía de producto, al menos `AGENT`, en el producto del equipo.

### `ActorRef` de agente
```ts
type ProductRole = 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN';
type AgentActor = {
  type: 'AGENT'; tenantId: TenantId; agentId: string; tenantAdmin: boolean;
  memberships: ReadonlyArray<{ productId: string; role: ProductRole }>;
  teamIds: readonly string[];
};
```
Las políticas usan helpers de dominio puros (`roleIn(actor, productId)`, `hasAtLeast(role, required)`
e `isTenantAdmin(actor)`); detalle en la skill `auth-and-identity`. Las reglas sobre un ticket viven en
`TicketAccessPolicy` y las de derivaciones en `EscalationPolicy`.

## Consecuencias
- El modelo de permisos es pequeño, jerárquico y acotado al producto; no hereda datos del
  backoffice ni de los productos.
- Como nadie se otorga a sí mismo un rol ni la marca (ADR-0026), el mínimo privilegio no depende solo
  de la auditoría; aun así toda concesión o revocación de rol y todo cambio de la marca `tenantAdmin`
  produce una entrada de auditoría inmutable.
- Cada petición carga membresías y equipos del agente; un cambio de rol o de equipo rige de
  inmediato, sin esperar a que expire un token.
- El primer administrador de la organización se crea en el despliegue (semilla de configuración), no por la API.
  > Modificado por [ADR-0052](0052-instalacion-sin-friccion.md): en la instalación propia (modo `single`), sin
  > `BOOTSTRAP_ADMIN_*`, la primera persona lo reclama con un código de un solo uso que la API escribe en su log; nunca
  > por la API sin ese código, y nunca en el modo `hosted`.
- Tasuke Desk gestiona el ciclo de vida de los agentes; el proveedor de identidad solo prueba
  quién es la persona.
- La **lectura** de agentes no es administración: un `PRODUCT_ADMIN` lee los agentes de su producto
  ([ADR-0036](0036-lectura-de-agentes-y-empresas-para-product-admin.md)); todo lo demás sigue siendo de la organización.

## Alternativas consideradas
- **Roles en claims del token externo:** riesgo de escalamiento de privilegios y acoplamiento
  con cada proveedor (descartado en ADR-0011).
- **Sincronizar roles con el backoffice:** acopla Tasuke a un sistema que debe ser un
  consumidor más (ADR-0015, ADR-0016).
- **Rol global único (sin alcance por producto):** más simple, pero un supervisor de un
  producto vería los tickets de todos.
- **Rol "mesa de ayuda" como rol de producto:** duplica lo que ya expresa la pertenencia a un
  equipo y permitiría estados inconsistentes (rol sin equipo).
- **Administrador de la organización con acceso implícito a todos los tickets:** más cómodo para
  soporte, pero amplía la exposición de datos personales sin necesidad.
