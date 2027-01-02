# ADR-0124: Sincronización de tickets con Linear

- Estado: Aceptada (2026-11-26)
- Implementación: Completa
- Decisiones del dueño del producto: 2026-11-26. La sincronización es por producto y a nivel ticket (no solo de
  derivaciones); un comentario de Linear entra como nota interna o como respuesta pública según una opción del
  producto; el texto de Tasuke sale a Linear solo con interruptores por producto apagados por defecto; el issue lleva
  siempre el enlace al ticket; solo los tickets nuevos crean su issue, y los anteriores con una acción manual; solo se sincroniza la creación de los comentarios, no sus ediciones ni borrados; los
  estados se sincronizan en los dos sentidos con una tabla por producto, y las reglas
  de Tasuke ganan en un conflicto. 2026-11-30: el ticket que abre un movimiento muestra el issue desvinculado de su
  ticket de origen (§8).
- Fecha: 2026-11-26
- Modifica: [06 Integraciones](../06-integraciones.md) (sección «Linear»), regla de oro 7 de `CLAUDE.md`
- Modificada por: [ADR-0126](0126-actor-de-integracion.md) (§6: el actor de la integración),
  [ADR-0191](0191-derechos-sobre-los-datos-personales.md) (§5: al borrar un ticket, su issue se vacía o se elimina y deja de
  sincronizarse)
