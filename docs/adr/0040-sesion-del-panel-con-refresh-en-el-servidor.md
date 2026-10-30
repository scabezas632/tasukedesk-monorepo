# ADR-0040: Sesión del panel en el servidor, con refresh token rotativo

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-08
- Modificación 2026-10-08 (segunda): ver la nota al final (el sucesor de un refresh token se deriva de un secreto del servidor, de modo que repetir un refresco dentro de la gracia devuelve el mismo par)
- Modificada por: [ADR-0046](0046-proveedores-de-identidad-por-organizacion.md) (el refresco también comprueba que el proveedor de la sesión siga habilitado; deshabilitarlo revoca sus sesiones)
- Modifica a: [ADR-0016](0016-api-first-y-consumidores.md) («el token emitido dura 15 minutos y no incluye refresh: el backoffice vuelve a intercambiar»)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (los roles se leen de Tasuke en cada petición), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y auditoría con ids), [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (el panel es el espacio de trabajo completo)

## Contexto
[ADR-0016](0016-api-first-y-consumidores.md) decidió que el token de agente dura 15 minutos y no tiene refresh: quien lo usa vuelve a intercambiar el token de la persona en
su proveedor. Eso es razonable para un backoffice que ya tiene al usuario delante, pero no para el BFF del panel. El proveedor de identidad inicial es el puente con los
usuarios de los productos, y su token es de **un solo uso** (`jti`) y de **60 segundos** como máximo: el BFF solo puede intercambiarlo al iniciar la sesión y no tiene con qué
repetirlo. Sin refresh, un agente tendría que iniciar sesión de nuevo cada 15 minutos en el panel, que desde ADR-0037 es el espacio de trabajo completo.

## Decisión

### 1. Rutas nuevas, solo para servidores
`POST /v1/auth/exchange` **no cambia** (los backoffices siguen igual). Se añaden tres rutas, para el BFF del panel y nunca para un navegador:

| Ruta | Cuerpo | Respuesta |
|---|---|---|
| `POST /v1/auth/sessions` | `{ subjectToken }`, el mismo del intercambio | 201 `{ accessToken, tokenType, expiresIn, refreshToken, sessionExpiresAt }` |
| `POST /v1/auth/sessions/refresh` | `{ refreshToken }` | 200, la misma forma, con un token de acceso **y** un refresh token nuevos |
| `POST /v1/auth/sessions/revocation` | `{ refreshToken }` | 204 |

Los nombres son los del resto de la API: `sessions` es el recurso que se crea (201, como `POST /v1/api-keys`); `refresh` es una operación sobre la sesión que no crea otro recurso
(200); `revocation` sigue a `POST /v1/api-keys/:id/revocation`. No llevan el id de la sesión en la ruta: quien presenta el refresh token ya la identifica, y un id sin el
token no sirve para nada. La respuesta de la apertura es 201, no 200 como la del intercambio, porque crea una sesión. `sessionExpiresAt` es lo más tarde que dura la sesión;
el token de acceso del último refresco puede sobrevivirla hasta sus 15 minutos.

### 2. El refresh token
Opaco, 256 bits del CSPRNG, en base64url con prefijo reconocible: `tsr_<secreto>` (`tsr`: *tasuke session refresh*; el prefijo permite a un escáner de secretos encontrarlo, como `tsk_` en las API keys).
Se guarda **solo su hash SHA-256**, en la colección `agent_sessions` (mismas razones que las API keys: el secreto tiene 256 bits al azar, así que un hash rápido basta y uno lento solo
sería un blanco de agotamiento de CPU). El secreto vive únicamente en la sesión cifrada `httpOnly` del BFF; el navegador no lo ve. Nunca está en un log, un evento, la auditoría ni un span.

Cada sesión (agregado `AgentSession`) guarda: id, agente, la identidad (proveedor y sujeto) con la que se abrió, creación, vencimiento absoluto, vencimiento por inactividad, hash
del token vigente, hashes de los retirados (los últimos 100), cuándo se rotó por última vez y, si terminó antes de tiempo, cuándo y por qué. El tiempo sale del `Clock` inyectado.

### 3. Rotación y detección de robo
Cada refresco emite un refresh token nuevo y retira el presentado, en una sola escritura condicionada por la versión de la sesión: de dos refrescos simultáneos con el mismo
token solo uno gana; el otro relee y encuentra su token recién retirado.

Presentar un token **retirado** revoca la sesión entera (motivo `REUSE_DETECTED`): o lo tiene otra persona o hay un fallo, y en ambos casos lo seguro es obligar a iniciar sesión de nuevo.
**Excepción, la ventana de gracia de 30 segundos** (redacción vigente tras la segunda modificación del final): el token retirado **inmediatamente anterior** al vigente, y solo ese, presentado dentro de los
30 segundos siguientes a su rotación, no es robo sino la repetición de un refresco: se responde con **el mismo** sucesor y un access token nuevo, y la sesión no cambia. Cualquier otro token retirado, o ese mismo fuera
de la ventana, revoca la sesión. Los hashes retirados se recuerdan hasta 100 por sesión; uno más antiguo ya no es reconocido y se trata como desconocido (401, sin revocar).

### 4. Vencimientos
- **Absoluto:** `AGENT_SESSION_MAX_SECONDS` desde la apertura, 36000 (10 horas) por defecto. Ningún refresco lo alarga.
- **Por inactividad:** `AGENT_SESSION_IDLE_SECONDS` desde el último refresco, 7200 (2 horas) por defecto.
- Ambos entre 900 segundos (la vida de un token de acceso) y 30 días; un valor fuera de rango impide arrancar y el error nombra solo la variable.
- Un vencimiento es un estado, no un evento: se comprueba al presentar el token (401) y el documento se elimina solo, siete días después del vencimiento absoluto (índice TTL).

### 5. Cada refresco vuelve a mirar al agente
El refresh comprueba que el agente siga **activo** y que **siga teniendo vinculada la identidad** (proveedor y sujeto) con la que se abrió la sesión. Si no, la sesión se revoca
(motivo `AGENT_UNAVAILABLE`) y la llamada responde 401. Los roles se leen de nuevo al emitir el token de acceso (el token nombra solo al agente, regla de oro 9). Desactivar a un
agente revoca todas sus sesiones en la misma transacción (motivo `AGENT_DEACTIVATED`); la comprobación del refresco lo cubriría igual.

### 6. Límites
- **Apertura:** exactamente los del intercambio: el presupuesto de la identidad verificada (`EXCHANGE_RATE_LIMIT_IDENTITY*`, compartido con el intercambio) y el freno por dirección (`EXCHANGE_RATE_LIMIT_ADDRESS*`), que se devuelve al abrir una sesión.
- **Refresco y revocación:** el mismo freno por dirección, que gasta una unidad por intento antes de validar el cuerpo. Un refresco correcto la devuelve; una revocación no (no se puede distinguir un token desconocido de uno conocido, y no debe poderse). Además, el refresco tiene un
  presupuesto **por sesión**, que se cuenta una vez hallada la sesión por su token: `AGENT_SESSION_REFRESH_LIMIT` por `AGENT_SESSION_REFRESH_WINDOW_SECONDS` (10 por 60 s por defecto; una sesión refresca cada ~14 minutos, así que sobra para reintentos y no para un bucle). 429 con `Retry-After`. Los contadores son por proceso, como los del intercambio.

### 7. Errores y privacidad
- Todo refresco rechazado (token mal formado, desconocido, retirado, vencido, revocado, agente inactivo) es el **mismo** 401 `AUTHENTICATION_FAILED` con el mismo texto: no se dice cuál fue. La razón va al log como constante (`session_refresh_failed reason=...`), nunca el token, el sujeto ni la sesión.
- La revocación es idempotente y muda como pide RFC 7009: 204 también para un token desconocido o de una sesión terminada. Acepta el token vigente o uno retirado (un BFF que perdió la respuesta de su último refresco aún tiene el anterior).
- Un token de cliente, una API key o un token de acceso no abren sesión ni refrescan: no son un token del proveedor ni un refresh token, y el 401 es el mismo.
- Donde no hay proveedor ni clave de firma, abrir y refrescar es 404 (la función no existe), como el intercambio.

### 8. Auditoría
Se registran el **inicio** (`identity.agent-session-started`: `sessionId`, `agentId`, `provider`) y el **fin anticipado** (`identity.agent-session-revoked`: `sessionId`, `agentId` y `reason`: `LOGOUT`, `AGENT_DEACTIVATED`, `REUSE_DETECTED` o `AGENT_UNAVAILABLE`).
**No** se audita cada refresco ni el vencimiento (un refresco ocurre cada pocos minutos por agente y no cambia quién tiene acceso). Los contratos de los eventos son estrictos: ningún token, hash, sujeto ni dirección cabe en ellos.

## Consecuencias
- Un agente inicia sesión una vez por jornada, no cada 15 minutos.
- **Baja de personal.** Deshabilitar solo la identidad en el proveedor ya **no corta** el acceso al panel en 15 minutos: el refresco no consulta al proveedor, solo comprueba que el agente siga activo y con la identidad vinculada en Tasuke, y la sesión puede durar hasta 10 horas. Lo que corta el acceso es **desactivar al agente** en Tasuke, que revoca sus sesiones al instante; por eso, y por Slack, la desactivación sigue siendo obligatoria en la baja. Desvincular la identidad también corta, en el siguiente refresco (hasta 15 minutos), pero deja viva la sesión durante ese lapso.
- Un refresh token robado sirve hasta su siguiente uso legítimo, momento en que uno de los dos fallará y la sesión se revocará.
- Los límites por proceso admiten N veces su valor con N réplicas (decisión de despliegue, como en el intercambio).
- Las variables nuevas son opcionales y con valores por defecto: `AGENT_SESSION_MAX_SECONDS`, `AGENT_SESSION_IDLE_SECONDS`, `AGENT_SESSION_REFRESH_LIMIT`, `AGENT_SESSION_REFRESH_WINDOW_SECONDS`.
- El BFF debe guardar el refresh token solo en su sesión cifrada, serializar los refrescos de una misma sesión (uno a la vez) y reemplazar el token en la sesión con la respuesta de cada refresco.

## Modificación 2026-10-08 (segunda): el sucesor de un refresh token es determinista
**Qué falló.** La respuesta de un refresco puede perderse (un tiempo de espera, una conexión caída, la caída del BFF, un fallo posterior al guardado), y el BFF solo conserva el token que acaba de usar. Reintentarlo
dentro de los 30 segundos recibía 401 y, pasados los 30 s, revocaba la sesión como `REUSE_DETECTED`. La primera corrección (la mañana de ese día) aceptaba **una vez más** el token recién retirado y lo **rotaba de nuevo**.
Una revisión demostró una carrera: el BFF vence por tiempo con T0 y reintenta de inmediato; el reintento rota T0→T1 primero (el BFF guarda T1); el original, que sigue ejecutándose, pierde la comprobación de versión,
relee, encuentra T0 «retirado hace un momento» y rota otra vez T0→T2 retirando T1; nadie recibe T2 y el siguiente refresco con T1 es reutilización: sesión revocada y una falsa auditoría de robo.

**Decisión del usuario (2026-10-08).** El refresco es **idempotente** con un sucesor **determinista**, sin guardar el token en claro ni cifrado. El sucesor del token de hash `H` en la sesión `S` es
`tsr_` + base64url(HMAC-SHA256(secreto, «tasuke-session-successor-v1» ‖ NUL ‖ `S` ‖ NUL ‖ `H`)); el primer token de la sesión sigue siendo aleatorio. El secreto es una variable nueva, `AGENT_SESSION_TOKEN_SECRET` (al menos 32 bytes
aleatorios, en hexadecimal o base64url): es obligatoria donde se sirven sesiones (hay un proveedor configurado) y el arranque falla nombrando solo la variable si falta o es corta.
- Presentar el token **vigente** rota como siempre: el vigente pasa a ser el hash del sucesor derivado y el presentado queda retirado (con `rotatedAt`).
- Presentar el **inmediatamente anterior** dentro de los 30 s: se **vuelve a derivar el mismo** sucesor y se devuelve con un access token nuevo; **no cambia nada en la sesión** (ni segunda rotación, ni nada retirado, ni guardado).
  Dos peticiones con T0 (la original y el reintento, en cualquier orden, también por la relectura tras un conflicto de versión) reciben las dos T1. Nunca se bifurca la cadena.
- Fuera de la ventana, o un token anterior al último retirado: `REUSE_DETECTED`, se revoca la sesión, como antes. Se deja de «rotar otra vez y retirar al sucesor pendiente».

**Compromiso.** Quien tenga el token recién retirado es indistinguible, durante 30 s, de un reintento legítimo: recibe el mismo par que el dueño. Es la misma exposición de 30 s de antes, pero ya no hay cadena
bifurcada: es una sola, y el primer uso del sucesor por cualquiera es la siguiente rotación, tras la cual el token anterior es reutilización. La comprobación del agente (activo, con la identidad vinculada) se repite igual en el reintento.

**Rotación del secreto.** Cambiar `AGENT_SESSION_TOKEN_SECRET` no invalida ninguna sesión (los hashes guardados siguen valiendo, y los refresh tokens que el BFF conserva siguen siendo los vigentes). Solo rompe un
reintento que estuviera en vuelo en ese instante: el sucesor derivado con el secreto nuevo ya no coincide con el guardado y esa petición recibe 401 sin revocar nada; el BFF vuelve a iniciar sesión. No hay rotación gradual de claves.

**Implementación.** El guardado sigue condicionado por la versión. De dos refrescos simultáneos con el mismo token gana uno; el otro relee y encuentra su token retirado hace un momento, y responde el mismo par sin
escribir: por eso un 409 por conflicto ya no es esperable (se declara, y el BFF no lo reintenta). Nada posterior al guardado puede convertir una rotación confirmada en un error: devolver la unidad del freno por
dirección es de mejor esfuerzo (si falla se registra `address_brake_refund_failed` y se responde el par). El BFF reintenta **una vez** el refresco ante un error de red o un 5xx, con el mismo token y serializado por
sesión; no lo reintenta ante 401, 409 ni 429, y un retraso mínimo antes del reintento no hace falta. Con dos procesos del BFF refrescando a la vez ambos reciben el mismo par, así que ya no se necesita afinidad por la carrera.
