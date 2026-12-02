# ADR-0131: Tokens de acceso personal para la API

- Estado: Aceptada (2026-12-02)
- Implementación: Pendiente (en curso)
- Fecha: 2026-12-02
- Modifica a: [ADR-0011](0011-autenticacion.md) (los agentes tienen una segunda credencial además del token de
  agente), [ADR-0017](0017-roles-y-permisos.md) (el administrador de la organización activa los tokens y ve y revoca
  los de todos; un token nunca ejerce la marca `tenantAdmin`), [ADR-0065](0065-desasignar-y-liberar-al-desactivar-un-agente.md)
  (desactivar a un agente también revoca sus tokens)
- Relacionada con: [ADR-0016](0016-api-first-y-consumidores.md) (consumidores de la API y la alternativa descartada
  «una API key para todo»), [ADR-0030](0030-workspace-multi-tenant.md) (§3, el directorio global resuelve la
  organización de una credencial), [ADR-0102](0102-perfil-del-agente.md) (página «Mi perfil»),
  [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) y [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md)
  (el servidor MCP no acepta estos tokens), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (auditoría)

## Contexto

Una clave de API es la credencial de un **servicio** de un producto: el guard la convierte en un actor `SERVICE` con
un solo `productId` y un alcance cerrado (`tickets:create`, `tickets:read`, `analytics:read`), y solo el administrador
de la organización la crea (ADR-0011, ADR-0017, `apps/api/src/shared/kernel/actor-ref.ts`). Sirve para el backend de
un producto, no para una persona.

Un agente que quiere usar la API desde un script o una herramienta propia, sobre todos los productos en los que
trabaja y con sus propios permisos, hoy no tiene cómo hacerlo:

- Una clave de API por producto no alcanza: no sigue a la persona, sus acciones quedan atribuidas al servicio y no
  aplican los roles del agente. ADR-0016 ya descartó «una API key para todo» por esa razón.
- El intercambio de token (`POST /auth/exchange`, ADR-0016) exige que el script obtenga un token del proveedor de
  identidad del agente, y el token de agente que devuelve dura minutos.
- El servidor MCP usa OAuth con una lista cerrada de clientes por organización (ADR-0103 §5, §6): no es una API
  general.

Lo que falta es una credencial de larga duración que identifique al **agente**, no a un producto, y que en cada
llamada tenga exactamente los productos y roles que el agente tiene en ese momento.

## Decisión

### 1. Qué es un token de acceso personal

- Un token de acceso personal (PAT) es una credencial opaca que pertenece a un agente. Quien lo presenta actúa
  **como ese agente**: el guard lo convierte en el mismo `ActorRef` de tipo `AGENT` que produce un token de agente, y
  las políticas de los casos de uso deciden como siempre (regla de oro 9).
- Los productos, los roles y los equipos se cargan de Tasuke **en cada llamada**, nunca del token: si al agente le
  agregan o le quitan un producto, el token lo refleja en la llamada siguiente. Así un solo token sirve para todos los
  productos a los que el agente está asignado.
- **Nunca ejerce la administración de la organización.** El `ActorRef` de un PAT lleva `tenantAdmin: false` aunque el
  agente sea administrador: con un PAT no se gestionan claves de API, agentes, proveedores de identidad ni nada de lo
  que ADR-0017 reserva al administrador. Sí conserva los roles de producto del agente (un `PRODUCT_ADMIN` administra su
  producto).
- El `ActorRef` del agente indica que llegó con un PAT (un campo opcional), para que las políticas que lo necesiten
  lo rechacen (punto 5).
- **Razón:** la persona que usa el token es la responsable de lo que hace, y sus permisos son los del panel, sin
  copiarlos ni duplicarlos. Quitar la marca de administrador limita el daño de un token filtrado: no puede tomar la
  organización.

### 2. Formato, almacenamiento y presentación

