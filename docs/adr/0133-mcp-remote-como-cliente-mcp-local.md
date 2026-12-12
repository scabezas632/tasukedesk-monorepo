# ADR-0133: mcp-remote como cliente MCP local

- Estado: Aceptada (2026-12-02)
- Implementación: Completa (construidos `mcp-remote` en `mcpClients`, apagado por defecto, con sus permisos de contenido
  y la revocación de sus grants al deshabilitarlo; la entrada `tasuke-mcp-remote` de la lista cerrada, solo por loopback
  en `/oauth/callback`, servida en el catálogo de clientes; el nombre «mcp-remote (aplicación local)» en el
  consentimiento y en las «IAs conectadas», que el consentimiento resuelve por el cliente que ahora informa; la página
  en «Asistentes de IA» con su aviso, la configuración para copiar de Claude Desktop, los requisitos y los enlaces a
  Cursor y Gemini; y la fila de [07](../07-requisitos-no-funcionales.md); y el spike del Rollout,
  que el dueño del producto dio por bueno el 2026-12-11: Claude Desktop conecta con la configuración para copiar,
  que fija `mcp-remote` en `0.17.2`, con `resource` y el alcance `mcp:tickets`)
- Decidida por: el dueño del producto, que la aceptó el 2026-12-02. Ese día intentó conectar Claude Desktop con la
  cuenta de una organización de Claude que no permite conectores personalizados; el Owner de esa organización indicó el
  archivo de servidores locales (Configuración → Desarrollador). Pidió dejar escrita esta propuesta y decidió:
  - la configuración para copiar, solo para Claude Desktop y con la versión de `mcp-remote` fijada (pregunta abierta 2,
    punto 3);
  - la fila del registro de terceros (pregunta abierta 1, punto 6).
- Fecha: 2026-12-02
- Modifica a: [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) (§5: una entrada más en la lista cerrada; §6:
  `mcpClients` gana `mcp-remote`) y [ADR-0132](0132-chatgpt-cursor-y-gemini-como-clientes-mcp.md) (§3: otra entrada
  con client id público prerregistrado)
