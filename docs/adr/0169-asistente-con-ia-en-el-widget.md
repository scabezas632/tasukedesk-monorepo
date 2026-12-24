# ADR-0169: Asistente con IA en el widget, con conocimiento aprobado

- Estado: Propuesta
- Implementación: Pendiente (el ADR no está aceptado)
- Fecha: 2026-12-24
- Decidido por el dueño del producto, 2026-12-24: la IA puede responderle directamente al cliente, sin que un agente
  confirme cada respuesta, siempre que use solo contenido aprobado y citado. El resto lo propone este ADR y está por
  confirmar; lo que necesita una decisión suya está en «Preguntas abiertas».
- Modificaría, al aceptarse:
  - las reglas de oro 1 y 7 de `CLAUDE.md` (§9)
  - el conflicto C15 de [11](../11-oportunidades-y-paridad.md), [08](../08-roadmap.md) y
    [12](../12-modelo-de-producto.md): la IA deja de ser «solo sugerencias que un humano confirma» para este caso
  - [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (§6: el inicio del widget)
  - el registro de terceros de [07](../07-requisitos-no-funcionales.md)
- Modificada por: [ADR-0170](0170-academia-para-clientes.md) (§1: el modo «Sugerencias» pasa a ese ADR; §2: los
  artículos se escriben en Tasuke Desk, sin llegar de Notion ni de un producto; §10: las etapas 0 y 1 pasan a ese ADR)
- Relacionada con: [ADR-0016](0016-api-first-y-consumidores.md) (API keys y alcances),
  [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (eventos y
  auditoría), [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (identidad del cliente),
  [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (búsqueda detrás de un puerto),
  [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (límite por contacto),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (grupos de productos)

**En resumen:** el cliente pregunta en el widget y recibe una respuesta hecha solo con artículos y videos que su
producto aprobó, con la fuente a la vista. Si no hay respuesta, o si prefiere a una persona, abre un ticket con el
formulario ya redactado. «Hablar con soporte» está siempre visible.

| Tema | Propuesta |
|---|---|
| Modos | Por producto: apagado (por defecto), sugerencias sin IA, asistente con IA (§1) |
| Conocimiento | Un índice propio con contenido aprobado; Notion y los productos lo alimentan (§2) |
| Respuesta | La API busca, el modelo redacta. Sin una cita válida, no se muestra (§3) |
| Paso a una persona | Siempre visible; el formulario llega redactado y el cliente lo envía (§4) |
| Datos | Al proveedor de IA van la pregunta y los fragmentos; nunca tickets ni la identidad del cliente (§5) |
| Proveedor | Detrás de un puerto; lo elige la organización (§6) |

## Contexto

Hoy el widget solo permite abrir una consulta y seguirla. Muchas preguntas ya tienen respuesta escrita o grabada, pero
en otro lugar:

| Fuente | Qué tiene | Límite de hoy |
|---|---|---|
| Notion | Centros de ayuda, manuales y preguntas frecuentes | Convive con documentación interna que un cliente no debe ver |
| Academia de iBuilder | Preguntas frecuentes y videos por categoría y producto | Un video tiene título, descripción opcional y enlace, sin transcripción |

Lo que ya existe y este ADR reutiliza:

- **Identidad:** el token que firma el producto identifica al cliente en el widget (ADR-0023).
- **Búsqueda:** un puerto con índices de texto de MongoDB y, si la organización lo elige, Atlas Search (ADR-0082).
- **Secretos cifrados** de las integraciones, y un límite de ritmo por contacto (ADR-0111 §3).

Lo que hay que cuidar, según la investigación de [10](../10-analisis-competitivo.md): el 81% de los encuestados sintió
que la IA le bloqueaba el acceso a una persona, y el 47% tuvo que repetir su problema al pasar a una.

## Decisión

Los nombres marcados *(propuesto)* no existen en el código.

### 1. Tres modos por producto

| Modo | Qué ve el cliente | Usa IA |
|---|---|---|
| Apagado (por defecto) | El widget de hoy | No |
| Sugerencias | Hasta tres artículos o videos mientras escribe su consulta nueva | No |
| Asistente | Una conversación que responde con fuentes, y las sugerencias en el formulario | Sí |

- «Sugerencias» funciona sin proveedor de IA. Sirve para comprobar si el contenido alcanza antes de encender el
  asistente, y es a lo que el widget vuelve cuando el proveedor falla (§7).
- El asistente atiende solo **antes** de que exista un ticket. En un ticket abierto responden personas.

### 2. Base de conocimiento propia y aprobada

Un contexto nuevo, `knowledge` *(propuesto)*, guarda artículos y videos por producto. El asistente nunca consulta
Notion ni otro sistema en vivo: busca en esta copia.

**Un elemento** tiene producto, tipo (`ARTICLE` o `VIDEO`), título, texto, dirección pública para el cliente, idioma,
fuente, id externo y estado. Un video suma su duración y su transcripción por tramos, con el segundo en que empieza cada
uno. Sin transcripción se busca solo por título y descripción, y el panel lo marca como «Sin transcripción».

**De dónde viene:**

| Fuente | Cómo llega |
|---|---|
| Notion | Una conexión interna de la organización, con capacidad de solo leer contenido y sin datos de usuarios. Se eligen páginas raíz por producto |
| Un producto (por ejemplo, la academia de iBuilder) | El producto empuja sus elementos a la API con una API key de alcance `knowledge:write` *(propuesto)* |

- **El producto empuja, Tasuke no lee.** Tasuke Desk no conoce la academia ni guarda credenciales de ella. Cualquier
  otro producto usa el mismo contrato (ADR-0016). Cada envío es idempotente por fuente e id externo, y un envío
  completo retira lo que ya no está.
- **Notion necesita dos llaves:** la página compartida con la conexión, en Notion, y la aprobación, en el panel. Una
  sola no alcanza, porque en Notion compartir una página comparte también sus subpáginas.
- **Actualización de Notion:** sus avisos (`page.content_updated`, `page.deleted`) dicen qué cambió, no el contenido, así
  que la API vuelve a leer la página. Una revisión diaria cubre los avisos perdidos. Una instalación sin dirección
  pública usa solo la revisión.
- **Estados:** `PENDING`, `APPROVED` y `REJECTED` *(propuestos)*. Todo elemento nuevo entra `PENDING`, también una
  subpágina nueva de una página aprobada. Solo lo `APPROVED` se busca, se muestra o llega al modelo.
- **Cambios de un elemento aprobado:** se publican solos y quedan en la auditoría (pregunta abierta 1).
- **Retirada:** lo que se borra o se deja de compartir en la fuente sale del índice en la siguiente sincronización. El
  panel permite retirarlo al instante.

Todo lo aprobado en un producto lo puede ver cualquier cliente de ese producto. Contenido distinto según el tipo de
cliente queda fuera de alcance.

### 3. Cómo se responde

```
pregunta → búsqueda en lo aprobado → modelo → control de citas → respuesta con fuentes
                    │                               │
                    └── nada relevante ─────────────┴── sin cita válida → «No encontré una respuesta» + ticket
```

1. **La API busca, no el modelo.** `AskAssistant` *(propuesto)* busca en los elementos aprobados del producto del token;
   en el widget de un grupo (ADR-0116), en los de sus productos. El producto sale del token, nunca del cuerpo.
2. **Sin resultados no se llama al modelo.** Responde un texto fijo con la salida al ticket.
3. **El modelo recibe** las instrucciones fijas, los mejores fragmentos y los últimos turnos. No tiene herramientas, ni
   navegación, ni acceso a tickets: una instrucción escondida en una página no puede provocar una acción.
4. **Control de citas en la API.** Una respuesta que no cita ningún fragmento enviado se descarta y se reemplaza por el
   texto fijo. El control lo hace el código, no una instrucción al modelo.
5. **Los enlaces salen de las citas**, nunca del texto del modelo: título y dirección son los guardados en el índice. Un
   video se muestra como tarjeta con título y duración, y abre su página en una pestaña nueva.
6. **Formato:** el subconjunto cerrado de Markdown que ya muestra el widget, sin imágenes ni enlaces propios, en tarjetas
   a ancho completo como el resto del widget (ADR-0107 §4), encabezadas por «Asistente con IA» y nunca por «Soporte».
7. **Sin transmisión parcial** en la primera versión: el control de citas necesita la respuesta completa. El widget
   muestra que está buscando.

La cita prueba de dónde sale una respuesta, no que sea correcta. Por eso están la evaluación (§8), el botón «¿Te
sirvió?» y la salida a una persona.

### 4. El paso a una persona

- **«Hablar con soporte» está visible siempre**, desde la primera pantalla y sin haber preguntado nada. El widget dice
  que responde un asistente con IA.
- El asistente ofrece el ticket cuando no encuentra respuesta, cuando el cliente dice que no le sirvió o cuando lo pide.
- **El formulario de siempre se abre redactado:** asunto y mensaje propuestos a partir de lo que escribió el cliente, sin
  datos que él no dio. Si la redacción falla, el mensaje son sus propias preguntas. Los campos y el tema siguen sus
  reglas.
- **El cliente revisa, corrige y envía.** Nada se envía solo: el ticket lo abre él, con `OpenTicket` y su token.
- **La conversación acompaña al ticket** como nota interna con autor propio, `ASSISTANT` *(propuesto)*. El widget manda
  solo el id de la conversación; la API comprueba que sea de ese contacto y ese producto, y copia lo que ella guardó.
- La nota no es una primera respuesta: no detiene el SLA ni cambia el estado. Como toda nota `INTERNAL`, sigue la regla
  de oro 2.

### 5. Datos personales

| Dato | ¿Llega al proveedor de IA? |
|---|---|
| Lo que el cliente escribe en esa conversación | Sí, con su correo exacto reemplazado |
| Fragmentos aprobados | Sí |
| Nombre, correo, teléfono, empresa o id del cliente | No |
| Tickets, notas, derivaciones, etiquetas, campos o adjuntos | No |
| Página de origen y datos técnicos (ADR-0118 §8) | No |

- Un teléfono, un RUT o una contraseña que el cliente escriba en su pregunta no se detecta. El widget avisa antes del
  primer mensaje que responde una IA de un tercero y que no escriba esos datos.
- **Guardado:** la conversación queda en la API, por organización, con el texto bajo `pii`, y se borra a los **30 días**
  (pregunta abierta 2). Lo copiado a un ticket sigue la vida del ticket.
- **Registros, trazas, eventos y auditoría** nunca llevan preguntas, respuestas ni fragmentos: solo ids, hechos y
  cantidades (ADR-0021).
- El proveedor se suma al registro de terceros de [07](../07-requisitos-no-funcionales.md), con su retención y su uso
  para entrenamiento **verificados antes de encenderlo**. La retención puede depender del modelo elegido.

### 6. El proveedor, detrás de un puerto

- `AssistantModel` *(propuesto)* recibe instrucciones, fragmentos y turnos, y devuelve texto con citas. El dominio y los
  casos de uso no conocen ningún SDK (regla de oro 8).
- **Autohospedado:** la organización elige proveedor y modelo y pega su clave, que se guarda cifrada. El primer adaptador
  sería el de Claude, que devuelve citas sobre los fragmentos que se le envían.
- **Alojado:** [12](../12-modelo-de-producto.md) exige un modelo local sin terceros. El modo «Asistente» no se ofrece ahí
  hasta tener un adaptador local; «Sugerencias» sí.
- El modelo se elige con la evaluación del §8, no por adelantado.

### 7. Límites y fallas

- **Por contacto:** 20 preguntas cada 10 minutos *(propuesto)*; después, 429 `RATE_LIMITED` con `Retry-After`.
- **Por conversación:** 20 preguntas *(propuesto)*; después ofrece el ticket.
- **Por organización:** un tope mensual de preguntas al modelo, obligatorio para encender el modo «Asistente».
- **Tope alcanzado, proveedor caído o respuesta tardía** (más de 20 segundos, *propuesto*): el widget muestra las
  sugerencias y el formulario. Abrir un ticket nunca depende del proveedor de IA.

### 8. Quién configura y cómo se mide

| Acción | Rol |
|---|---|
| Proveedor, modelo, clave, tope mensual y conexión con Notion | `TENANT_ADMIN` |
| Páginas del producto, aprobaciones, modo y prueba en el panel | `PRODUCT_ADMIN` |

- Todo cambio de configuración y toda aprobación quedan en la auditoría.
- **Antes de encender el asistente** se corre una evaluación con al menos 50 preguntas reales del producto, sin datos
  personales, también algunas que el contenido no responde. Una persona de la mesa revisa cada respuesta. El producto se
  enciende sin respuestas inventadas y con las preguntas sin contenido bien derivadas.
- **Indicadores:** preguntas, respuestas con fuente, preguntas sin respuesta, «¿Te sirvió?» y tickets abiertos desde la
  conversación. Una conversación abandonada se cuenta como abandonada, **nunca como resuelta**.
- **Preguntas sin respuesta:** el `PRODUCT_ADMIN` las lee en el panel mientras dure su retención. Dicen qué contenido
  falta.

### 9. Reglas de oro

Redacción para `CLAUDE.md`, solo si se acepta este ADR. Al final de la regla 1:

> The widget assistant (ADR-0169) is not a reply: it answers a customer only before a ticket exists, only from approved
> knowledge it cites, never through the outbound port and never as the help desk. A ticket it leads to is opened by the
> customer.

Al final de la regla 7:

> The AI provider an organization enables for the widget assistant may receive what the customer writes in that
> conversation, with their exact email replaced, and approved knowledge; never ticket content, attachments or who the
> customer is (ADR-0169).

### 10. Etapas

| Etapa | Entrega | Condición para seguir |
|---|---|---|
| 0. Contenido, fuera de Tasuke Desk | Páginas elegidas, videos transcritos y edición de la fuente restringida a sus responsables | Un producto con contenido suficiente |
| 1. Conocimiento y sugerencias | Contexto `knowledge`, las dos fuentes, aprobaciones en el panel y sugerencias en el formulario | Los clientes abren las sugerencias |
| 2. Asistente en un producto | Conversación, citas, paso al ticket, límites e indicadores | Evaluación del §8 aprobada |
| 3. Más productos | Los grupos de productos y los demás productos | Resultados de la etapa 2 |

La edición de la fuente importa tanto como la aprobación: quien puede cambiar un artículo aprobado cambia lo que
responde el asistente.

## Consecuencias

**A favor**
- Las preguntas ya documentadas se responden al instante, a cualquier hora.
- El agente recibe el ticket con contexto y el cliente no repite su problema.
- Las preguntas sin respuesta muestran qué contenido falta.
- La etapa 1 aporta sin IA, sin costo por pregunta y sin un tercero nuevo.

**En contra**
- Una respuesta puede citar bien y estar equivocada o desactualizada. Mantener el contenido pasa a ser trabajo continuo.
- Lo que escribe el cliente llega a un tercero, aunque sin su identidad.
- Aparece un costo por uso, acotado por el tope mensual.
- La búsqueda por palabras falla cuando el cliente usa otras. Si la evaluación lo muestra, la búsqueda por significado se
  decide aparte.
- Suma un contexto, dos integraciones, una API key con alcance nuevo y pantallas en el panel.

## Alternativas consideradas

- **Consultar Notion en vivo con cada pregunta.** Descartada: el acceso dependería solo de lo compartido en Notion, donde
  un error expone documentación interna, y cada respuesta dependería de su disponibilidad y sus límites.
- **Que Tasuke Desk lea la API de la academia.** Descartada: ataría el producto a un sistema de iBuilder y le daría
  credenciales de él.
- **Que el modelo decida qué buscar, con herramientas.** Descartada para empezar: más costo, más demora y más superficie
  para instrucciones escondidas. Una búsqueda por pregunta alcanza para comprobar el valor.
- **Un chatbot externo incrustado.** Descartada: otra identidad, otra apariencia, datos en otro tercero y un paso al
  ticket más pobre.
- **Un agente que confirme cada respuesta.** Descartada por el dueño del producto el 2026-12-24: el cliente esperaría lo
  mismo que con un ticket.
- **Que la IA abra el ticket sola.** Descartada: el cliente no habría revisado lo que se envía en su nombre.

## Fuera de alcance

- Responder dentro de un ticket existente, o por correo, Slack o la API.
- Usar tickets anteriores como conocimiento.
- Actuar en el producto del cliente o leer sus datos (obras, documentos, permisos).
- Contenido distinto según el tipo de cliente dentro de un producto.
- Transcribir videos dentro de Tasuke Desk.
- IA para los agentes: resúmenes, borradores y clasificación siguen como dice C15.

## Preguntas abiertas

1. **¿Un cambio en un artículo ya aprobado se publica solo?** Se propone que sí, con auditoría. La alternativa, aprobar
   cada cambio, es más segura, pero deja respuestas viejas hasta que alguien revise.
2. **¿Cuánto se guarda una conversación sin ticket?** Se proponen 30 días.
3. **¿Con qué producto se empieza?** Se propone iBuilder si su contenido de la academia alcanza.
4. **¿Qué proveedor de IA y con qué condiciones de datos?** Hace falta antes de la etapa 2, no de la 1.