- Formato `tsp_<prefijo>_<secreto>` *(propuesto)*: un prefijo distinto del de las claves de API (`tsk_`), para que el
  guard y los escáneres de secretos los distingan. El prefijo (16 caracteres hexadecimales) se guarda en claro y sirve
  para mostrarlo y buscarlo; el secreto (256 bits del generador del sistema) se guarda **solo como hash** y se compara
  en tiempo constante, igual que una clave de API (regla de oro 10).
- El texto completo se muestra **una sola vez**, en la respuesta de la creación (`Cache-Control: no-store`). No está
  en ninguna lista, evento, registro de auditoría ni línea de log. Un token perdido se revoca y se crea otro.
- Se presenta en `Authorization: Bearer tsp_...`. El guard de agentes reconoce el prefijo y lo verifica como PAT; un
  token de agente (JWT) sigue su camino de siempre. Un token de cliente o una clave de API nunca se aceptan como PAT
  ni al revés (regla de oro 10).
- Una llamada que trae el encabezado `Origin` se rechaza aunque el token sea válido, como con las claves de API: un
  navegador lo envía, y un PAT en un navegador es un token filtrado.
- El directorio global conoce la organización de un PAT por el hash de su secreto (ADR-0030 §3), como con las claves
  de API: la organización nunca sale del texto del token. Un PAT de una organización suspendida responde el 401
  genérico, como una clave de API.
- **Razón:** reusa el diseño ya probado de las claves de API (opaco, hasheado, visible una vez) para una credencial
  que puede no vencer.

### 3. Vencimiento

- El vencimiento es **opcional**. Al crearlo, el agente elige 30, 90 o 365 días, o «sin vencimiento»; la opción por
  defecto es 90 días. El panel avisa que un token sin vencimiento vale hasta que alguien lo revoque.
- Un token vencido responde como uno que no existe (el 401 genérico) y deja de aparecer como activo en las listas.
- Un token no se edita: rotar es crear el nuevo, mover el uso y revocar el viejo.

### 4. Quién los crea y quién los controla

- **Interruptor de la organización:** el administrador de la organización activa los PAT en la configuración de la
  organización. Están **apagados por defecto**. Con el interruptor apagado no se crean tokens y **ningún** PAT
  autentica; los que no estaban revocados ni vencidos vuelven a funcionar si se enciende otra vez.
- **El agente:** con el interruptor encendido, cada agente activo crea, lista y revoca **sus** PAT en «Mi perfil»
  (ADR-0102), en una sección «Tokens de acceso personal». Cada fila muestra el nombre que le puso, el prefijo, cuándo
  se creó, cuándo vence y su último uso.
- **El administrador de la organización:** ve los PAT de todos los agentes (agente, nombre, prefijo, creación,
  vencimiento, último uso) y revoca cualquiera. Nunca ve un secreto.
- **Límite:** hasta 10 PAT activos por agente *(propuesto)*.
- **Revocar** corta la llamada siguiente. Es idempotente: revocar un token revocado no escribe nada. El token
  revocado queda en la lista con el instante en que se revocó.

### 5. Lo que un PAT no puede hacer

- No crea, lista ni revoca PAT, ni autoriza o revoca IAs conectadas (ADR-0103 §7): un token filtrado no puede
  fabricar otro token, quizá sin vencimiento, ni darle acceso a otra IA. Eso se hace solo desde el panel.
- No vincula ni desvincula cuentas de acceso en «Mi perfil» (ADR-0102 §4.4 y §4.5), tampoco empieza el flujo de
  vincular: quien tenga un token filtrado no puede sumar su propia cuenta al agente, con lo que conservaría el acceso
  después de que se revoque el token, ni dejar al agente sin sus cuentas. El resto del perfil (imagen, preferencias)
  sí se usa con un PAT.
- No sirve en el servidor MCP (`/v1/mcp`): el MCP sigue exigiendo su OAuth y su lista de clientes, y lo que cada
  cliente recibe se sigue decidiendo por cliente (ADR-0103 §5, §6; ADR-0104; reglas de oro 2 y 7).
- No sirve en las rutas de la sesión del panel (`/auth/*`, ADR-0040).

### 6. Desactivación del agente