- Relacionada con: [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (contenido de los mensajes en las
  integraciones), [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (contenido de los tickets en los
  clientes MCP), [ADR-0108](0108-enlaces-del-panel-con-pagina-de-redireccion.md) (enlaces del panel),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (automatizaciones)

## Contexto

[06](../06-integraciones.md) describe Linear en tres líneas: una derivación puede crear un issue vinculado, el estado
se sincroniza solo para la derivación y los comentarios de Linear entran como notas internas. No hay código.

Las organizaciones también modelan sus equipos internos como productos. Por ejemplo, el producto «Mesa de ayuda»
atiende a los clientes y el producto «TI» atiende a la mesa de ayuda: un agente de la mesa abre un ticket en TI y la
conversación ocurre en ese ticket. TI trabaja en Linear y necesita que cada ticket de su producto sea un issue, con
estados y comentarios sincronizados. Atar Linear solo a las derivaciones no cubre ese uso.

Restricciones vigentes:

- Regla de oro 1: solo `ReplyToCustomer` llega al solicitante, y el actor tiene que ser de la mesa de ayuda dueña del
  ticket.
- Regla de oro 3: cada adaptador traduce a comandos con un actor identificado; un actor sin mapear se rechaza.
- Regla de oro 4: los efectos de una respuesta ocurren en `ReplyDelivered`.
- Reglas de oro 5 y 6: los estados se tratan por categoría, y un ticket con derivaciones abiertas no pasa a `SOLVED`.
- Regla de oro 7: hoy el texto escrito por personas solo llega a canales internos de Slack (y a clientes MCP, ADR-0104);
  ningún adjunto se sube a una integración.

## Decisión

**En una línea:** un producto se vincula a un equipo y un proyecto de Linear; cada ticket nuevo del producto crea un
issue con el enlace al ticket, y los estados y los comentarios se sincronizan en los dos sentidos según la
configuración del producto, siempre detrás de las reglas de Tasuke.

### 1. Conexión y vínculo por producto

- **Decisión:** la organización conecta un workspace de Linear con OAuth (aplicación de Linear con actor `app`, de modo
  que los cambios de Tasuke aparecen como hechos por la aplicación). Cada producto elige, por separado, un equipo de
  Linear y, opcionalmente, un proyecto. Un producto sin vínculo no crea issues.
- El token se guarda cifrado, solo en el servidor, y nunca sale por la API ni por el SDK.
- Un workspace de Linear se conecta a una sola organización de Tasuke. Conectarlo desde otra organización se rechaza
  (`LINEAR_WORKSPACE_TAKEN`): Linear entrega una sola vez los webhooks de cada workspace, y Tasuke no podría repartirlos
  entre dos organizaciones.
- **Razón:** la conexión es de la organización; el destino depende del producto.

### 2. Creación del issue

- **Decisión:** al crearse un ticket en un producto vinculado (evento de dominio, por el outbox), Tasuke crea un issue
  en el equipo y el proyecto configurados.
- El issue lleva el número y el asunto del ticket, el nombre del solicitante (nunca su correo ni su teléfono), el
  producto y el enlace del panel (ADR-0108). El enlace va en la descripción y también como attachment de tipo enlace
  de Linear, que queda fijo en el costado del issue.
- El primer mensaje del ticket va en la descripción solo si está encendido el interruptor de mensajes públicos
  (punto 4); si no, la descripción lleva solo el resumen y el enlace.
- Solo los tickets creados después de vincular el producto crean su issue solos. Para un ticket anterior, un agente que
  puede trabajar el ticket usa la acción «Crear issue en Linear» del panel; la acción solo aparece mientras el ticket
  no tiene issue, y repetirla no crea un segundo issue.
- El vínculo ticket–issue se guarda en una colección propia de la integración, sin cambiar la forma de los documentos de
  tickets existentes (staging tiene datos).
- **Razón:** el enlace es el camino a lo que no sale de Tasuke, como los adjuntos.

### 3. Comentarios de Linear hacia Tasuke

- **Decisión:** el autor de un comentario se mapea a un agente de Tasuke por su correo de Linear. Un autor sin mapear
  se rechaza (regla 3), y Tasuke lo avisa con un comentario en el issue. El producto elige qué es un comentario:
  - **Nota interna** (por defecto): entra como nota interna del ticket.
  - **Respuesta pública:** entra por `ReplyToCustomer`, con la ventana para deshacer y los efectos en `ReplyDelivered`
    (reglas 1 y 4). Si el autor mapeado no es de la mesa de ayuda dueña del ticket, el comentario entra como nota
    interna y no se pierde.
- **Razón:** en un producto interno como TI, la respuesta al solicitante puede escribirse en Linear; en otros productos
  conviene que lo escrito en Linear quede interno.

### 4. Contenido de Tasuke hacia Linear

- **Decisión:** dos interruptores por producto, los dos apagados por defecto: los mensajes públicos de la conversación y
  las notas internas. Cada mensaje que sale va como comentario de la aplicación con el nombre de su autor.
- Los adjuntos nunca se suben: el comentario lleva sus nombres de archivo, enlazados al ticket en el panel.
- Ningún texto que compone Tasuke lleva el correo ni el teléfono del solicitante.
- **Razón:** Linear es una herramienta interna, pero el texto del cliente y las notas internas tienen otra sensibilidad;
  cada uno se enciende a sabiendas, como en ADR-0104.

### 5. Solo se sincroniza la creación de los comentarios

- **Decisión:** un comentario o un mensaje se sincroniza una sola vez, al crearse. Editarlo o borrarlo en Linear o en
  Tasuke no cambia la copia del otro lado.
- **Razón:** una respuesta pública ya entregada al solicitante no se puede deshacer, y las ediciones posteriores
  dejarían dos versiones distintas del mismo texto sin que nadie lo note.

### 6. Estados

- **Decisión:** cada producto vinculado tiene una tabla de estado de Linear → estado de Tasuke y de estado de Tasuke →
  estado de Linear. Un estado sin fila en la tabla no se sincroniza.
- Un cambio que llega de Linear se aplica con el caso de uso de cambio de estado y el agente mapeado como actor, o con
  el actor de la integración si el cambio lo hizo una automatización de Linear. Si la regla de Tasuke lo impide (por
  ejemplo, Done con derivaciones abiertas, regla 6), el ticket no cambia y queda una nota interna que lo explica.
- La tabla apunta a estados concretos, pero la validación y los efectos siguen trabajando por categoría (regla 5).
- **Razón:** el ticket sigue siendo de la mesa de ayuda; Linear propone cambios y Tasuke decide.

### 7. Webhooks, idempotencia y bucles

- **Decisión:** Tasuke recibe los webhooks de Linear con la firma verificada antes de leer el cuerpo; un webhook sin
  firma válida se rechaza. Cada evento pasa por el inbox (idempotencia por id de entrega), y lo que sale hacia Linear
  pasa por el outbox con reintentos.
- Los cambios hechos por la propia aplicación de Tasuke se ignoran al volver como webhook, para no crear bucles.
- **Razón:** son las mismas garantías que el resto de las integraciones.

### 8. Mover y dividir un ticket

- **Decisión:** al mover un ticket a otro producto ([ADR-0095](0095-mover-un-ticket-a-otro-producto.md)), la
  sincronización con su issue termina: Tasuke deja un último comentario en el issue que avisa que el ticket pasó a otro
  producto, sin nombrarlo, y no cambia el estado del issue. Si el producto destino está vinculado, el ticket crea un
  issue nuevo en su equipo, como un ticket nuevo.
- En el panel, el ticket que abre el movimiento muestra el issue del ticket de origen como «Issue anterior»
  (desvinculado), con su identificador y su enlace, sobre su propio issue si lo tiene. Solo lo ve quien puede leer el
  ticket de origen (decisión del 2026-11-30).
- Al dividir un ticket, el original conserva su issue; cada ticket nuevo sigue la regla de su producto (punto 2).
- **Razón:** el issue pertenece al equipo de Linear del producto de origen; seguir sincronizándolo mezclaría el trabajo
  de dos equipos.

### 9. Enmienda de la regla de oro 7

Linear se suma como destino del texto escrito por personas, solo para los productos vinculados y solo para los tipos
encendidos en el punto 4. El correo y el teléfono del solicitante siguen sin aparecer, y los adjuntos siguen sin
subirse. Redacción aplicada en `CLAUDE.md` el 2026-11-26.

## Consecuencias

- La sección «Linear» de 06 pasa a describir la sincronización a nivel ticket; la vinculación de una derivación con un
  issue queda como un caso aparte, para otro ADR si hace falta.
- Texto del cliente y notas internas pueden quedar guardados en Linear, un tercero, cuando el producto lo enciende.
- Con la opción de respuesta pública, alguien que solo trabaja en Linear puede responder al solicitante; la
  autorización sigue en `ReplyToCustomer`.

## Preguntas abiertas

1. ~~Verificar en la documentación de Linear el encabezado y el algoritmo de la firma de los webhooks, y los límites de
   la API.~~ Resuelta al construir: el encabezado `Linear-Signature` lleva el HMAC-SHA256 en hexadecimal del cuerpo sin
   procesar, `webhookTimestamp` (firmado) tiene que estar a menos de un minuto de la hora actual, y la API admite 5.000
   solicitudes por hora por usuario de la aplicación (429 `RATELIMITED` con `Retry-After`).
