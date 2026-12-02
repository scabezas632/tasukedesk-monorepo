# ADR-0132: ChatGPT, Cursor y Gemini como clientes MCP

- Estado: Aceptada (2026-12-02)
- Implementación: Parcial (construidos `chatgpt`, `cursor` y `gemini` en `mcpClients`, apagados por defecto, con sus
  permisos de contenido y la revocación de sus grants al deshabilitarlos; las cinco entradas de la lista cerrada del
  punto 2, con los client ids prerregistrados `tasuke-cursor` y `tasuke-gemini-cli` definidos una vez en los contratos
  y servidos en el catálogo de clientes; sus páginas en «Asistentes de IA», con la dirección del MCP y, para Cursor y
  Gemini CLI, el client id y la configuración para copiar; y las filas de OpenAI, Google y Cursor en el registro de
  terceros de [07](../07-requisitos-no-funcionales.md); faltan el spike de staging de cada cliente, que también
  confirma si Cursor o Gemini CLI vuelven por `[::1]` (la regla de loopback no lo acepta), y Gemini Enterprise
  (punto 7))
- Decidida por: el dueño del producto, que la aceptó el 2026-12-02. Ese día preguntó si Tasuke Desk se puede conectar
  con Gemini, Cursor o ChatGPT, pidió la conexión con los tres y resolvió las cinco preguntas abiertas:
  - un solo cliente `gemini` para los clientes de Google (pregunta abierta 1);
  - los agentes remotos de Cursor y de Antigravity quedan fuera (pregunta abierta 2);
  - un cliente que no envía `resource` no se acepta (pregunta abierta 3);
  - la app de Gemini de consumo queda fuera y Gemini Enterprise entra como candidato, a confirmar en el spike (pregunta
    abierta 4);
  - Cursor entra por su CIMD y por un client id prerregistrado desde el principio (pregunta abierta 5).
