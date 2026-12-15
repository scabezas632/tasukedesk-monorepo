# ADR-0118: Campos personalizados, formulario y contexto del ticket

- Estado: Aceptada (2026-11-19)
- Implementación: Parcial (fases 1 a 3 completas: contexto del sistema; catálogo con los modos `MANUAL`, `SUGGESTED` y `CONTEXT`, opciones `STATIC` y `HOST`, `MULTI_SELECT`, reglas por tema y condiciones; claims `tasuke_fields` y `tasuke_context`; widget, página «Formulario» y detalle del ticket; filtro y columnas de la bandeja; condiciones, disparador y placeholders de automatizaciones; herencia al mover y al dividir; valores compartidos en Slack. Falta la analítica por campo (§13), que queda para un ADR futuro de informes personalizados de tickets; el informe de CSAT queda aparte por su contexto)
- Decisiones del dueño del producto: 2026-11-19.
- Modificada por: [ADR-0152](0152-pagina-formulario-mas-clara.md) (§9: campos en una línea, temas en árbol, avisos en una
  franja y contexto y archivados en pestañas), [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) (§6, §9 y §13: pedir por correo los campos
  obligatorios que faltan), [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (un tipo nuevo, `FILE`: el archivo que pide el
  formulario), [ADR-0120](0120-catalogo-de-campos-de-la-organizacion.md) (§2: un campo del catálogo puede venir de
  la organización; filtro y columna de la bandeja sin producto para esos campos; dimensión común para los informes)
  - Pidió campos personalizados en el ticket y en el formulario del widget, obligatorios u ocultos según el tema, y
    guardar la página desde donde se abrió el ticket.
  - Para un campo cuyas opciones conoce el producto (el proyecto de obra del piloto), eligió que el widget muestre **la
    lista de opciones del cliente con la del contexto actual ya seleccionada** (§7).
  - Resolver un ticket no exige los campos obligatorios (§6), y el cliente puede editar los campos después de enviar el
    ticket (§10).
  - Aceptó la recomendación de dejar la selección múltiple para la fase 3 (§2, §15).
  - Quiere campos que dependan de otro campo (§5) y una página «Formulario» en el panel con vista previa (§9).
  - Aceptó tres modos de llenado, manual, sugerido y de contexto, y que el producto pase el contexto al widget con un
    atributo o un método (§2, §8).
- Fecha: 2026-11-19
- Modificada por: [ADR-0104](0104-contenido-de-los-tickets-en-los-clientes-mcp.md) (aceptada el 2026-11-25: §12, los valores de los
  campos, también el texto de un `TEXT`, pueden llegar a un cliente MCP con el permiso de los datos del ticket)
- Modifica: [ADR-0042](0042-temas-jerarquicos.md) (cada tema puede fijar la regla de cada campo, §4),
  [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) (el token del cliente puede traer opciones y contexto, §7 y §8)
- Relacionada con: [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (catálogo por producto en un único agregado),
  [ADR-0044](0044-origenes-permitidos-del-widget.md) (orígenes permitidos del widget),
  [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (quién edita los datos del ticket),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (texto escrito por personas en integraciones),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (condiciones y placeholders), [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md)
  (etiquetas: sin valor ni validación), [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (mover un ticket de
  producto), [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (widget de un grupo de productos)

## Contexto

El ticket tiene hoy un conjunto cerrado de datos: producto, tema, asunto, prioridad, estado, empresa y etiquetas. No hay
forma de pedir al cliente un dato propio del negocio de cada producto, ni de guardar lo que el producto ya sabe del
cliente cuando abre el ticket.

- En el piloto, cada cliente tiene uno o más **proyectos de obra** (`projectId`). Saber a qué obra afecta una falla
  ahorra la primera pregunta del agente. Pero el dato no aplica a todos los temas: en «Incidencia técnica» es útil,
  incluso obligatorio; en «Nueva obra» no existe, porque la obra todavía no se creó.
- El cliente no conoce el `projectId`: conoce el nombre de la obra. Escribirlo a mano produce ids mal tipeados.
- El producto que embebe el widget sí sabe qué obras tiene el cliente y en cuál está trabajando en ese momento.
- Hay datos que el cliente no debería escribir porque el sistema los sabe con certeza: la versión de la aplicación, el
  navegador, la página. Preguntarlos da respuestas vacías o equivocadas.
- Tampoco se guarda **desde qué página** se abrió el ticket. Es una pista útil, aunque no prueba dónde ocurrió el
  problema: el cliente puede abrir el ticket en la pantalla B por una falla en la pantalla A.
- Las etiquetas ([ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) §1) no sirven: no tienen valor, tipo, validación
  ni regla de obligatoriedad, y las pone el agente, no el cliente.
- [ADR-0042](0042-temas-jerarquicos.md) dejó fuera los campos dependientes y
  [11](../11-oportunidades-y-paridad.md) los marca como backlog, con «límite por producto, campos reutilizables y vista
  previa del formulario».

Cómo lo resuelve el mercado (revisión del 2026-11-19, de documentación pública; sin verificación detallada de cada
opción):

- **Zendesk**: campos de ticket globales y *ticket forms* que eligen qué campos muestra cada formulario, con
  condiciones que los muestran u obligan según otro campo. El Web Widget tiene métodos para precargar y ocultar campos.
- **Freshdesk**: campos personalizados y *dynamic sections* que aparecen según el tipo de ticket; el widget también
  precarga y oculta campos.
- **Jira Service Management**: el campo es global y cada *request type* decide si se muestra, si es obligatorio o si
  va oculto con un valor fijo.
- **Intercom**: cada *ticket type* define sus atributos; el producto envía datos del usuario con
  `Intercom('update', …)` y la conversación guarda la página donde empezó.
- **Zammad**: *Object Manager* para los campos y *Core Workflows* para mostrarlos, ocultarlos u obligarlos.

El patrón común: **la definición del campo es reutilizable y la regla de dónde aparece y si es obligatorio vive aparte**
(formulario, tipo o tema). En Tasuke, el tema ya cumple el papel del *request type*. El error común: usar campos
dependientes para armar un segundo temario paralelo al primero.

## Decisión

### 1. Tema o campo

- El **tema** responde «¿de qué se trata el caso?»: una sola respuesta por ticket, en un árbol, que clasifica. Sirve
  para las estadísticas de qué se repite (ADR-0042) y, con este ADR, para decidir qué campos se piden.
- Un **campo** responde «¿qué datos concretos tiene este caso?»: varios por ticket, con un valor tipado que cambia de
  caso en caso. «Obra Las Condes» nunca es un tema: habría un tema por obra.
- Una lista que decide qué otros campos aparecen y que solo tiene sentido bajo un tema **es un subtema**, no un campo.
  La página «Formulario» lo advierte (§9). Las condiciones entre campos (§5) quedan para dimensiones que cruzan varios
  temas, como «Plataforma: Web / App móvil».

### 2. Catálogo de campos por producto

- Cada producto tiene un catálogo de campos personalizados, un único agregado `CustomFieldCatalog` (un documento por
  producto), como el catálogo de estados ([ADR-0027](0027-estados-flujo-y-temas-del-producto.md)). Las reglas cruzan
  campos (clave única, límite, condiciones sin ciclos) y se validan juntas con control de versión.
- Cada campo (`CustomFieldDefinition`) tiene:
  - `key`: identificador estable para la API, el SDK y el producto (`projectId`). Letras ASCII, dígitos y guion
    bajo, empieza con letra, hasta 40 caracteres, único en el producto entre campos activos
    y archivados.
  - `label`: el nombre que ven el cliente y el agente, hasta 60 caracteres. Opcionalmente una `help` de hasta 200.
  - `type`: `TEXT` (una línea, hasta 500 caracteres), `NUMBER`, `DATE`, `CHECKBOX` o `SELECT`. `MULTI_SELECT` queda
    para la fase 3 (§15): complica la analítica (un ticket con tres obras, ¿cuenta una o tres veces?), las condiciones
    de las automatizaciones y las condiciones entre campos, y en el piloto una falla casi siempre es de una obra; si
    afecta a varias, se divide el ticket. El modelo de valor (§3) admite agregarla sin migrar.
  - `fill`, **el modo de llenado**, según quién sabe el dato con certeza:
    - `MANUAL`: solo la persona lo sabe (módulo afectado, versión del plano). Lo escribe el cliente.
    - `SUGGESTED`: el producto tiene un valor probable, pero la persona puede saber otra cosa (la obra afectada).
      El producto precarga y el cliente confirma o cambia (§7).
    - `CONTEXT`: el sistema lo sabe con certeza (versión de la aplicación, ambiente, plan). Lo manda el producto, el
      cliente no lo ve y solo lo leen los agentes (§8).
  - `source` (solo `SELECT` en `MANUAL` o `SUGGESTED`): `STATIC`, con opciones escritas por el administrador (hasta
    100, `value` y `label`), u `HOST`, con opciones que manda el producto en el token del cliente (§7).
  - `trust` (solo `CONTEXT`): `PAGE`, informado por la página sin firmar, o `TOKEN`, firmado en el token del cliente
    (§8).
  - `defaultRule` (no aplica a `CONTEXT`): `HIDDEN`, `OPTIONAL` o `REQUIRED`, la regla cuando ningún tema dice otra
    cosa (§4).
  - `visibleToCustomer` (no aplica a `CONTEXT`, que nunca lo ve): si el cliente ve y edita el valor en su ticket
    después de enviarlo (§10). Por defecto, sí.
  - `sharedWithIntegrations`: si el valor puede aparecer en Slack, Linear o avisos internos (§12). Por defecto, no.
- La `key`, el `type`, el `fill` y el `trust` no cambian una vez creado el campo: un ticket guardado con ellos tiene
  que seguir siendo válido. El `label`, la ayuda, las opciones estáticas, las reglas y las condiciones sí cambian.
- Un campo no se borra: se **archiva**. Deja de aparecer en formularios nuevos y sus valores siguen en los tickets que
  ya lo tienen, legibles y filtrables.
- Límite: **20 campos activos por producto**, contando los tres modos (constante de la plataforma). Los datos de
  contexto del sistema (§8) no cuentan. Un formulario más largo es síntoma de un temario mal definido, no de falta de
  campos.
- Administra el catálogo `PRODUCT_ADMIN` ([ADR-0017](0017-roles-y-permisos.md)), y cada cambio queda auditado
  ([ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md)).

### 3. Valor en el ticket

- El ticket guarda `customFields`: una lista de `{ fieldId, key, value, label? }`.
  - `value` lleva el tipo del campo: texto, número, fecha (`YYYY-MM-DD`, sin hora ni zona), booleano o el `value` de
    la opción.
  - `label` es una **instantánea** del nombre de la opción al momento de guardar (`SELECT`). Así el panel muestra «Obra
    Las Condes» aunque el agente no tenga el token del cliente ni la lista de obras.
- Un campo vacío no se guarda: no hay `null` en la lista.
- Validar el valor (tipo, largo, opción permitida, obligatoriedad) es del dominio y del use case, nunca solo del widget
  ni del panel (regla de oro 3). Un valor de un campo `MANUAL` o `SUGGESTED` desconocido, archivado u oculto para el
  tema elegido se rechaza (422 `CUSTOM_FIELD_NOT_AVAILABLE`); uno inválido, con 422 `CUSTOM_FIELD_INVALID` y el `key`
  en los errores de validación. Los campos `CONTEXT` siguen sus propias reglas (§8): nunca rechazan el ticket.
- Cambiar los valores es un evento propio, `TicketCustomFieldsChanged`, con el actor, el valor anterior y el nuevo,
  visible en la historia del ticket.

### 4. Regla por tema

- Cada nodo del árbol de temas ([ADR-0042](0042-temas-jerarquicos.md)) puede fijar, para cada campo `MANUAL` o
  `SUGGESTED`, `HIDDEN`, `OPTIONAL` o `REQUIRED`. Las reglas se guardan en el `TopicTree`, junto al tema.
- La regla de un campo para un tema es la del **tema más cercano** que la fija, subiendo hacia la raíz; si ninguno la
  fija, la `defaultRule` del campo. Un ticket sin tema usa la `defaultRule`.
- Ejemplo del piloto: `projectId` con `defaultRule: OPTIONAL`; «Incidencia técnica» lo fija en `REQUIRED` (y lo heredan
  sus subtemas); «Nueva obra» lo fija en `HIDDEN`.
- En el widget el cliente elige el tema nivel por nivel; el formulario recalcula los campos en cada paso. Un valor ya
  escrito en un campo que queda oculto no se envía.
- Archivar un tema no toca las reglas de sus campos; archivar un campo descarta sus reglas en el árbol.
- Los campos `CONTEXT` no tienen regla por tema: se guardan siempre que lleguen (§8).

### 5. Condiciones entre campos

- Un campo `MANUAL` o `SUGGESTED` puede tener **una condición**: «si el campo A vale X (o uno de X, Y), este campo
  pasa a `OPTIONAL` o a `REQUIRED`».
- Una condición **solo sube** la regla, en el orden `HIDDEN` < `OPTIONAL` < `REQUIRED`: muestra un campo oculto o
  vuelve obligatorio uno opcional. Nunca oculta ni afloja lo que el tema fijó. Así el tema sigue mandando y la regla
  final se explica en una línea.
- Se cumple solo si el campo A está visible para el tema del ticket y tiene uno de esos valores. Si A queda oculto, la
  condición no se cumple.
- El campo que controla (A) es un `SELECT` `STATIC` o un `CHECKBOX`, `MANUAL` o `SUGGESTED`: valores cerrados que el
  widget y la API evalúan igual. Un texto, un número, una fecha, un `SELECT` `HOST` o un campo `CONTEXT` no controlan.
- Cadena de **hasta dos niveles** (A controla a B, B controla a C; C no controla a nadie) y sin ciclos, validado en el
  catálogo, con el mismo criterio de profundidad que ADR-0042.
- Ejemplo: «Plataforma» (`Web`, `App móvil`) es opcional en «Incidencia técnica», «Facturación» y «Reportes»; «Versión
  de la app» está oculta por defecto y tiene la condición «si Plataforma = App móvil, `REQUIRED`».
- El widget recalcula el formulario a cada cambio, como con el tema (§4). La API vuelve a evaluar todo al recibir el
  ticket.

### 6. Dónde se exige un campo obligatorio

- **Widget, API y MCP del cliente**: al abrir el ticket, `OpenTicket` exige los campos `REQUIRED` para el tema elegido,
  condiciones incluidas.
- **Correo**: el remitente no puede llenar campos. El ticket se abre sin ellos y el panel marca «Faltan campos
  obligatorios» para que el agente los complete o pregunte.
- **Agente en el panel**: cambiar el tema no exige completar los campos que pasan a ser obligatorios; el panel avisa.
- Pasar a un estado de categoría `SOLVED` **no** exige los campos obligatorios: un campo vacío no impide resolver el
  problema del cliente.
- Los valores que quedan ocultos por un cambio de tema o de condición **se conservan** y se muestran aparte («No aplican
  a este tema»). Cambiar de tema no borra datos que el cliente dio.

### 7. Modo sugerido: opciones del producto con la del contexto ya elegida

Es la decisión del dueño del producto: el cliente ve **su lista de obras** y la obra en la que está trabajando aparece
**ya seleccionada**; puede cambiarla.

- **Las opciones van firmadas en el token del cliente** ([ADR-0023](0023-identidad-del-cliente-en-el-widget.md)). Claim
  opcional `tasuke_fields`, un objeto por `key`:

  ```json
  {
    "tasuke_fields": {
      "projectId": {
        "options": [
          { "value": "prj_123", "label": "Obra Las Condes" },
          { "value": "prj_456", "label": "Edificio Ñuñoa" }
        ]
      }
    }
  }
  ```

  - Hasta 200 opciones por campo, `value` de hasta 100 caracteres y `label` de hasta 120. El claim completo tiene un
    tope de tamaño; uno mayor se rechaza al verificar el token, no se trunca en silencio.
  - Se valida con un esquema Zod en el borde, como el resto de las claims.
- **La selección inicial la da la página, sin firmar.** El token se emite al iniciar sesión y no sabe en qué pantalla
  está el cliente. El producto la indica en el widget:
  - atributo `field-values` con JSON (`field-values='{"projectId":"prj_123"}'`), o
  - método `setFieldValues({ projectId: 'prj_123' })` del elemento, para aplicaciones de una sola página que cambian de
    obra sin recargar.
- Un valor inicial que no está en las opciones del token se ignora: el campo queda sin seleccionar. `field-values`
  sirve para cualquier campo `MANUAL` o `SUGGESTED`; siempre es una sugerencia que el cliente ve y puede cambiar, nunca
  un valor oculto. Lo que el cliente no debe ver ni cambiar es un campo `CONTEXT` (§8).
- **La API valida contra el token de esa misma petición**: el `value` de un campo `HOST` tiene que estar entre las
  opciones del token con que el cliente abre o edita el ticket. El `label` de la instantánea sale del token, no del
  navegador.
- **Las opciones son datos, no autorización** (regla de oro 9). El `ActorRef` del contacto no cambia ni gana permisos
  por traer opciones. Las opciones no se guardan en el contacto: valen mientras el token esté vigente.
- Si el token no trae opciones para un campo `HOST`, el widget no muestra el campo, aunque sea `REQUIRED`, y la API no
  lo exige en ese ticket: el producto no lo integró todavía. El panel marca el campo como faltante (§6).
- Un servicio con una API key del producto envía cualquier `value` y `label` para un campo `HOST`: es un backend del
  propio producto y ya sabe cuáles son válidos.
- El agente en el panel no tiene la lista de obras del cliente. Para un campo `HOST` ve la instantánea y puede
  corregirla escribiendo `value` y `label`; la corrección queda en la historia del ticket.

### 8. Modo contexto: lo que el sistema ya sabe

Un dato de contexto no se le pregunta al cliente. Hay dos clases.

**Contexto del sistema**, que el widget lee solo al enviar, sin que el producto haga nada. No es configurable, no cuenta
en el límite de campos y se guarda en `systemContext`:

- **Página de origen**: `origin + pathname` de `location` y `document.title`. **Nunca** el query string ni el
  fragmento: ahí suelen viajar tokens, correos e ids sensibles (regla de oro 7). El producto puede reemplazarla con el
  atributo `source-page`, para enrutadores con `#` o para dar una ruta más legible (`/obras/:id/planos`); el valor pasa
  por la misma limpieza.
- **Datos técnicos**: navegador y sistema operativo resumidos («Chrome 131 · Windows», no el user agent completo),
  tamaño de la ventana, idioma del navegador y versión del widget.
- La API valida que la URL sea `https` (o `http` de `localhost` en desarrollo) y que su origen esté entre los orígenes
  permitidos del widget ([ADR-0044](0044-origenes-permitidos-del-widget.md)); si no, la descarta sin rechazar el
  ticket. Hasta 2.000 caracteres para la URL y 200 para el título.
- La página de origen es dónde se abrió el ticket, no necesariamente dónde ocurrió la falla. Para lo segundo, un campo
  `MANUAL` («Módulo afectado»).

**Campos `CONTEXT` del producto**, declarados en el catálogo (§2), para lo que solo sabe la aplicación:

- Con `trust: PAGE`, el producto los pasa al widget sin firmar, con el mismo mecanismo que `field-values` (§7):

  ```html
  <!-- Fijo al cargar la página -->
  <tasuke-launcher product-key="..." context='{"appVersion":"4.2.1","environment":"production"}'></tasuke-launcher>
  ```

  ```js
  // En una aplicación de una sola página, cada vez que cambia algo (ruta, módulo, versión)
  document.querySelector('tasuke-launcher').setContext({ appVersion: '4.2.1', module: 'planos' });
  ```

  En una aplicación de una sola página se conecta una vez, en el enrutador o el layout. Es el equivalente de
  `Intercom('update', …)`.
- Con `trust: TOKEN`, el valor solo se lee del token del cliente, en el claim opcional `tasuke_context` (objeto por
  `key`), y la página no puede cambiarlo. Es para lo que tiene que ser confiable, como el plan contratado.
- Sin widget (una aplicación nativa o un backend), los mismos datos van en `context` de `OpenTicket` por la API o el
  SDK. Con una API key del producto se aceptan ambos `trust`: el backend es el propio producto.
- **Solo se guarda lo declarado.** Una clave de `context` o `tasuke_context` que no es un campo `CONTEXT` activo del
  producto, o que llega por el canal equivocado (una clave `TOKEN` en `context`), se descarta sin guardarla y sin
  rechazar el ticket: el producto puede mandar claves antes de que el administrador las declare, y lo que no se declaró
  no queda almacenado (regla de oro 7). Un valor de tipo inválido se descarta igual.
- **Sin firma, solo diagnóstico.** Un campo `PAGE` nunca decide nada: no entra en condiciones de automatizaciones (§13),
  ni en el SLA, ni en permisos. En el peor caso alguien lo falsea y el agente ve un dato raro, sin riesgo.
- Topes: hasta 20 claves por petición y hasta 200 caracteres por valor; lo que excede se descarta.
- Los valores `CONTEXT` se guardan en `customFields` como los demás (§3), con su `trust`. El cliente no los ve ni los
  edita; el agente los ve como «Informado por la página» o «Firmado por el producto», solo lectura.
- Un ticket de correo o de una importación no tiene contexto.

### 9. Página «Formulario» en el panel

Una sola página por producto, en Configuración, junto a «Estados» y «Temas», que reúne todo lo que decide qué ve el
cliente:

- **Temas**: el árbol, para elegir con qué tema se mira el formulario, con el resumen de campos visibles y obligatorios
  de cada uno.
- **Campos**: alta, edición, orden y archivo; tipo, modo de llenado, origen de las opciones y, para el tema elegido,
  la regla `HIDDEN` / `OPTIONAL` / `REQUIRED`, indicando si es propia, heredada (y de qué tema) o por defecto, con
  «Volver a heredar». Las condiciones se muestran en el campo que controlan y en el que controla.
- **Contexto**: los campos `CONTEXT` aparte, con su `trust` y el ejemplo de código para pasarlos.
- **Vista previa del widget**, en vivo: el tema elegido, valores de prueba para las condiciones y, para los campos
  `HOST`, opciones y una selección inicial de prueba. Muestra lo que el cliente ve y si podría enviar el formulario.
- **Aviso de subtema** (§1): cuando un `SELECT` controla otros campos y solo es visible bajo un tema (oculto en todo el
  resto del árbol), la página sugiere convertir sus opciones en subtemas de ese tema.
- **Todo se explica con palabras, no con términos técnicos.** Cada campo dice en una frase qué hace el cliente con él
  («El cliente elige entre sus obras, que manda el producto…»). Bajo las reglas va la frase de la regla elegida
  («Aparece; el cliente no puede enviar sin completarlo»), enlazada al grupo para lectores de pantalla. Un desplegable
  «Qué significa cada regla y cada tipo de campo» define oculto, opcional, obligatorio, heredada, los modos de llenado y
  las opciones fijas. Los valores internos (`SUGGESTED`, `HOST`, `PAGE`) no se muestran.
- Las reglas por tema siguen viéndose en la pantalla «Temas», solo lectura, con un enlace a esta página.

### 10. Widget, vista del cliente, detalle del ticket y SDK

- **Widget** (`<tasuke-new-ticket>`): los campos `MANUAL` y `SUGGESTED` van después del tema y antes del asunto, en el
  orden del catálogo, con sus etiquetas visibles y la marca de obligatorio. Un `SELECT` usa el mismo control que el
  tema; con más de 10 opciones (una lista `HOST` puede traer hasta 200) es una lista con búsqueda: el cliente escribe
  parte del nombre de la opción, sin distinguir mayúsculas ni tildes, y la elige con el teclado o con un clic. Parts: `custom-fields`, `custom-field` y `custom-field-<key>`. En un widget de grupo
  ([ADR-0116](0116-grupos-de-productos-en-el-widget.md)) los campos son los del producto del alias elegido. El elemento
  acepta `field-values`, `context` y `source-page`, y expone `setFieldValues` y `setContext`.
- **Vista del cliente**: los campos con `visibleToCustomer` se muestran en su ticket, y el cliente **puede editarlos**
  después de enviarlo:
  - Solo mientras el ticket no esté en una categoría `SOLVED` o `CLOSED`, ni descartado.
  - Solo los campos con `visibleToCustomer` que no están ocultos para el tema actual. Un campo que no ve, no lo edita.
  - Con las mismas validaciones que al abrir: un campo obligatorio no se puede vaciar, las condiciones se vuelven a
    evaluar, y un campo `HOST` se valida contra las opciones del token de esa petición.
  - El cambio es el mismo `TicketCustomFieldsChanged`, con el contacto como actor, y queda en la historia del ticket.
    No dispara una respuesta ni cambia el estado; el agente asignado recibe un aviso en el panel.
- **Detalle del ticket en el panel**: sección «Campos», editable por todo agente con un rol en el producto, como el tema
  ([ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md)); «No aplican a este tema» plegada;
  «Contexto» solo lectura, con la página de origen como «Creado desde» y los datos técnicos.
- **Bandeja**: filtro por valor de campo y columna opcional (fase 3).
- **Contratos y SDK**: `openTicketRequestSchema` suma `customFields` (objeto `key → value`), `context` (objeto
  `key → value`) y `sourcePage`; las vistas del agente y del cliente suman sus valores (la del cliente, sin contexto).
  El SDK se regenera.

### 11. Mover un ticket de producto ([ADR-0095](0095-mover-un-ticket-a-otro-producto.md))

- El ticket nuevo hereda los valores cuyo `key`, `type` y `fill` existen en el producto destino, y el contexto del
  sistema.
- Los demás siguen en el ticket original, que queda como referencia, y no se copian.

### 12. Datos personales e integraciones (regla de oro 7)

- Un campo `TEXT` lo escribe una persona: se trata como texto escrito por personas. Solo llega a canales internos de
  Slack y solo si la organización activó el contenido de mensajes en integraciones
  ([ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md)), además de tener `sharedWithIntegrations`.
- Los demás tipos llegan a una integración solo con `sharedWithIntegrations`. Para un `SELECT` se envía el `label`. El
  contexto del sistema no llega a ninguna integración.
- Los valores nunca se registran en logs, trazas ni métricas; sí el `fieldId` y el `key`.
- La guía del administrador advierte que ningún campo, y en especial uno `CONTEXT`, es lugar para el correo, el
  teléfono o un documento de identidad del cliente.

### 13. Automatizaciones, búsqueda y analítica

- Las reglas de automatización ([ADR-0085](0085-automatizaciones-de-tickets.md)) pueden usar como condición un campo
  `SELECT`, `CHECKBOX` o `NUMBER` en modo `MANUAL`, `SUGGESTED` o `CONTEXT` con `trust: TOKEN`; nunca uno `PAGE` (§8).
  Su valor sirve como placeholder interno; en un aviso al cliente, solo los campos con `visibleToCustomer`.
- La analítica agrupa por valor de un `SELECT` o un `CHECKBOX`.
- La búsqueda de texto ([ADR-0082](0082-busqueda-de-texto-en-tickets.md)) no indexa los valores en esta propuesta.

### 14. Persistencia y migración

- Staging tiene datos: el catálogo empieza vacío por producto, los tickets existentes no tienen `customFields` ni
  `systemContext`, y ninguna regla `REQUIRED` se aplica a tickets ya abiertos. No hace falta migración de datos; los
  índices nuevos se crean con migración hacia adelante.
- Índice para el filtro de la bandeja sobre `customFields.fieldId` y `customFields.value` (fase 3).

### 15. Fases

1. **Contexto del sistema** (§8, primera parte): página de origen y datos técnicos. Es chica, no depende del catálogo y
   da valor inmediato al piloto.
2. **Catálogo, reglas por tema, condiciones y página «Formulario»** (§2 a §6, §9, §10): campos `MANUAL` de los cinco
   tipos con `SELECT` estático, en el widget, el panel y el SDK, con la edición del cliente.
3. **Opciones y contexto del producto** (§7 y §8, segunda parte), filtros de la bandeja, automatizaciones y analítica
   (§13), mover de producto (§11) y `MULTI_SELECT`.

## Alternativas consideradas

- **Campos en el contacto o la empresa** (estilo *user fields* de Zendesk): un cliente tiene varias obras y la que
  importa cambia en cada ticket. Sirve para otros datos, no para este; queda fuera.
- **Etiquetas** ([ADR-0091](0091-etiquetas-de-tickets-y-empresas.md)): sin tipo, sin valor, sin obligatoriedad y sin
  intervención del cliente.
- **Obligatoriedad dentro del campo**, sin reglas por tema: no resuelve «obligatorio en Incidencia técnica, oculto en
  Nueva obra».
- **Formularios aparte del tema** (estilo *ticket forms* de Zendesk): suma un segundo eje que el cliente tendría que
  elegir. El tema ya es ese eje en Tasuke; la página «Formulario» (§9) es solo la vista que reúne sus reglas.
- **Condiciones libres entre campos** (que también oculten, con cualquier tipo y profundidad): permiten armar un segundo
  temario y hacen que la regla final de un campo sea difícil de explicar.
- **Texto libre para el `projectId`**: el cliente no conoce el id y lo escribe mal.
- **Solo precarga, sin lista**: el cliente no puede corregir la obra si abre el ticket desde otra pantalla.
- **Tasuke consulta las obras al producto** (puerto de búsqueda hacia el producto): reintroduce la dependencia que
  [ADR-0023](0023-identidad-del-cliente-en-el-widget.md) quitó al eliminar `UserDirectoryPort`. El token ya llega
  firmado en cada petición.
- **Valor inicial firmado en el token**: el token no sabe en qué pantalla está el cliente, y emitir uno por pantalla
  complica la integración. La selección inicial es solo una sugerencia, y la validación contra la lista firmada basta.
- **Contexto como campo oculto precargado**: mezcla lo que el cliente decide con lo que el sistema informa, y un valor
  sin firma terminaría decidiendo reglas. Un modo propio deja claro quién puso el dato y cuánto se puede confiar en él.
- **Guardar el contexto que llegue, declarado o no**: cómodo para el producto, pero guarda datos que nadie pidió,
  incluidos personales por descuido.
- **Guardar la URL completa o el user agent completo**: exponen tokens y datos que no hacen falta.
- **`MULTI_SELECT` desde la fase 2**: ver §2.

## Consecuencias

- Cada producto pide los datos de su negocio sin cambios de código, y el temario decide qué se pide.
- El piloto identifica la obra afectada sin preguntar, con la lista de obras del cliente y la actual ya elegida, y el
  agente ve desde dónde y con qué versión se abrió el ticket.
- El producto que quiera opciones o contexto propios tiene que agregar los claims `tasuke_fields` o `tasuke_context` al
  token y pasar `field-values` o `context` al widget; sin eso, esos campos no aparecen.
- El formulario del widget crece: el límite de 20 campos, las condiciones acotadas y la vista previa ayudan a que no se
  desborde.
- Los tickets de correo pueden quedar con campos obligatorios vacíos, y el panel tiene que mostrarlo.
- Los importadores ([ADR-0078](0078-importador-de-tickets-desde-zendesk.md)) podrán mapear los campos personalizados de
  Zendesk a este catálogo más adelante.

## Notas de implementación

- §10: el formulario del cliente se lee con `GET /v1/me/form`: los campos `MANUAL` activos del producto y las reglas de sus
  temas activos, para que el widget lo resuelva en el navegador. En un widget de grupo (ADR-0116) el widget nombra el alias
  elegido, `GET /v1/me/form?aliasId=…`, porque ADR-0116 §9 nunca expone el producto: la API resuelve el producto del alias
  y comprueba que el alias es del grupo y que el grupo lo ofrece. Sin alias responde 422 `CUSTOMER_FORM_REQUIRES_ALIAS`, y
  con uno que no se ofrece (o desde el widget de un producto), 422 `ALIAS_NOT_AVAILABLE`.
- §3: los errores por campo no van en `errors[]`, reservado a la validación de la petición, sino en el miembro de
  extensión `customFieldErrors: [{ key, reason }]` de los 422 `CUSTOM_FIELD_NOT_AVAILABLE` y `CUSTOM_FIELD_INVALID`.
  `reason` es un código fijo (`TYPE`, `EMPTY`, `TOO_LONG`, `MULTILINE`, `INVALID_DATE`, `NOT_AN_OPTION`, `REQUIRED`,
  `NOT_AVAILABLE`), nunca el valor.
- §3, §10: los valores de un ticket nuevo se guardan al abrirlo, sin un `TicketCustomFieldsChanged` (y `TicketOpened` no
  los nombra); ese evento lo registran las ediciones. El agente edita con `PUT /v1/tickets/{id}/custom-fields` (también en `SOLVED`; 409
  `TICKET_NOT_MODIFIABLE` en un `CLOSED` o descartado) y el cliente con `PUT /v1/me/tickets/{id}/custom-fields` (409
  `CUSTOM_FIELDS_NOT_EDITABLE` en `SOLVED`, `CLOSED` o descartado, sin decir cuál). Un campo oculto o archivado no se edita:
  su valor se conserva. Un campo que pasó a ser obligatorio no se exige al editar otros.
- §10: el aviso al asignado es el tipo de aviso personal `CUSTOMER_FIELDS_CHANGED`, con el ticket y sin los valores ni los
  nombres de los campos.
- §5: el resolvedor del formulario del navegador vive en `@tasuke/sdk` (`custom-field-form.ts`); lo usan el widget y la
  vista previa de la página «Formulario». Se prueba con los mismos vectores que el resolvedor de la API
  (`packages/contracts/src/fixtures/custom-field-form-vectors.json`).
- §12 (fase 2): ningún valor llegaba a una integración, tenga o no `sharedWithIntegrations`; la página ofrecía la opción,
  apagada por defecto. La fase 3 los envía a Slack (ver abajo).

Fase 3 (decisiones del dueño del producto del 2026-11-20):

- §7, §8: las claves de `tasuke_fields` y `tasuke_context` son planas también en el token de un grupo (ADR-0116): una clave
  vale para el producto que el cliente elija, y un producto que no la declara la ignora.
- §7: el claim se valida después de firma, emisor, audiencia y expiración: hasta 20 claves por claim, 200 opciones por
  campo, `value` de 1 a 100 y `label` de 1 a 120 caracteres, un valor de contexto de texto de hasta 200 o un número, y un
  tope de 16 KiB para todo `tasuke_fields` serializado. Un claim que no cumple rechaza el token con el 401 genérico de
  cualquier credencial que no sirve (razón `INVALID_FIELD_CLAIMS`, solo interna). Las claims nunca entran en el `ActorRef`
  ni se guardan en el contacto.
- §7: el widget nunca decodifica el JWT. `GET /v1/me/form` devuelve los campos `MANUAL` y `SUGGESTED` y, en cada campo
  `HOST`, las opciones que firmó el token verificado de esa misma petición; un campo `HOST` sin opciones en el token no está
  en el formulario.
- §7: un servicio con API key o un agente envían el valor de un campo `HOST` como `{ value, label }` (en `MULTI_SELECT`, una
  lista de ellos); los demás valores siguen siendo escalares. Al servicio se le sigue exigiendo un campo `HOST` `REQUIRED`.
- §8: un campo `CONTEXT` es `TEXT` (una línea, hasta 200), `NUMBER` o `SELECT` con opciones estáticas del catálogo; un valor
  fuera de ellas se descarta. Una clave `CONTEXT` enviada en `customFields` se rechaza como `NOT_AVAILABLE`, porque el
  formulario nunca la ofrece; el contexto va solo en `context`.
- §2: `MULTI_SELECT` admite opciones estáticas (hasta 100) u `HOST`, en `MANUAL` o `SUGGESTED`, nunca `CONTEXT`. El valor es
  una lista no vacía de `value` distintos con una lista de `label` como instantánea. Uno estático puede controlar una
  condición («contiene X»), que solo sube la regla con los mismos dos niveles; analítica fuera (ver abajo).
- §13: las condiciones de automatización (`CUSTOM_FIELD`) son «es» y «no es» para `SELECT` y `CHECKBOX`, «incluye» para
  `MULTI_SELECT` y «es», «mayor que» y «menor que» para `NUMBER`; nunca un campo `CONTEXT` con `trust: PAGE`, `TEXT` ni
  `DATE` (422 `AUTOMATION_RULE_CUSTOM_FIELD_UNAVAILABLE` al guardar). Un disparador nuevo, «Cuando se modifican los campos»,
  corre con `TicketCustomFieldsChanged`. No hay acción que cambie un campo. Las plantillas de reglas y las respuestas
  rápidas aceptan `{{ticket.fields.<key>}}`: en un aviso o una respuesta al cliente, solo los campos con
  `visibleToCustomer`; en una nota, todos menos los `CONTEXT` con `trust: PAGE`.
- §13: la analítica por campo queda fuera de esta fase; la decidirá un ADR futuro de informes personalizados de tickets
  (todos los informes salvo el de CSAT, que queda aparte por su contexto).
- §10, §14: el filtro de la bandeja va dentro de un solo producto (sin `productId`, 422
  `CUSTOM_FIELD_FILTER_NEEDS_PRODUCT`): `is` para `SELECT` y `CHECKBOX`, `includes` (cualquiera de las opciones elegidas)
  para `MULTI_SELECT` y rangos `gte`/`lte` para `NUMBER` y `DATE`; nunca `TEXT`. La columna sigue el mecanismo de la
  bandeja (la dirección de la página), sin persistencia nueva. El índice multivalor `{ tenantId, customFields.fieldId,
  customFields.value }` se crea con la migración `2026-11-20-001-ticket-custom-field-values-index`. Para un campo de la
  organización el filtro no exige producto: ver [ADR-0120](0120-catalogo-de-campos-de-la-organizacion.md) §8.
- §11: mover o dividir un ticket hacia otro producto (ADR-0095) hereda igual: la misma `key` activa con el mismo `type` y
  `fill` (y el mismo `trust` en `CONTEXT`). Un valor de opción además necesita el mismo `source`; en `STATIC`, cada valor
  tiene que ser una opción del destino y toma su `label`. El contexto del sistema sigue como en la fase 1: se copia al
  mover, no al dividir.
- §12: los valores con `sharedWithIntegrations` aparecen solo en el mensaje padre del hilo del ticket y en el del hilo de
  la derivación en el canal del equipo, nunca en resúmenes ni en un canal `external`. Un `TEXT` además necesita el
  contenido de mensajes de ADR-0070 encendido; un `SELECT` o `MULTI_SELECT` envía sus `label`; un `CONTEXT` con
  `trust: PAGE` y el contexto del sistema nunca salen. Cuando cambian los valores (`TicketCustomFieldsChanged`, que toma
  número en el hilo del ticket como los demás hechos), la tarea del hilo vuelve a componer cada mensaje padre ya publicado
  en un canal interno elegido para el producto o para un equipo, igual que al abrirlo y con los datos de ese momento, y lo
  edita con `chat.update`. No abre hilos ni publica mensajes. No toca un canal `external`, un canal que ya no está
  elegido (el de triage) ni uno elegido para varios equipos o para el producto y un equipo a la vez. El inbox del
  consumidor evita una segunda edición si el evento se entrega de nuevo, y los valores nunca se registran en los logs.
- §8, §3: el contexto del sistema y el texto de los valores `TEXT` (con cualquier `fill`) son datos personales: una ruta o
  un título de página pueden nombrar a una persona, y los datos técnicos ayudan a identificarla. Por eso se guardan en el
  `pii` del ticket (`pii.systemContext` y `pii.customFieldTexts`, con `fieldId`, `value` y `label`, en el orden de los
  valores), junto al asunto y al extracto. Así el anonimizador futuro (ADR-0021, Fase 4) los borra en una sola
  actualización. La entrada de cada valor en `customFields` conserva su lugar, `fieldId`, `key`, `type`, `fill` y `trust`.
  Los valores estructurados (opciones, números, fechas, casillas, también los `CONTEXT`) siguen ahí, porque los leen el
  filtro y su índice. La migración `2026-11-21-001-ticket-personal-context-under-pii` mueve los datos existentes. El
  repositorio también lee la forma anterior, la de un documento sin migrar o escrito por un pod más antiguo durante un
  despliegue gradual.

## Preguntas abiertas

Ninguna por ahora.
