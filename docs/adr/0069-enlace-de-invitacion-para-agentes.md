# ADR-0069: Enlace de invitación para vincular la identidad de un agente

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto (decisión de producto del 2026-10-19, punto por punto)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0026](0026-sin-autoadministracion-de-roles.md)
  (nadie se otorga permisos), [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (§3, el flujo de código;
  §6, la unicidad de la identidad; §11, la administración; §13, el alta automática),
  [ADR-0047](0047-cuentas-personales-de-google.md) (el tipo `GOOGLE` no admite alta automática),
  [ADR-0052](0052-instalacion-sin-friccion.md) (§4, el código de configuración de un solo uso)
- Fecha: 2026-10-19

## Contexto
Un proveedor `GOOGLE` (cuentas personales) no admite alta automática (ADR-0047, aclaración F60): cualquiera puede abrir
una cuenta de Google con una dirección corporativa y conservarla verificada después de irse, así que el correo no prueba
nada y un administrador tiene que decidir quién entra. Hoy esa decisión se toma vinculando a mano la identidad de cada
agente:

1. El administrador crea el agente (`POST /v1/agents`, `RegisterAgent`).
2. Consigue el identificador (`sub`) de la cuenta de Google de la persona: la persona entra en OAuth Playground, pide
   `userinfo` y le pasa el valor.
3. Lo escribe en el diálogo «Vincular identidad» del panel, que llama a `POST /v1/agents/:id/identities`
   (`LinkAgentIdentity`, acción `LINK_IDENTITY` de `AgentAdministrationPolicy`).

El paso 2 es técnico, lento y propenso a errores, y bloquea el piloto en staging: cada agente nuevo necesita una sesión
de soporte para obtener su `sub`.

Lo que ya existe y este ADR reutiliza:

- El flujo de código (ADR-0046 §3): `StartOidcSignIn` guarda un `SignInAttempt` de un solo uso en
  `agent_sign_in_attempts` (digests del `state` y del `nonce`, verificador PKCE sellado, 600 segundos) y
  `CompleteOidcSignIn` lo consume al volver el navegador, verifica el ID token y pide a `AgentOfIdentity` el agente.
- El código de configuración (ADR-0052 §4): llega en `setupCode` a `POST /v1/auth/oidc/authorizations`
  (frenado por `SetupCodeAddressGuard`: 10 intentos por dirección cada 15 minutos), solo se guarda su SHA-256
  (`installation_setup_codes`, índice TTL), el intento lleva `setupCodeHash` y `claimingAgentOf` desvía la vuelta a
  `ClaimInstallation`, que en una sola unidad de trabajo quema el código y vincula la identidad; un rechazo lo devuelve.
- La unicidad: una identidad (proveedor y sujeto) pertenece a un solo agente de la organización (ADR-0046 §6, índice
  único `{ tenantId, identities.provider, identities.subject }` de `agents`); `Agent.linkIdentity` emite
  `identity.identity-linked` con el slug del proveedor y nunca el sujeto.

## Decisión
El administrador crea el agente y Tasuke emite un **enlace de invitación** de un solo uso y de vida corta. La persona lo
abre, entra con el proveedor indicado y, al volver, Tasuke vincula la identidad verificada (el `sub` del ID token) a ese
agente y abre su sesión. Es una vinculación diferida: el administrador decide **a qué agente** se vincula y la cuenta la
prueba el proveedor, nunca un correo. Los nombres marcados *(propuesto)* todavía no existen en el código.

### 1. Quién invita
- La misma regla que `LINK_IDENTITY`: solo `TENANT_ADMIN`, decidido en `AgentAdministrationPolicy` (regla de oro 9), con
  una acción nueva `INVITE_IDENTITY` *(propuesto)* que no entra en `NO_SELF_ACTIONS`, igual que `LINK_IDENTITY`: emitir
  una invitación no da más poder que vincular un `sub` a mano, que el administrador ya puede hacer.
- Un `PRODUCT_ADMIN` no invita: hoy tampoco crea agentes, vincula identidades ni da roles (ADR-0017). Dejarlo invitar
  solo a agentes sin roles abriría una escalada: el administrador de un producto podría canjear con su propia cuenta la
  invitación de un agente creado para otro producto antes de que reciba su rol, o la de un agente al que le quitaron
  todos sus roles. Acotarlo a sus productos y al primer ingreso lo reduciría a reenviar invitaciones. Que un
  `PRODUCT_ADMIN` administre la gente de su producto (crear agentes, dar roles, invitar) queda para un ADR propio que lo
  resuelva entero.

### 2. Para qué proveedor
- El administrador elige al emitirla un proveedor **usable del flujo de código** de la organización (`GOOGLE`,
  `GOOGLE_WORKSPACE` u `OIDC`; nunca `BRIDGE`, que no tiene flujo de código). La invitación queda atada a ese proveedor y
  la vuelta con otro se rechaza.
- El piloto solo lo necesita para `GOOGLE`, pero sirve igual para cualquier proveedor sin alta automática o con un
  dominio fuera de la lista de JIT, y no cuesta más.

### 3. El enlace y su secreto
- Un valor aleatorio de al menos 256 bits en base64url (como `SignInSecrets.random`). Se guarda **solo su SHA-256**, como
  el código de configuración y las claves de API; el valor en claro se muestra una sola vez al emitirlo y nunca se
  registra en logs, eventos ni respuestas posteriores.
- Colección nueva `agent_invitations` *(propuesto)*: `_id` = SHA-256 del valor, `tenantId`, `agentId`, `providerId`,
  `issuedBy` (id del agente que la emitió), `createdAt`, `expiresAt`. Índice TTL sobre `expiresAt` e índice único
  `{ tenantId, agentId }`: **una sola invitación viva por agente**.
- Forma del enlace: `<origen del panel>/invitation?provider=<slug>#<valor>`. El valor va en el fragmento: el navegador no lo
  envía en la petición de la página ni en el `Referer`, así no queda en logs de acceso ni de proxies. El slug del proveedor
  al que está atada (§2) va en la consulta: no es secreto y le evita a la página buscarlo antes de iniciar el ingreso.

### 4. Vigencia y un solo uso
- Vence a las **72 horas** de emitida: la entrega es manual y la persona puede abrirla al día hábil siguiente o después
  de un fin de semana. El código de configuración usa 24 horas porque lo lee quien instala, en el momento.
- Se quema en la **misma unidad de trabajo** que vincula la identidad. Un ingreso que falla antes (proveedor caído, ID
  token inválido, rechazo del §7) no la gasta: la unidad de trabajo vuelve atrás, como en `ClaimInstallation`.

### 5. Reemitir y revocar
- Emitir una invitación nueva para el agente **reemplaza** a la anterior, que deja de servir en el acto (índice único del
  §3). Así «reenviar» es simplemente emitir otra.
- El administrador puede revocar la invitación viva sin emitir otra.
- Vincular una identidad a mano o desactivar el agente borra su invitación viva. Reactivarlo no la revive.

### 6. Cómo llega a la vuelta del proveedor (enlace con `state`)
- La página `/invitation` del panel lee el fragmento y el proveedor de la consulta, quita el fragmento de la barra de
  direcciones y los envía por POST a una ruta del BFF, que llama a
  `POST /v1/auth/oidc/authorizations` con un campo nuevo `invitation` *(propuesto)*, igual que hoy `setupCode`. El panel
  guarda el `state` en la misma cookie sellada de cualquier ingreso (`oidcStateSession`).
- `StartOidcSignIn` comprueba que la invitación exista, no haya vencido, sea del proveedor pedido y que su agente siga
  activo, y guarda su digest en el `SignInAttempt` (campo nuevo `invitationHash` *(propuesto)*, opcional, como
  `setupCodeHash`). Una invitación inválida recibe el 401 genérico de cualquier ingreso fallido. Un ingreso no puede traer
  a la vez `setupCode` e `invitation` (422).
- La vuelta usa el callback de siempre (`/auth/oidc/callback` → `POST /v1/auth/oidc/sessions`). `CompleteOidcSignIn` pasa
  `invitationHash` a `AgentOfIdentity`, y un combinador `invitingAgentOf` *(propuesto)*, análogo a `claimingAgentOf`,
  desvía esa vuelta al caso de uso `RedeemAgentInvitation` *(propuesto)*.
- El vínculo con la invitación lo da el intento consumido una sola vez, no el navegador: el valor de la invitación no
  vuelve a viajar después del inicio.

### 7. Canje
`RedeemAgentInvitation`, en una unidad de trabajo, con la identidad ya verificada por `CompleteOidcSignIn`:

- Consume la invitación de forma atómica (de dos canjes con el mismo valor gana uno) y carga su agente.
- **Agente desactivado:** se rechaza; nunca se reactiva por un ingreso (ADR-0046 §13).
- **La identidad ya es de otro agente de la organización:** se rechaza (`IdentityAlreadyLinkedError` al guardar, por el
  índice único) y la invitación sigue viva, para que la persona entre con otra cuenta. El panel dice «Esta cuenta ya está
  vinculada a otro agente» *(texto propuesto)*: quien tiene una invitación válida ya es alguien a quien el administrador
  eligió, y el aviso le evita un callejón sin salida.
- **La identidad ya es de este mismo agente:** no es un error; la invitación se quema y la persona entra.
- **El agente ya tiene otras identidades:** se agrega una más, como hace hoy `LinkAgentIdentity` (un agente puede tener
  varias, por ejemplo al cambiar de proveedor).
- Todo lo demás vale como siempre: el límite de ingresos por identidad (`identityLimiter`), la sesión del panel
  (`AgentSessionOpener`, ADR-0040) y los roles y equipos, que vienen de Tasuke y no del token (regla de oro 9). La
  invitación no da roles: el agente entra con los que el administrador ya le dio.
- El sistema registra el canje (`actor: { type: 'SYSTEM', reason: 'agent-invitation' }` *(propuesto)*, como
  `installation-setup`); el evento lleva el id de quien emitió la invitación.

### 8. Límites
- El inicio con `invitation` gasta una unidad del límite por dirección (IPv6 por /64), acierte o no, con un guard como
  `SetupCodeAddressGuard` y los mismos valores (10 cada 15 minutos). Con 256 bits adivinar no es viable; el límite frena
  el abuso de la ruta.
- Emitir no necesita un límite propio: solo lo hace un administrador autenticado y cada emisión reemplaza a la anterior.

### 9. Auditoría y datos personales
- Eventos nuevos *(propuestos)*: `identity.agent-invitation-issued` (`agentId`, `invitationId`, slug del proveedor,
  `expiresAt`), `identity.agent-invitation-revoked` (`agentId`, `invitationId`, motivo: `REVOKED`, `REPLACED`,
  `IDENTITY_LINKED`, `AGENT_DEACTIVATED`) e `identity.agent-invitation-redeemed` (`agentId`, `invitationId`, slug del
  proveedor, `issuedBy`). El vínculo emite además el `identity.identity-linked` de siempre.
- `invitationId` es un id propio, no el digest. Ningún evento ni log lleva el valor, el `sub`, el correo ni el nombre
  (regla de oro 7). Los rechazos van al log como `agent_invitation_refused provider=<slug> outcome=<motivo>`.

### 10. Entrega
- Primera versión: el panel muestra el enlace **una sola vez**, con un botón para copiarlo y su vencimiento, desde la
  fila del agente en la tabla de agentes (el panel no tiene una página de detalle del agente): acción «Invitar a vincular
  su cuenta», junto a «Vincular identidad», que se mantiene. Perdido el enlace, se emite otro. La fila muestra si hay una
  invitación viva y cuándo vence, y permite revocarla.
- Enviarlo por correo queda para después: necesita un canal de avisos internos y una dirección de confianza del agente.

### 11. API y SDK
Rutas nuevas *(propuestas)* bajo el recurso del agente, documentadas en OpenAPI y regeneradas en `@tasuke/sdk`:
`POST /v1/agents/:id/invitations` (201 con el enlace y `expiresAt`; 409 si el agente está desactivado; 422 si el
proveedor no es usable o no es del flujo de código) y `DELETE /v1/agents/:id/invitations` (204). La lectura del agente
indica si tiene una invitación viva y cuándo vence, nunca el valor.

### 12. Datos de staging
Staging tiene datos del piloto desde el 2026-10-19. La propuesta no cambia la forma de ningún documento existente:
`agent_invitations` es nueva (Mongoose crea sus índices al conectar, `autoIndex`) y `invitationHash` es un campo
opcional de `agent_sign_in_attempts`, cuyos documentos duran 10 minutos. No hace falta una migración de datos. Si la
implementación necesitara cambiar `agents` u otra colección con datos, lleva su migración hacia adelante en el registro
de `apps/api/src/shared/infrastructure/migrations` en la misma entrega.

## Fuera de alcance
- Que un `PRODUCT_ADMIN` administre la gente de su producto (crear agentes, dar roles, invitar): un ADR propio (§1).
- Desvincular una identidad de un agente: no hay caso de uso ni ruta (ver Consecuencias).
- Enviar la invitación por correo desde Tasuke (§10).

## Consecuencias
- Dar de alta a un agente con Google personal pasa a ser: crearlo, copiar el enlace y mandarlo. Nadie busca un `sub`.
- Quien obtenga el enlace antes que la persona entra como ese agente, con sus roles. Lo acotan la vigencia, el uso único,
  el reemplazo al reemitir y la revocación; el administrador elige por dónde lo envía.
- `StartOidcSignIn`, `SignInAttempt` y `CompleteOidcSignIn` suman un caso más junto al código de configuración, con la
  misma forma.
- «Vincular identidad» con un `sub` escrito a mano se mantiene para casos de soporte y para el proveedor puente.
- Hoy no existe un caso de uso ni una ruta para **desvincular** una identidad (solo `Agent.unlinkIdentity` en el dominio):
  reemplazar la cuenta de Google de una persona agrega otra identidad y deja la anterior. Quitarla queda fuera de este ADR.

## Alternativas descartadas
- **Solicitudes de ingreso pendientes aprobadas por un administrador.** Quien entra con una identidad sin agente queda en
  una cola y un administrador la aprueba. Cualquiera con una cuenta de Google puede llenar la cola, y para decidir a
  quién aprueba el administrador solo vería el correo y el nombre del token, que ADR-0047 declara no confiables en
  `GOOGLE`: es el mismo problema que el alta automática, con un clic en medio.
- **Seguir con el `sub` a mano.** No necesita código, pero exige herramientas técnicas a cada persona y bloquea el piloto.
- **Vincular por correo verificado.** ADR-0047 lo descarta en `GOOGLE`: el correo no prueba pertenecer a la organización.
- **Invitación sin agente previo, que lo crea al canjearse.** Ahorra un paso, pero el agente nacería con el nombre y el
  correo del token y el administrador perdería el momento de decidir quién es antes de darle roles.