- Relacionada con: [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (§7: los cuatro permisos por
  cliente), [ADR-0131](0131-tokens-de-acceso-personal.md) (los tokens de acceso personal no sirven en el MCP),
  [07](../07-requisitos-no-funcionales.md) (registro de terceros)

## Contexto
[ADR-0103](0103-servidor-mcp-para-varios-clientes.md) conecta Claude (claude.ai, Claude Desktop y Claude Code) por
OAuth. En claude.ai y en Claude Desktop, Tasuke Desk se agrega como **conector personalizado**. Una organización de
Claude puede no permitir los conectores personalizados; sus miembros, entonces, no pueden agregar Tasuke Desk ni en
claude.ai ni en Claude Desktop.

Claude Desktop también corre **servidores MCP locales**, declarados en `claude_desktop_config.json`. Ese archivo arranca
comandos en la máquina del agente que hablan MCP por stdio; no acepta la URL de un servidor remoto. El puente habitual es
`mcp-remote`: un proceso local que habla stdio con la aplicación y HTTP con OAuth con el servidor remoto.

Hoy `mcp-remote` no puede entrar en Tasuke Desk: la lista cerrada no tiene DCR (ADR-0103 §5), y la única entrada con
loopback es la de Claude Code, con el camino `/callback`. Los tokens de acceso personal tampoco sirven: ADR-0131 los
excluye de `/v1/mcp`.

### Lo verificado (2026-12-02)
Se consultaron las fuentes el 2026-12-02. Lo que ninguna fuente dice queda **sin verificar**.

| Tema | Qué dicen las fuentes | Fuente |
|---|---|---|
| Claude Desktop: servidores locales | Se declaran en `claude_desktop_config.json`, en Configuración → Desarrollador → «Edit Config». Está en `~/Library/Application Support/Claude/` (macOS), `%APPDATA%\Claude\` (Windows) y `~/.config/Claude/` (Linux). Los ejemplos solo muestran servidores con `command` y `args` | [MCP: connect local servers](https://modelcontextprotocol.io/docs/develop/connect-local-servers) |
| Claude: conectores personalizados | Un servidor MCP remoto se agrega como conector personalizado. En Team y Enterprise solo se puede si la organización lo permite, y en Team solo los Owners los agregan | [custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp), [ADR-0103](0103-servidor-mcp-para-varios-clientes.md) |
| Otras aplicaciones: formato | Cursor usa `mcpServers` en `.cursor/mcp.json` o `~/.cursor/mcp.json`; Windsurf, `mcpServers` en `~/.codeium/windsurf/mcp_config.json`; VS Code, `servers` en `.vscode/mcp.json`; Codex, TOML en `~/.codex/config.toml` | [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration), [Windsurf](https://docs.windsurf.com/windsurf/cascade/mcp), [Codex](https://developers.openai.com/codex/mcp.md), [Cursor (Salesforce)](https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/cursor.html) *(terceros)* |
| Organización: servidores locales | Un administrador los puede apagar con la política `isLocalDevMcpEnabled` y, en Enterprise, con «Allow local MCP servers». Qué ve el usuario cuando están apagados: **sin verificar** | [enterprise configuration](https://support.claude.com/en/articles/12622667) |
| mcp-remote: registro | Por defecto, DCR (deducido del README). `--static-oauth-client-info` acepta un cliente prerregistrado y `--client-metadata-url` un CIMD | [mcp-remote](https://github.com/geelen/mcp-remote) |
| mcp-remote: redirección | `http://localhost:<puerto>/oauth/callback`. El puerto se deriva de la URL del servidor, entre 3335 y 49150, y sube hasta 8 puertos si está ocupado; también se puede fijar. `--callback-path` y `--host` los cambian | [mcp-remote](https://github.com/geelen/mcp-remote) |
| mcp-remote: OAuth | PKCE S256. Envía `resource` (RFC 8707) en la autorización, el token y el refresh | [mcp-remote](https://github.com/geelen/mcp-remote), [node-oauth-client-provider.ts](https://github.com/punkpeye/mcp-remote/blob/main/src/lib/node-oauth-client-provider.ts) |
| mcp-remote: credenciales | Guarda los tokens y los datos del cliente en `~/.mcp-auth` (o en `MCP_REMOTE_CONFIG_DIR`). Necesita Node.js 18 o posterior. El README recomienda `mcp-remote@latest` | [mcp-remote](https://github.com/geelen/mcp-remote) |
| mcp-remote: mantenimiento | `github.com/geelen/mcp-remote` muestra hoy el README de `punkpeye/mcp-remote`. Quién lo mantiene y qué versión publica npm: **sin verificar** | — |

### Lo que hay hoy en el código (verificado en main, 2026-12-02)
- **Lista cerrada:** `apps/api/src/mcp/domain/mcp-oauth-clients.ts` tiene dos entradas, Claude (web y Desktop) y Claude
  Code. El loopback se acepta solo en Claude Code, con el camino `/callback`. Nada se busca en la red.
- **Client id prerregistrado:** ADR-0132 §3 (aceptada, sin construir) agrega ese tipo de entrada, público y solo con
  loopback, para Cursor y Gemini CLI.
- **Grants:** hay a lo sumo un grant sin revocar por agente y `mcpClient` (`apps/api/src/mcp/domain/mcp-grant.repository.ts`);
  uno nuevo reemplaza y revoca al anterior (ADR-0103 §7).

## Decisión
**En una línea:** un cliente nuevo, `mcp-remote`, en `mcpClients`, apagado por defecto y con sus cuatro permisos de
ADR-0104 §7. Entra a la lista cerrada con el client id público prerregistrado `tasuke-mcp-remote` de ADR-0132 §3, solo
por loopback y en el camino `/oauth/callback`. No es Claude: Tasuke Desk no sabe qué aplicación corre el puente, y el
consentimiento, el aviso y los permisos lo dicen. Los nombres marcados *(propuesto)* todavía no existen en el código.

| Tema | Decisión |
|---|---|
| Cliente | `mcp-remote` en `mcpClients`, propio y no dentro de `claude` (punto 1) |
| Entrada | `tasuke-mcp-remote`, prerregistrado, loopback en `/oauth/callback`, cualquier puerto (punto 2) |
| Configuración | El panel muestra el bloque para copiar solo para Claude Desktop, con la versión de `mcp-remote` fijada (punto 3) |
| Lo que no cambia | `resource` obligatorio, PKCE S256, refresh, límites y herramientas de solo lectura (punto 4) |
| Credenciales | Quedan en la máquina del agente; las acotan la rotación del refresh y la revocación (punto 5) |
| Terceros | La fila de 07 dice «la aplicación de IA que elige cada agente» (punto 6) |

### 1. Un cliente propio, no `claude`
- **Decisión:** `mcpClients` *(ADR-0103 §6)* gana `mcp-remote` *(propuesto)*.
  - Funciona como `claude`: apagado por defecto, lo cambia solo `TENANT_ADMIN`, tiene sus cuatro permisos de contenido
    (ADR-0104 §7), y deshabilitarlo corta la siguiente llamada y revoca sus grants (ADR-0103 §3 y §6).
  - En el consentimiento, en el catálogo «Asistentes de IA» y en las «IAs conectadas» se llama «mcp-remote (aplicación
    local)», con un icono genérico del panel.
  - El aviso que se muestra al habilitarlo dice que Tasuke Desk no sabe qué IA recibe el contenido: es la aplicación que
    cada agente corre en su máquina (Claude Desktop, Cursor u otra que lea servidores locales).
- **Razón:**
  - Tasuke Desk no puede saber qué hay detrás del puente. Si entrara en `claude`, los permisos que la organización dio a
    Claude valdrían para cualquier aplicación local.
  - Hay un grant por agente y `mcpClient`: dentro de `claude`, conectar el puente revocaría el grant del conector de
    Claude del mismo agente, y al revés.
  - Las reglas de oro 2 y 7 hablan de «un cliente MCP habilitado para la organización»: la organización tiene que
    decidir sabiendo que el destino de este cliente no está determinado.

### 2. La entrada de la lista cerrada
- **Decisión:** la lista de ADR-0103 §5 gana esta entrada *(propuesta)*:

| Cliente | `mcpClient` | Client id | Redirecciones | Tipo |
|---|---|---|---|---|
| mcp-remote | `mcp-remote` | `tasuke-mcp-remote` *(propuesto)* | Loopback, camino `/oauth/callback` | Prerregistrado (ADR-0132 §3) |

  - **Cualquier puerto:** `mcp-remote` deriva el puerto de la URL del servidor y lo cambia si está ocupado. Es la regla
    de loopback que ya existe (RFC 8252 §7.3).
  - **El mismo riesgo que ADR-0132 §3:** cualquier aplicación local puede presentar el id. Aquí es explícito, porque el
    id nombra un puente genérico y no una aplicación.
- **Razón:** el client id prerregistrado es el mecanismo que ADR-0132 ya decide para los clientes locales que no
  publican metadatos. DCR sigue fuera (ADR-0103 §5).

### 3. La configuración para copiar
- **Decisión:** la página del cliente en «Asistentes de IA» muestra el bloque solo para Claude Desktop, en
  `claude_desktop_config.json`, con la dirección de la organización:

  ```json
  {
    "mcpServers": {
      "tasuke": {
        "command": "npx",
        "args": ["-y", "mcp-remote@<versión verificada>", "https://<host>/v1/mcp",
                 "--static-oauth-client-info", "{\"client_id\":\"tasuke-mcp-remote\"}"]
      }
    }
  }
  ```

  - **Versión fijada** (pregunta abierta 2, decidida el 2026-12-02): la versión que verificó el spike, no `@latest` como
    recomienda el README.
    - **Por qué:** el puente corre con los permisos del agente y guarda sus tokens. Con `@latest`, una versión
      publicada por alguien que tomó la cuenta del mantenedor correría en la máquina de todos los agentes la próxima
      vez que abran Claude Desktop. Y como `mcp-remote` está en 0.x, una versión nueva puede cambiar el camino
      `/oauth/callback` o sus opciones y dejar a todos sin conexión a la vez.
    - **Lo que cuesta:** las correcciones de `mcp-remote` no llegan solas. Cambiar la versión fijada es un cambio del
      panel, con su nota de versión, y alguien tiene que seguir las versiones de `mcp-remote` para saber cuándo
      hacerlo.
    - **Un cambio del panel no actualiza a nadie:** el bloque se copia una vez, así que cada agente sigue con su
      versión hasta que edita su archivo. La página muestra la versión recomendada, y la nota de versión que la cambia
      dice que hay que actualizar el archivo.
    - **Protección parcial:** `npx` fija el paquete, no sus dependencias, que se resuelven por rango al instalar.
      Fijar acota el riesgo de una publicación maliciosa de `mcp-remote`, no el de una dependencia.
  - **Requisitos:** la página dice que hace falta Node.js 18 o posterior y que la organización de Claude (o la
    aplicación) tiene que permitir servidores locales, dónde está el archivo (Configuración → Desarrollador) y que
    Claude Desktop se reinicia después de editarlo.
  - **Solo Claude Desktop** (decidido el 2026-12-02): el puente es para cuando la organización de Claude no permite
    conectores personalizados. Las aplicaciones que se conectan solas a un servidor remoto con OAuth, como Cursor y
    Gemini CLI, tienen su propio cliente (ADR-0132). Con el puente, su consentimiento diría «mcp-remote» y quedarían
    bajo los permisos de `mcp-remote`, no bajo los suyos. La página lo dice y enlaza a esos clientes.
  - Los textos van por i18n.
- **Razón:** el agente no tiene que armar los argumentos a mano, y el client id y la dirección salen siempre bien.
  Mostrarlo solo para Claude Desktop evita que una aplicación con cliente propio entre por el puente sin que nadie lo
  note.

### 4. Lo que no cambia
- **Decisión:**
  - `resource` sigue obligatorio (ADR-0132 §4). `mcp-remote` lo envía; el spike confirma que es exactamente
    `https://<host>/v1/mcp`.
  - PKCE S256, el refresh rotado con detección de reúso, 30 días sin uso y 90 de vida (ADR-0103 §3).
  - Los límites de ritmo (ADR-0103 §8) y las herramientas de solo lectura.
  - Sin DCR (ADR-0103 §5) y sin tokens de acceso personal en el MCP (ADR-0131).
- **Razón:** el puente es un cliente OAuth más; no necesita reglas propias.

### 5. Las credenciales en la máquina del agente
- **Decisión:** `mcp-remote` guarda los tokens en archivos en `~/.mcp-auth`. Un refresh token puede vivir ahí hasta 90
  días (30 sin uso). Lo acotan:
  - la rotación con detección de reúso: si alguien usa una copia del refresh, el grant se revoca (ADR-0103 §3);
  - las «IAs conectadas», donde el agente revoca el grant;
  - deshabilitar `mcp-remote` en `mcpClients`, que revoca los grants de todos los agentes.
  - La página del cliente dice dónde quedan los tokens, para que el agente los borre si deja de usar esa máquina.
- **Razón:** Tasuke Desk no controla cómo guarda los tokens una aplicación local; sí controla cuánto viven y cómo se
  revocan.

### 6. El registro de terceros
- **Decisión** (pregunta abierta 1, decidida el 2026-12-02): la fila de
  [07](../07-requisitos-no-funcionales.md) para `mcp-remote` *(propuesta)*:

| Tercero | Cómo llega | Qué puede recibir | Quién lo habilita |
|---|---|---|---|
| La aplicación de IA que elige cada agente (por `mcp-remote`) | Cliente MCP con OAuth por agente, por el puente `mcp-remote` en la máquina del agente (ADR-0133) | Lo mismo que Claude. Tasuke Desk no sabe qué aplicación corre el puente ni a qué proveedor llega el contenido | Igual que Claude |

  - La organización no declara qué aplicación usa.
- **Razón:** Tasuke Desk no puede comprobar qué aplicación corre el puente, así que una declaración de la organización
  daría por cierto algo que nadie verifica. La fila dice lo que se sabe, lo mismo que el aviso del punto 1.

## Consecuencias
- Un agente cuya organización de Claude no permite conectores personalizados, pero sí servidores locales, puede usar
  Tasuke Desk desde Claude Desktop. Otra aplicación que corra servidores locales también puede usar el puente: la
  página no lo ofrece, pero Tasuke Desk tampoco lo puede impedir (punto 1).
- La organización habilita un cliente cuyo destino no conoce; el aviso lo dice y el cliente empieza apagado.
- `MCP_CLIENT_IDS` y los enums de los grants y de los eventos ganan `mcp-remote`. Ningún documento guardado cambia de
  forma, pero, como en ADR-0132, el cliente se habilita después de que termina la actualización.
- Depende de ADR-0132 §3: el tipo de entrada prerregistrada se construye en la primera slice de ADR-0132 que lo necesita
  (Gemini CLI o Cursor); esta va después.
- El tráfico sale de la máquina del agente, no de la nube de Anthropic; los límites por agente no cambian.
- Seguir los cambios de `mcp-remote`: si cambia su camino por defecto o sus opciones, cambia la entrada o la
  configuración para copiar. Subir la versión fijada es un cambio del panel, y cada agente actualiza su archivo.
- [07](../07-requisitos-no-funcionales.md) gana la fila del punto 6, para un destino que Tasuke Desk no conoce.

## Rollout
1. **Spike en staging con Claude Desktop y `mcp-remote`:** el client id prerregistrado, la redirección (puerto y camino),
   que `resource` sea el exacto, que pida `mcp:tickets` (si no, la configuración para copiar suma
   `--static-oauth-client-metadata '{"scope":"mcp:tickets"}'`), el refresh y el transporte Streamable HTTP. Confirmar
   también quién mantiene `mcp-remote` y qué versión fijar.
2. **Slice mcp-remote,** después de que exista el tipo de entrada prerregistrada (ADR-0132): su entrada, `mcp-remote`
   en `mcpClients` y en los contratos, la página con la configuración para copiar, el aviso y la fila de
   [07](../07-requisitos-no-funcionales.md).

Si el spike falla, el cliente queda fuera y el camino sigue siendo el conector personalizado.

## Fuera de alcance
- DCR (ADR-0103 §5).
- Tokens de acceso personal en el MCP (ADR-0131).
- Un puente propio de Tasuke Desk.
- Herramientas que escriben.

## Alternativas consideradas
- **Pedir a la organización de Claude que agregue el conector personalizado:** es el camino preferido y no necesita
  código. Este ADR es para cuando la organización no lo permite.
- **Agrupar `mcp-remote` en `claude`:** el consentimiento diría Claude sin saberlo y los grants de los dos caminos se
  revocarían entre sí (punto 1); descartado.
- **Usar el client id de Claude Code** (`https://claude.ai/oauth/claude-code-client-metadata`) con
  `--callback-path /callback`: funciona hoy sin cambios, pero el consentimiento diría «Claude Code» y la organización
  no podría separarlo; descartado.
- **CIMD con `--client-metadata-url`** apuntando a un documento que publique Tasuke Desk: la lista cerrada no busca
  nada en la red, así que la URL sería solo un nombre más largo para el mismo cliente.
- **Un token de acceso personal con `--header`:** ADR-0131 lo excluye del MCP; reabrirlo necesita su propio ADR.
- **`mcp-remote@latest`:** lo recomienda el README; descartado por lo que dice el punto 3.
- **Un bloque para cada aplicación** (Cursor, Windsurf, VS Code, Codex): las que se conectan solas a un servidor
  remoto tienen su propio cliente, y cada formato es un texto más que mantener; descartado (punto 3).
- **Un puente propio publicado en npm:** más código que mantener y otra pieza en la cadena de suministro, para lo
  mismo.

## Preguntas abiertas
1. ~~¿Qué fila lleva en el registro de terceros de [07](../07-requisitos-no-funcionales.md) un cliente cuyo destino
   Tasuke Desk no conoce: «la aplicación de IA que elige cada agente», o la organización declara cuál usa?~~ **Resuelta
   el 2026-12-02 por el dueño del producto: «la aplicación de IA que elige cada agente»; la organización no declara
   cuál usa (punto 6).**
2. ~~¿La configuración para copiar fija la versión de `mcp-remote` (la propuesta) o usa `@latest`?~~ **Resuelta el
   2026-12-02 por el dueño del producto: la fija (punto 3).**