- Fecha: 2026-12-02
- Modifica a: [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (§5: la lista cerrada gana entradas y un
  segundo tipo de entrada, el client id público prerregistrado, y el loopback deja de ser solo de Claude Code; §6:
  `mcpClients` gana `chatgpt`, `cursor` y `gemini`; §4: si Gemini Enterprise entra, un cliente confidencial en
  `/v1/oauth/token`; «Fuera de alcance»: «otros clientes de IA») y
  [07](../07-requisitos-no-funcionales.md) (registro de terceros que procesan datos, con la implementación)
- Modificada por: [ADR-0133](0133-mcp-remote-como-cliente-mcp-local.md) (aceptada el 2026-12-02: `mcp-remote` usa el
  client id público prerregistrado del punto 3 con su propia entrada, `tasuke-mcp-remote`)
- Relacionada con: [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (los clientes OAuth
  funcionan sin Slack), [ADR-0077](0077-servidor-mcp-de-solo-lectura-para-slackbot.md) (capa de herramientas de solo
  lectura), [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (§7: los cuatro permisos por cliente),
  [ADR-0128](0128-paginacion-y-conteos-en-el-mcp.md) (paginación y conteos),
  [11](../11-oportunidades-y-paridad.md), [12](../12-modelo-de-producto.md)

## Contexto
[ADR-0103](0103-servidor-mcp-para-varios-clientes.md) decidió dos clientes MCP, Slackbot y Claude, y dejó dicho que
habría más clientes de IA después. Para los clientes OAuth decidió una **lista cerrada** de Client ID Metadata Documents
(CIMD), sin registro dinámico (DCR): cada entrada fija el client id, el nombre que muestra el consentimiento y las
redirecciones exactas (§5). Sumar un cliente es sumar una entrada.

El 2026-12-02 el dueño del producto preguntó por ChatGPT, Cursor y Gemini. No todos se registran igual: algunos publican
metadatos de cliente (CIMD) y otros solo hacen DCR o aceptan un client id escrito a mano. Este ADR decide cómo entra cada
uno sin abrir la lista.

### Lo verificado (2026-12-02)
Se consultaron las fuentes el 2026-12-02. Las que no son del dueño del cliente están marcadas *(terceros)*; lo que
ninguna fuente dice queda **sin verificar**.

| Tema | Qué dicen las fuentes | Fuente |
|---|---|---|
| ChatGPT: registro | Prefiere CIMD cuando el servidor de autorización lo anuncia. Si el servidor cumple la identificación del emisor (RFC 9207), usa el client id estable `https://chatgpt.com/oauth/client.json` y la redirección `https://chatgpt.com/connector_platform_oauth_redirect`; si no, formas por conexión: `https://chatgpt.com/oauth/{callback_id}/client.json` y `https://chatgpt.com/connector/oauth/{callback_id}`. DCR sigue admitido, y también los clientes predefinidos | [OpenAI: authentication](https://developers.openai.com/plugins/build/auth.md) |
| ChatGPT: dónde se agrega | «ChatGPT Plugins», el botón de más y «Add custom MCP server» | [OpenAI: MCP](https://developers.openai.com/api/docs/mcp) |
| ChatGPT: planes | Free queda fuera. Plus, Pro, Business, Enterprise y Edu, según fuentes que se contradicen; en Pro, solo herramientas de lectura. **Sin verificar** en OpenAI | [dev.to](https://dev.to/kinzarra/chatgpt-mcp-how-to-add-an-mcp-server-now-that-developer-mode-is-gone-4ia), [fastero](https://fastero.com/blog/chatgpt-mcp) *(terceros)* |
| Antigravity (Google) | MCP remoto por Streamable HTTP. El orden de registro: credenciales manuales, CIMD (app, CLI e IDE 2.6.0 o posterior) y DCR. Client id CIMD `https://antigravity.google/oauth/client-metadata.json`; redirección `https://antigravity.google/oauth-callback`. Envía `resource` (RFC 8707) en el flujo CIMD. Los agentes remotos usan `https://antigravity.google.com/oauth/callback` y exigen un cliente prerregistrado | [Antigravity: MCP](https://antigravity.google/docs/mcp) |
| Gemini CLI | Antigravity CLI lo reemplazó el 2026-06-18 para las cuentas gratuitas y de Google One. OAuth con DCR si el servidor lo admite, o con un `clientId` escrito a mano; `clientSecret` es opcional para clientes públicos. Redirección por defecto `http://localhost:<puerto aleatorio>/oauth/callback`, fija con `redirectUri`. No menciona CIMD; una revisión de su código (2026-10-26) dice que no lo admite y Google cerró el pedido sin planes. `resource`: **sin verificar** | [Gemini CLI: MCP](https://geminicli.com/docs/tools/mcp-server/), [adopción de CIMD](https://gofranz.com/blog/state-of-cimd-adoption/) *(terceros)* |
| App de Gemini: registro | Con DCR, o con un client id y un secreto manuales si el servidor no tiene DCR. Aunque el servidor admita CIMD, la app de Gemini exige un `registration_endpoint`. El servidor debe admitir las redirecciones `https://oauth-redirect.googleusercontent.com/r/*` y `/a/*` (y sus variantes `-sandbox` y `-test`) | [Google: connected apps](https://developers.google.com/connected-apps/mcp/oauth) |
| App de Gemini: en la práctica | Las apps propias se agregan en la web (Settings, Connected Apps, Add a custom app). Las redirecciones son por cuenta de Google, `https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-<id>`, seis en un mismo pedido de DCR, que falla entero si el servidor rechaza una. Se observó un client id CIMD por usuario, `https://accountlinking.google.com/clientidmetadata/user_bound_provider/user_bound_custom-mcp-…`, sin documentar. Los servidores que la admiten aceptan esos prefijos en su DCR (Firecrawl; Pipedrive y COROS lo tienen pedido); sin DCR, un caso con Cloudflare Access funcionó con un cliente creado a mano para cada cuenta de Google. Solo cuentas **personales** (no de trabajo ni de escuela), mayores de 18, en Estados Unidos y en inglés, según la ayuda de Google citada por terceros | [issue #665](https://github.com/bestagentkits/cloud-harness-mcp/issues/665), [Pipedrive](https://devcommunity.pipedrive.com/t/allowlist-google-gemini-oauth-redirect-uri-for-pipedrive-mcp/21034), [Tempreon](https://tempreon.com/guides/add-mcp-server-to-gemini), [adopción de CIMD](https://gofranz.com/blog/state-of-cimd-adoption/) *(terceros)* |
| Gemini Enterprise | El Gemini de las cuentas de trabajo. Un administrador agrega el servidor MCP propio (Apps, Connected Data Stores, New data store, Custom MCP Server) con el client id y el **client secret** de una app OAuth registrada en el proveedor, y la redirección fija `https://vertexaisearch.cloud.google.com/oauth-redirect`. Solo Streamable HTTP, con un certificado de una CA pública y su cadena completa, por IPv4. Si después cada usuario autoriza con su propia cuenta o la conexión es una sola: **sin verificar** | [Gemini Enterprise: data store](https://docs.cloud.google.com/gemini/enterprise/docs/connectors/custom-mcp-server/set-up-custom-mcp-server), [Gemini Enterprise: conexión](https://support.google.com/g/answer/17106276?hl=en) |
| Cursor: documentación | No se pudo leer: el 2026-12-02 `cursor.com/docs/context/mcp` y `cursor.com/docs/mcp` redirigen a `docs.grok.com`. Lo que sigue sale del foro de Cursor (respuestas de su personal) y de terceros | — |
| Cursor: redirección | Desde el 2026-07-08, loopback `http://localhost:8787/callback`, con el puerto fijo (confirmado el 2026-08-28); antes, `cursor://anysphere.cursor-mcp/oauth/callback`. La web y los Cloud Agents usan `https://www.cursor.com/agents/mcp/oauth/callback` | [foro de Cursor](https://forum.cursor.com/t/oauth-redirect-uri-changed-from-cursor-to-http-localhost-for-streamable-http-mcp/165019) |
| Cursor: registro | DCR como cliente público (`token_endpoint_auth_method: none`), sin `application_type` (3.14.27, 2026-08-06). Con un cliente estático, `auth.CLIENT_ID` en `mcp.json`, el secreto es opcional. CIMD no está anunciado («on our radar», 2026-09-22), pero `https://cursor.com/oauth/mcp-client.json` está publicado, con `token_endpoint_auth_method: none` y las redirecciones `http://localhost:8787/callback` y `http://127.0.0.1:8787/callback`. **Sin verificar** si Cursor lo usa. `resource`: **sin verificar** | [foro de Cursor](https://forum.cursor.com/t/cursor-mcp-dcr-still-omits-application-type-and-uses-a-non-rfc-8252-compliant-private-redirect-uri-3-14-27/167608), [Casdoor](https://casdoor.ai/blog/mcp-oauth-redirect-uris/), [adopción de CIMD](https://gofranz.com/blog/state-of-cimd-adoption/) *(terceros)* |
| Datos en cada proveedor | Retención y uso para entrenamiento de los resultados de las herramientas: **sin verificar** para OpenAI, Google y Cursor, como para Anthropic en ADR-0103 | — |

### Lo que hay hoy en el código (verificado en main, 2026-12-02)
- **Lista cerrada:** `apps/api/src/mcp/domain/mcp-oauth-clients.ts` tiene dos entradas, Claude (web y Desktop) y Claude
  Code, las dos con `mcpClient: 'claude'`. El loopback (`http://localhost` o `http://127.0.0.1`, cualquier puerto, el
  camino exacto) se acepta solo en Claude Code. El plan B, `MCP_CLAUDE_CLIENT_ID`, entra a la entrada de Claude web. La
  comparación es exacta y nada se busca en la red.
- **Metadatos:** anuncian `client_id_metadata_document_supported: true`, `token_endpoint_auth_methods_supported:
  ['none']` y `authorization_response_iss_parameter_supported: true`
  (`apps/api/src/mcp/infrastructure/http/oauth-authorization.controller.ts`), y la vuelta al cliente lleva `iss`
  (`apps/api/src/mcp/application/mcp-authorization.ts`). Tasuke cumple RFC 9207, así que ChatGPT usaría sus formas
  estables.
- **`resource` obligatorio:** `/v1/oauth/authorize` falla con `RESOURCE_MISMATCH` si falta o no es el de la
  organización (`mcp-authorization.ts`).
- **Contratos:** `MCP_CLIENT_IDS = ['slackbot', 'claude']` (`packages/contracts/src/mcp.ts`); los grants y los eventos
  aceptan solo `claude` (`packages/contracts/src/mcp-oauth.ts`, `packages/contracts/src/mcp-events.ts`).

## Decisión
**En una línea:** tres clientes nuevos en `mcpClients` (`chatgpt`, `cursor` y `gemini`), cada uno apagado por defecto y
con sus cuatro permisos de ADR-0104 §7. La lista cerrada sigue cerrada y sin DCR, pero admite, además de CIMD, un
client id público prerregistrado, fijo en el código, para los clientes que corren en la máquina del agente y no
publican metadatos. La app de Gemini de consumo y los agentes remotos quedan fuera; Gemini Enterprise entra si el spike
confirma que cada agente autoriza con su propia cuenta. Los nombres marcados *(propuesto)* todavía no existen en el
código.

| Tema | Decisión |
|---|---|
| Clientes | `chatgpt`, `cursor` y `gemini` en `mcpClients`; `gemini` agrupa Antigravity y Gemini CLI (punto 1) |
| Entradas | ChatGPT y Antigravity por CIMD; Cursor por CIMD y por client id prerregistrado; Gemini CLI por client id prerregistrado (punto 2) |
| Client id prerregistrado | Fijo en el código, público, solo con loopback, que el agente copia del panel (punto 3) |
| `resource` | Sigue obligatorio; un cliente que no lo envía queda fuera (punto 4) |
| Fuera | App de Gemini de consumo, Cloud Agents de Cursor y agentes remotos de Antigravity (punto 5) |
| Terceros y red | OpenAI, Google y Cursor entran al registro de terceros; los límites no cambian (punto 6) |
| Gemini Enterprise | Candidato: redirección fija y un cliente confidencial por organización, si el spike confirma el OAuth por agente (punto 7) |

### 1. Tres clientes nuevos en `mcpClients`
- **Decisión:** `mcpClients` *(ADR-0103 §6)* gana tres valores:
  - `chatgpt` *(propuesto)*: ChatGPT, de OpenAI.
  - `cursor` *(propuesto)*: Cursor.
  - `gemini` *(propuesto)*: los clientes de Google, Antigravity (app, CLI e IDE), Gemini CLI y, si el spike lo
    confirma, Gemini Enterprise (punto 7), así como `claude` agrupa claude.ai, Desktop y Claude Code: un tercero, una
    decisión (pregunta abierta 1, decidida).
  - Cada uno funciona como `claude`: apagado por defecto, lo cambia solo `TENANT_ADMIN`, tiene sus cuatro permisos de
    contenido (ADR-0104 §7), muestra al habilitarlo el aviso fijo de tercero con el nombre del proveedor, y
    deshabilitarlo corta la siguiente llamada y revoca sus grants (ADR-0103 §3 y §6).
  - Cada uno aparece en el catálogo «Asistentes de IA» con su página, con un icono genérico del panel: los logos
    oficiales necesitan el permiso de sus dueños, como en ADR-0103.
- **Razón:** cada cliente es una salida de datos a un tercero distinto; la organización la decide cliente por cliente
  (ADR-0103 §6).

### 2. Las entradas de la lista cerrada
- **Decisión:** la lista de ADR-0103 §5 gana estas entradas *(propuestas)*:

| Cliente | `mcpClient` | Client id | Redirecciones | Tipo |
|---|---|---|---|---|
| ChatGPT | `chatgpt` | `https://chatgpt.com/oauth/client.json` | `https://chatgpt.com/connector_platform_oauth_redirect` | CIMD |
| Antigravity | `gemini` | `https://antigravity.google/oauth/client-metadata.json` | `https://antigravity.google/oauth-callback` | CIMD |
| Cursor | `cursor` | `https://cursor.com/oauth/mcp-client.json` | Loopback, camino `/callback` | CIMD, el camino principal |
| Cursor | `cursor` | `tasuke-cursor` *(propuesto)* | Loopback, camino `/callback` | Prerregistrado (punto 3) |
| Gemini CLI | `gemini` | `tasuke-gemini-cli` *(propuesto)* | Loopback, camino `/oauth/callback` | Prerregistrado (punto 3) |

  - **Cursor, por los dos caminos desde el principio** (pregunta abierta 5, decidida): su CIMD es el camino principal,
    y el id prerregistrado deja a Cursor funcionar aunque no use su CIMD, que no está documentado.
  - **ChatGPT:** solo las formas estables. Las formas por conexión (`{callback_id}`) necesitarían un patrón, y ChatGPT
    las usa solo con un servidor que no cumple RFC 9207; Tasuke lo cumple.
  - **Loopback de Cursor:** la entrada acepta cualquier puerto, aunque hoy Cursor usa el 8787. Es la regla que ya existe
    (RFC 8252 §7.3), y así un cambio de puerto de Cursor no rompe la entrada.
  - **Nombre en el consentimiento:** «ChatGPT», «Antigravity», «Cursor» y «Gemini CLI».
- **Razón:** la misma de ADR-0103 §5: la lista dice siempre qué IAs pueden pedir un token y a dónde vuelve cada una.

### 3. Client id público prerregistrado
- **Decisión:** para los clientes que no publican metadatos (Gemini CLI) o que no se sabe si los usan (Cursor), la
  lista admite un **client id público fijo**, elegido por Tasuke e igual en todas las instalaciones.
  - **No es un secreto:** la página del cliente en «Asistentes de IA» lo muestra junto con la configuración que el
    agente copia (`oauth.clientId` en la configuración de Gemini CLI y `auth.CLIENT_ID` en el `mcp.json` de Cursor),
    sin secreto: es un cliente público, con PKCE S256 y `token_endpoint_auth_method: none`.
  - **Solo loopback:** estas entradas no tienen redirecciones HTTPS. El código vuelve a la máquina del propio agente,
    como en Claude Code. Cualquier aplicación local puede presentar el id y el nombre que muestra el consentimiento; es el
    mismo riesgo que ADR-0103 acepta para Claude Code, cuya URL de metadatos también es pública. Lo acotan PKCE, el
    consentimiento que muestra `localhost` como host de redirección y las «IAs conectadas», donde el agente revoca.
  - **Distinto del plan B:** `MCP_CLAUDE_CLIENT_ID` lo configura cada instalación como respaldo si el CIMD de claude.ai
    deja de servir. Estos ids son constantes del código, porque nada cambia entre instalaciones.
  - **Nunca un registro abierto:** un client id que no está en la lista se rechaza, como hoy.
- **Razón:** CIMD sigue siendo el camino preferido, pero Gemini CLI no lo admite y Cursor no lo documenta. DCR sigue
  fuera (ADR-0103 §5).

### 4. `resource` sigue siendo obligatorio
- **Decisión:** nada cambia: `/v1/oauth/authorize` sigue exigiendo el `resource` de la organización (RFC 8707; la
  especificación MCP lo exige al cliente). Antigravity documenta que lo envía; ChatGPT, Cursor y Gemini CLI, **sin
  verificar**. Si el spike muestra que un cliente no lo envía, ese cliente queda fuera hasta que lo envíe; no se toma el
  de la organización en su lugar (pregunta abierta 3, decidida).
- **Razón:** el `resource` ata el token a la audiencia de la organización (ADR-0103 §3). Aceptar su ausencia para un
  cliente debilita esa separación.

### 5. Lo que queda fuera
- **Decisión:**
  - **La app de Gemini de consumo** (gemini.google.com), hasta que Google documente un client id y una redirección
    estables (pregunta abierta 4, decidida):
    - Google exige un `registration_endpoint`, es decir DCR, aunque el servidor admita CIMD.
    - Sus redirecciones son por cuenta de Google (`user_bound_custom-mcp-<id>`), así que la lista solo podría admitirlas
      con un patrón. Los servidores que la admiten aceptan esos prefijos en su DCR; sin DCR, hace falta un cliente
      creado a mano para cada cuenta, algo inviable para una mesa de ayuda.
    - Es solo para cuentas personales, en Estados Unidos y en inglés: un agente con su cuenta de trabajo no podría
      usarla. Las cuentas de trabajo usan Gemini Enterprise (punto 7).
  - **Los agentes remotos** de Cursor (Cloud Agents) y de Antigravity: actúan desde la nube del proveedor, con otras
    redirecciones (`https://www.cursor.com/agents/mcp/oauth/callback`, `https://antigravity.google.com/oauth/callback`),
    y los de Antigravity exigen un cliente prerregistrado con redirección HTTPS (pregunta abierta 2, decidida).
- **Razón:** un patrón de redirecciones abre el lugar a donde van los códigos, y la lista cerrada existe para evitarlo.
  Los agentes remotos se pueden sumar después con sus propias entradas, sin cambiar este diseño.

### 6. Terceros, red y límites
- **Decisión:**
  - **Registro de terceros** de la versión alojada ([07](../07-requisitos-no-funcionales.md)): gana OpenAI (ChatGPT),
    Google (Antigravity, Gemini CLI y, si entra, Gemini Enterprise) y el dueño de Cursor, con los mismos datos que la fila de Anthropic. El dueño de
    Cursor se confirma en el spike, porque su documentación redirige hoy a `docs.grok.com`. El aviso de cada cliente dice
    que su retención no está verificada.
  - **Límites de ritmo:** no cambian. Por agente en `/v1/mcp`, por cliente y agente en `/v1/oauth/token`, y por
    dirección en `/v1/oauth/authorize` y en los metadatos (ADR-0103 §8). De qué IPs sale el tráfico de ChatGPT y de
    Antigravity: **sin verificar**; una lista de IPs no sirve de todos modos, como dice ADR-0103 §8.
  - **Herramientas:** siguen siendo de solo lectura; si Pro de ChatGPT admite solo herramientas de lectura, alcanza.
- **Razón:** cada cliente es un tercero más con los mismos datos que Claude; las reglas de salida (reglas de oro 2 y 7)
  hablan de «un cliente MCP habilitado para la organización» y no necesitan cambios.

### 7. Gemini Enterprise, a confirmar en el spike
- **Decisión:** Gemini Enterprise entra en `gemini` solo si el spike confirma que cada agente autoriza con su propia
  cuenta, con un grant por agente (ADR-0103 §7). Si la conexión es una sola para todos los usuarios, queda fuera: es la
  credencial de conector compartida que ADR-0077 y ADR-0103 descartan, porque Tasuke no sabría quién pregunta.
  - **Entrada** *(propuesta)*: el client id fijo `tasuke-gemini-enterprise`, la redirección exacta
    `https://vertexaisearch.cloud.google.com/oauth-redirect` y el nombre «Gemini Enterprise». Sin loopback.
  - **Cliente confidencial, solo para esta entrada:** Gemini Enterprise pide un client secret. Si el spike confirma que
    no funciona sin él, Tasuke genera un secreto por organización. Lo muestra una sola vez a `TENANT_ADMIN` en la página
    del cliente, para que lo copie en Gemini Enterprise junto con el client id; lo guarda con hash y se puede rotar.
    `/v1/oauth/token` lo exige para esta entrada, con el método que use Google (`client_secret_post` o
    `client_secret_basic`). Los metadatos suman ese método a `token_endpoint_auth_methods_supported` sin quitar
    `none`, que Claude necesita para elegir CIMD. El secreto nunca aparece en registros, trazas ni eventos (ADR-0103 §10).
  - **PKCE S256 y `resource`** siguen obligatorios (punto 4); el spike confirma que Google los envía.
- **Razón:** es el Gemini que pueden usar los agentes con su cuenta de trabajo. Su redirección es fija, así que entra en
  la lista cerrada sin patrones, y el secreto, que es lo que pide el formulario de Google, queda acotado a esta entrada.

## Consecuencias
- Si la organización los habilita, los agentes pueden preguntar por su trabajo desde ChatGPT, Cursor, Antigravity y
  Gemini CLI, viendo solo lo que ven en el panel.
- `MCP_CLIENT_IDS` y los enums de los grants y de los eventos ganan valores. Ningún documento guardado cambia de forma
  (staging tiene datos), pero una réplica de la versión anterior no reconoce los valores nuevos: un cliente nuevo se
  habilita después de que termina la actualización, y las notas de versión lo dicen.
- La entrada de la lista gana un tipo: CIMD o prerregistrada. El loopback deja de ser exclusivo de Claude Code
  (ADR-0103 §5).
- Si Gemini Enterprise entra, el servidor de autorización gana su primer cliente confidencial: un secreto por
  organización, guardado con hash, con su rotación y su pantalla en el panel (punto 7).
- El panel muestra tres clientes más en «Asistentes de IA»; la página de los que tienen un client id prerregistrado
  muestra el id y la configuración para copiar, con textos en i18n.
- [07](../07-requisitos-no-funcionales.md) y [11](../11-oportunidades-y-paridad.md) se actualizan con la implementación.
- Cada cliente suma el costo de seguir sus cambios. Cursor cambió su redirección en 2026; si un proveedor cambia su
  client id o su redirección, su entrada deja de servir hasta que se actualiza la lista, que es una línea, como con
  Claude.

## Rollout
1. **Spike en staging, cliente por cliente:** qué camino de registro usa contra los metadatos de Tasuke (ChatGPT y
   Antigravity por CIMD; Cursor, si usa su CIMD o el id prerregistrado; Gemini CLI por el id prerregistrado), si envía
   `resource`, el refresh, las versiones del protocolo y `readOnlyHint`. Confirmar también los planes de ChatGPT en la
   ayuda de OpenAI y el dueño de Cursor.
2. **Slice ChatGPT:** su entrada, `chatgpt` en `mcpClients` y en los contratos, el catálogo, el aviso de tercero y la
   fila de [07](../07-requisitos-no-funcionales.md).
3. **Slice Gemini:** Antigravity por CIMD y Gemini CLI por el id prerregistrado, con la configuración para copiar.
4. **Slice Cursor:** sus dos entradas, su CIMD y el id prerregistrado, con la configuración para copiar.
5. **Slice Gemini Enterprise,** solo si su spike confirma el OAuth por agente: su entrada y, si Google lo exige, el
   cliente confidencial (punto 7). Su spike responde si cada usuario autoriza con su propia cuenta, si el secreto es
   obligatorio y con qué método se envía, y si Google envía PKCE S256 y `resource`.

Un cliente cuyo spike falla queda fuera, sin frenar a los demás.

## Fuera de alcance
- DCR (ADR-0103 §5).
- La app de Gemini de consumo y los agentes remotos de Cursor y de Antigravity (punto 5).
- Las formas por conexión de ChatGPT (punto 2).
- Herramientas que escriben.
- Los logos oficiales de los clientes, pendientes del permiso de sus dueños.

## Alternativas consideradas
- **DCR:** deprecado en la especificación MCP y crea un cliente por conexión. Además, el pedido de DCR de Cursor ya lo
  rechazaban servidores estrictos (sin `application_type`).
- **DCR con los prefijos de redirección de Google para la app de Gemini**, como hacen otros servidores MCP: suma DCR
  y patrones, las dos cosas que la lista cerrada evita, para un cliente que los agentes no pueden usar con su cuenta de
  trabajo; descartado.
- **Un cliente creado a mano para cada cuenta de Google:** funciona sin DCR, pero es un cliente por persona; descartado.
- **Gemini Enterprise como un cliente público:** sería más simple, pero Google pide un client secret; el spike dice si
  puede ir vacío (punto 7).
- **Un client id prerregistrado por instalación**, por variable de entorno como `MCP_CLAUDE_CLIENT_ID`: cada
  instalación tendría que inventarlo y publicarlo. Una constante sirve a todas y la documentación puede nombrarla.
- **Esperar a que Cursor y Gemini CLI admitan CIMD:** Google cerró el pedido de Gemini CLI sin planes y Cursor no da
  fecha.
- **Solo ChatGPT:** el dueño del producto preguntó por los tres.

## Preguntas abiertas
1. ~~¿Un solo `gemini` para Antigravity y Gemini CLI, o una entrada por herramienta?~~ **Resuelta el 2026-12-02 por el
   dueño del producto: uno solo, como `claude` (punto 1).**
2. ~~¿Entran los agentes remotos de Cursor y de Antigravity?~~ **Resuelta el 2026-12-02 por el dueño del producto: no
   entran; se pueden sumar después como entradas nuevas de la lista (punto 5).**
3. ~~Si el spike muestra que un cliente no envía `resource`, ¿se acepta su ausencia para esa entrada?~~ **Resuelta el
   2026-12-02 por el dueño del producto: no; el cliente queda fuera hasta que lo envíe (punto 4).**
4. ~~¿La app de Gemini queda fuera hasta que Google documente un client id estable?~~ **Resuelta el 2026-12-02 por el
   dueño del producto: la app de consumo queda fuera, y Gemini Enterprise entra como candidato, a confirmar en el spike
   (puntos 5 y 7).**
5. ~~Cursor: ¿se entra solo por su CIMD si el spike lo confirma, o se ofrece también el client id prerregistrado desde
   el principio?~~ **Resuelta el 2026-12-02 por el dueño del producto: los dos desde el principio, con CIMD como camino
   principal (punto 2).**