- Desactivar a un agente **revoca** todos sus PAT, en la misma unidad de trabajo que el resto de ADR-0065. Si lo
  reactivan, tiene que crear tokens nuevos: un token sin vencimiento de alguien que se fue no revive solo.
- Mientras tanto, como el agente se carga en cada llamada, un PAT de un agente inactivo ya falla con el 401 genérico.

### 7. Auditoría, último uso y registros

- Crear y revocar emiten eventos (`identity.personal-access-token-created`, `identity.personal-access-token-revoked`)
  con ids y hechos: el token, el agente dueño y quién actuó (el agente, el administrador o quien desactivó al agente);
  el de creación lleva además el vencimiento. Nunca el secreto ni su hash (ADR-0021).
- Lo que el agente hace con un PAT se audita como cualquier acción del agente: el actor es el agente.
- El último uso se guarda como mucho una vez por minuto por token, igual que en las claves de API.
- Los logs nombran el token por su id, nunca por su texto, y un rechazo lleva un motivo constante.

### 8. Contrato de la API y del SDK *(propuesto)*

- `POST /v1/me/personal-access-tokens` (nombre y vencimiento) responde 201 con el id y el texto del token, una sola
  vez. `GET /v1/me/personal-access-tokens` y `POST /v1/me/personal-access-tokens/:id/revocation`.
- `GET /v1/personal-access-tokens` y `POST /v1/personal-access-tokens/:id/revocation` para el administrador de la
  organización.
- El interruptor se lee y se cambia con la configuración de la organización.
- Los errores siguen Problem Details (RFC 9457); los esquemas van en `@tasuke/contracts` y el SDK se regenera.

## Consecuencias

- Un agente usa la API desde scripts y herramientas propias, en todos sus productos, con sus permisos exactos y con
  las acciones atribuidas a él.
- Una credencial de larga duración amplía la superficie de ataque. Lo acotan: el interruptor apagado por defecto, el
  hash, la marca de administrador quitada, la carga del agente en cada llamada, la revocación por el agente o por el
  administrador, y la revocación al desactivar.
- Un PAT sin vencimiento puede quedar olvidado en un script: el último uso visible para el agente y para el
  administrador es la forma de detectarlo.
- El guard de agentes aprende un segundo formato de credencial, y el `ActorRef` de agente gana un campo opcional.
- El módulo de identidad suma un agregado, un repositorio con su contrato de pruebas y una colección
  (`personal_access_tokens` *(propuesta)*), y el directorio global indexa también los hashes de los PAT.

## Fuera de alcance

- PAT en el servidor MCP: si hiciera falta, necesita su propio ADR que decida qué contenido recibe un cliente sin
  registrar.
- Alcances por token (solo lectura, por producto): un PAT tiene los permisos del agente sin administración.
- Tokens para servicios: siguen siendo las claves de API de un producto.

## Alternativas consideradas

- **Claves de API para varios productos:** un `SERVICE` con varios `productId`. Las acciones seguirían atribuidas a un
  servicio, sin los roles de una persona, que es lo que ADR-0016 descartó.
- **Que un `PRODUCT_ADMIN` cree claves de API de sus productos:** no resuelve el uso en varios productos, y la clave
  sigue funcionando cuando su creador deja el producto.
- **PAT con todos los poderes del agente, administración incluida:** más simple, pero un token filtrado de un
  administrador compromete toda la organización.
- **Alcance elegible (solo lectura o lectura y escritura):** menor privilegio, pero obliga a clasificar cada ruta.
  Queda para un ADR posterior si hace falta.
- **Vencimiento obligatorio:** más seguro, pero obliga a rotar también en integraciones estables. Se eligió opcional
  con 90 días por defecto.
- **Suspender en vez de revocar al desactivar al agente:** reviviría tokens olvidados al reactivarlo.

## Preguntas abiertas

Ninguna. Las decisiones de producto se tomaron el 2026-12-02: alcance como el agente sin administración, vencimiento
opcional, interruptor de la organización apagado por defecto, solo la API REST y revocación al desactivar.
