# ADR-0145: Pedir por correo los campos que faltan en un ticket

- Estado: Aceptada (2026-12-14)
- Implementación: Completa
- Decidida por: el dueño del producto, que la aceptó el 2026-12-14. Ese día preguntó si se puede «solicitar la información de estos
  campos para tickets que llegan a un correo al momento de categorizarlos» y «sugerir crear/editar una automatización
  para responder el correo solicitando la información de los campos». Después pidió redactar el ADR con las dos etapas
  y decidió cambiar la regla de oro 1, que la etapa 2 necesita (§10); incluir en ella el botón «Pedir al cliente» (§8);
  mostrar en la página también los campos opcionales, al final y con los obligatorios señalados (§6); y que nunca se le
  pida al cliente un dato como `projectId` o `companyId`.
- Fecha: 2026-12-14
- Modificada por: [ADR-0152](0152-pagina-formulario-mas-clara.md) (§4: la sugerencia se muestra solo en el tema
  elegido, y también dice qué regla pide los campos cuando ya hay una),
  [ADR-0163](0163-marca-y-paginas-publicas.md) (§6: la apariencia, los textos y el script opcional; agregar y reemplazar
  después de enviar; §10: la frase de la regla de oro 1),
  [ADR-0194](0194-cuarentena-para-los-archivos-de-los-clientes.md) (si el antivirus no responde, los archivos se guardan retenidos)
- Modifica a:
  - [ADR-0048](0048-canal-de-correo.md) (§8: el correo de una respuesta puede llevar el enlace)
  - [ADR-0085](0085-automatizaciones-de-tickets.md) (§2: una condición nueva; §3: variables nuevas del aviso al cliente)
  - [ADR-0118](0118-campos-personalizados-del-ticket.md) (§6: qué pasa con un correo al que le faltan campos; §9: la
    sugerencia en «Formulario»; §13: los campos en las automatizaciones)
  - [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (§11: un campo de archivo cuenta para la condición nueva;
    «Fuera de alcance»: la página para subir el archivo y el botón «Pedir al cliente»)
  - la regla de oro 1 de `CLAUDE.md`, solo por la etapa 2 (§10)
- Relacionada con: [ADR-0016](0016-api-first-y-consumidores.md) (API), [ADR-0017](0017-roles-y-permisos.md) (roles),
  [ADR-0042](0042-temas-jerarquicos.md) (temas), [ADR-0049](0049-adjuntos.md) y
  [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (archivos del cliente),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) (condiciones y límite de los avisos),
  [ADR-0052](0052-instalacion-sin-friccion.md) (clave de sellado),
  [ADR-0061](0061-rebotes-del-correo-saliente.md) (reenviar una respuesta), [ADR-0086](0086-encuesta-csat.md) (página
  pública con enlace firmado), [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (mover), las reglas de oro 1, 3, 4, 7,
  9 y 10

**En resumen:** cuando un agente categoriza un ticket que llegó por correo, una automatización le pide al cliente los
campos obligatorios que faltan.

| Etapa | Qué agrega | Cómo responde el cliente | Quién llena los campos |
|---|---|---|---|
| 1 | La regla sabe qué campos faltan y los nombra; «Formulario» sugiere crearla o editarla | Contesta el correo | El agente |
| 2 | El correo lleva un enlace a una página con esos campos; el agente también puede mandarlo con un botón | Completa la página | El cliente |

La etapa 1 sirve sola y se puede publicar antes. La etapa 2 se apoya en ella.

## Contexto

El formulario de un tema pide datos y archivos, pero solo lo ve quien abre el ticket desde el widget. Un correo abre el
ticket sin esos datos y el panel marca «Faltan campos obligatorios» (ADR-0118 §6). Desde ahí, el agente los pide a mano.

Una parte ya se puede automatizar sin desarrollo, con una regla por tema:

| Parte | Valor |
|---|---|
| Disparador | Cuando cambia el tema |
| Condiciones | Canal es Correo, y Tema es «Cobros» |
| Acción | Enviar aviso al cliente, con los datos escritos a mano en la plantilla |

Esa regla tiene cuatro límites:

1. **La lista se escribe a mano.** Si cambia el formulario, el aviso sigue pidiendo lo anterior.
2. **Hace falta una regla por tema**, porque cada tema pide campos distintos.
3. **No sabe si falta algo.** Pide los datos aunque el agente ya los haya cargado.
4. **La respuesta no llena ningún campo.** El agente copia los datos y asigna los archivos con «Elegir de la
   conversación» (ADR-0143 §8).

La etapa 1 resuelve los tres primeros y la etapa 2, el cuarto.

## Decisión

### Qué campos se le piden al cliente

**Solo los que únicamente la persona sabe.** El modo de llenado de cada campo ya lo dice (ADR-0118 §2):

| Campo | Ejemplo | ¿Se le pide? |
|---|---|---|
| Manual: texto, número, fecha, casilla, lista con opciones fijas o archivo | Número de factura, foto del daño | Sí |
| Sugerido: el producto deja un valor probable | `companyId` | No |
| Lista con opciones «Del sitio»: las manda el producto para cada cliente | «Obra» (`projectId`) | No |
| Contexto: lo manda el producto | Versión de la app, plan | No |

Quien escribe por correo no pasa por el producto, así que nadie le sugiere un valor ni le ofrece sus opciones. Pedirle
esos campos lo obligaría a escribir un identificador que no conoce. No se nombran en el correo ni en la página. Si uno es
obligatorio y está vacío, el panel lo sigue marcando y **lo completa el agente**.

Un campo que se le pide **falta** cuando está activo, es obligatorio para el tema actual, con las condiciones entre campos
ya evaluadas, y no tiene valor. Un ticket sin tema usa la regla por defecto de cada campo (ADR-0118 §4). El cálculo vive en
un único lugar de la API, y lo usan la condición, el aviso, el botón y la página.

## Etapa 1: la automatización conoce el formulario

### 1. Una condición nueva: «Campos obligatorios del cliente»

- Vale **«Faltan»** o **«Completos»**:
  `{ field: 'CUSTOMER_REQUIRED_FIELDS', operator, value: 'MISSING' | 'COMPLETE' }`.
- Mira solo los campos que se le piden al cliente. Un `projectId` obligatorio vacío no dispara el pedido ni impide que
  los demás cuenten como completos.
- Sirve con cualquier disparador, por evento o por tiempo, y en «todas» o en «alguna».
- Se evalúa con el ticket como está cuando le toca el turno a la regla, como las demás condiciones. Si una regla anterior
  de la misma lista y del mismo disparador cambió el tema, esta ya ve los campos del tema nuevo.

### 2. Una variable nueva: la lista de los campos que faltan

`{{ticket.missingFields}}` se reemplaza por una línea por campo obligatorio que falta, en el orden del formulario: el
nombre, la ayuda si tiene y, en un campo de archivo, cuántos admite y de qué tipo. Por ejemplo:

> - Número de factura: está arriba a la derecha del documento
> - Copia de la factura: hasta 3 archivos, imágenes o PDF

- Solo lleva **lo que el administrador escribió para el cliente** y el widget ya muestra: nunca el valor de un campo, el
  contenido de un mensaje ni un dato interno. Cumple la regla de oro 1 sin cambiarla.
- Vale en el aviso al cliente con cualquier disparador. En una nota interna no hace falta: el panel ya muestra la lista.
- No nombra los opcionales: el correo queda corto y claro sobre lo que hace falta. Los ofrece la página (§6).
- La lista se arma **al enviar**, no cuando se dispara la regla.

### 3. Cuándo no se envía

Un aviso con esta variable mantiene las condiciones de hoy (solo tickets de correo, remitente autenticado, como mucho 3
por dirección, producto y regla en 24 horas) y suma dos:

| Situación al enviar | Resultado |
|---|---|
| Ya no falta ningún campo | Omitido (`NO_MISSING_FIELDS`) |
| Todos los que faltan ya se pidieron en ese ticket | Omitido (`ALREADY_REQUESTED`) |

La segunda evita repetir el pedido cuando el tema cambia varias veces. **No se aplica a las reglas por tiempo**: así el
administrador puede escribir un recordatorio, como «esperando al cliente hace más de 2 días y faltan campos».

Para saber qué se pidió, cada envío deja una **solicitud** (`FieldRequest`): ticket, contacto, regla, ids de los campos y
fecha. Nunca guarda los nombres, los valores, el texto ni la dirección.

La prueba de una regla ([ADR-0148](0148-prueba-e-historial-de-las-automatizaciones.md) §5) consulta estas mismas
condiciones, leídas en un solo lugar, y no pide nada.

### 4. La sugerencia en «Formulario»

La página indica en cada campo si se pide por correo, con el motivo cuando no: «No se pide por correo: las opciones las
manda el producto». Así el administrador lo revisa antes de encender nada.

Cuando el producto recibe correo y un tema tiene campos obligatorios para pedir que ninguna regla encendida pide, la
página lo dice junto a ese tema:

| Qué encuentra | Qué ofrece |
|---|---|
| Ninguna regla usa la lista de campos que faltan | «Crear automatización» |
| Una regla la usa, pero está apagada o no alcanza a ese tema | «Editar «nombre de la regla»» |
| Una regla avisa por correo al cambiar el tema, con los datos escritos a mano | «Editar «nombre de la regla»», para pasarla a la lista automática |

- El botón abre el editor **con la regla ya armada y sin guardar**. El administrador la revisa, la cambia si quiere y la
  guarda. El sistema nunca crea, edita ni enciende una regla por su cuenta: es comunicación con el cliente.
- Es una línea informativa, no una alerta. Un producto que no quiera pedir datos por correo puede ignorarla.
- La calcula el panel con las reglas y el formulario que ya lee de la API. La ve quien administra los dos,
  `PRODUCT_ADMIN`.

La regla sugerida es una sola para todos los temas:

| Parte | Valor |
|---|---|
| Nombre | Pedir los datos que faltan |
| Disparador | Cuando cambia el tema |
| Condiciones | Canal es Correo, y Campos obligatorios del cliente: Faltan |
| Acción | Enviar aviso al cliente |

> Hola {{contact.firstName}}: para avanzar con tu consulta {{ticket.number}} necesitamos estos datos:
>
> {{ticket.missingFields}}
>
> Responde a este correo con la información y los archivos.

El texto sale en el idioma del cliente del producto, español o inglés, como los demás avisos sugeridos. El administrador
puede sumar «Cambiar estado» a una categoría de espera. El aviso solo no cambia el estado.

## Etapa 2: un enlace para completar los campos

### 5. Una variable nueva: el enlace

- `{{ticket.missingFieldsLink}}` lleva a una página donde el cliente completa los campos que faltan. Se puede usar en las
  mismas plantillas que la lista, sola o junto a ella. Para un aviso con el enlace valen también las condiciones de §3.
- El texto sugerido pasa a ofrecer los dos caminos: «Complétalos aquí: {{ticket.missingFieldsLink}}» y, en otro párrafo,
  «También puedes responder a este correo.» El enlace cierra su línea para que ningún programa de correo le sume un punto.
  Las reglas ya guardadas no cambian; «Formulario» sugiere agregarles el enlace.
- El enlace es corto, porque el aviso de una regla sale en texto plano y el cliente lo ve entero:
  `https://desk.example.com/v1/public/field-requests/k7Qm2xVn9RtB4sLw8YpZcA`.
- El enlace existe **solo en el correo que sale**. Se arma al enviar y no se guarda en el ticket, así que no aparece en el
  panel ni llega a Slack, Linear o los clientes MCP. La API guarda solo un hash de su código (§9).
- Si el cliente responde citando ese correo, la API quita el enlace del texto que guarda y de la copia del correo
  original. Un correo que el cliente adjunta como archivo se guarda como llegó: es un archivo suyo y no se modifica.

### 6. La página

La sirve la API como la de la encuesta (ADR-0086 §3): HTML mínimo, sin JavaScript, en español o inglés y con el nombre del
producto.

- **Se ve como el widget del producto** (ADR-0107 §18 y §22): sus colores, sus bordes, su tema claro u oscuro y su logotipo,
  sobre el color del encabezado para el que se cargó. No hay nada más que configurar. Un producto inactivo, o un enlace que
  no sirve, o si la apariencia no se puede leer, usa la de Tasuke: el formulario se muestra igual.

- **Muestra** el producto, el número del ticket y los campos vacíos **al abrirla**, con su ayuda, sus opciones y, en los de
  archivo, cuántos y de qué tipo. Nada más: ni la conversación, ni el nombre del cliente, ni los valores que el ticket
  ya tiene.
- **Primero los obligatorios, cada uno con la marca «Obligatorio». Al final, los opcionales**, bajo el título «Opcional:
  si los tienes, nos ayudan a avanzar». Cada grupo sigue el orden del formulario.
- **Abrirla no guarda nada.** Solo el botón «Enviar» lo hace, así un escáner de correo no cambia el ticket.
- **Guarda lo que llegó bien y vuelve a mostrar lo que falta**, con el error de cada campo y, arriba, la lista de los que
  hay que corregir, con un enlace a cada uno. La página empieza en esa lista. Si una respuesta vuelve
  obligatorio otro campo, aparece en ese momento entre los obligatorios. El cliente puede completarla en varias veces, y la
  página se lo dice.
- **Un opcional vacío nunca frena el envío.** Cuando no queda ningún obligatorio, la página agradece y no insiste.
- **Solo llena campos vacíos.** Si el agente completó uno mientras tanto, conserva el valor del agente.
- **Los campos que no se le piden al cliente no aparecen**, sean obligatorios u opcionales.

| Estado del ticket o del enlace | Qué ve el cliente |
|---|---|
| Faltan obligatorios | El formulario, con los opcionales vacíos al final |
| Solo quedan opcionales vacíos | «Ya tenemos lo necesario», y los opcionales por si quiere agregar algo |
| No queda ningún campo vacío | «Solicitud completa», y que ya puede cerrar la página |
| El enlace venció, el ticket está resuelto, cerrado, descartado o movido, o cambió su contacto | «Este enlace ya no está disponible», sin decir por qué, y que responda al correo si todavía necesita enviar algo |

### 7. Qué pasa en el ticket

- Es el mismo cambio que hace el cliente desde el widget (ADR-0118 §10 y ADR-0143 §7): `TicketCustomFieldsChanged`, con
  **el contacto del ticket como actor** (regla de oro 3). El historial dice que fue desde el enlace.
- A diferencia del widget, admite también los campos que el cliente no ve después de enviar. Son los mismos que ese
  formulario pide al abrir un ticket, y la página nunca muestra su valor.
- El agente asignado recibe el aviso del panel de siempre. No es una respuesta: no cambia el estado, no reabre el ticket
  y no cuenta para el SLA.
- Para mover el ticket cuando el cliente termina, se escribe una regla: «Cuando se modifican los campos» y «Campos
  obligatorios del cliente: Completos» → cambiar el estado o avisar al asignado.
- **Los archivos** pasan por las mismas reglas que los del widget: tipo detectado por el contenido, escáner, 10 MB por
  archivo, categorías y máximo del campo, y el cupo de 10 archivos y 25 MB entre todos los campos (ADR-0143 §5).

### 8. El botón «Pedir al cliente»

Sirve cuando no hay una regla encendida o cuando el cliente respondió y le faltó un dato. Está junto a «Faltan campos
obligatorios», en el detalle del ticket.

1. El agente lo presiona y se abre el compositor de respuesta, con un texto sugerido que nombra los campos que faltan y
   la marca «Incluye el enlace para completar los campos».
2. Edita el texto como cualquier respuesta. Puede quitar la marca y enviar solo el texto.
3. Al enviar, el correo lleva debajo del texto un bloque fijo con el enlace.

- **Es una respuesta normal**, por `ReplyToCustomer`: la misma autorización, la ventana para deshacer, la firma, el estado
  y la primera respuesta del SLA al entregarse (reglas de oro 1 y 4).
- **El enlace no está en el texto, es una opción de la respuesta.** El mensaje guarda solo que lo pidió, y el canal de
  correo agrega el enlace al enviar. El agente tampoco lo ve, así no puede responder en nombre del cliente. En la
  conversación, la respuesta dice «Con enlace para completar los campos».
- La solicitud nace al enviarse el correo, no antes: deshacer la respuesta no deja ningún enlace. Reenviarla (ADR-0061)
  crea uno nuevo, con sus 14 días.
- Si al enviar ya no falta ningún campo obligatorio, la respuesta sale igual, sin el bloque. Sin una clave de sellado el
  enlace no se puede armar: la API rechaza la respuesta con la marca (409 `FIELD_REQUEST_LINK_UNAVAILABLE`), y el agente
  la envía sin ella.
- Una solicitud del agente cuenta para §3: una regla por evento no vuelve a pedir esos campos. El agente, en cambio,
  puede pedirlos las veces que quiera.
- **Las personas en copia de una respuesta también reciben el enlace.** Pueden completar los campos, y el cambio queda a
  nombre del contacto. Por eso el historial dice que se hizo desde el enlace.
- Solo aparece en tickets de correo sin resolver (con el ticket resuelto el enlace no abre, §6) y para quien puede
  responder al cliente. El texto sugerido sale en el idioma de los correos del producto, y nunca reemplaza un borrador. Las respuestas desde Slack o Linear y la
  respuesta común a varios tickets no lo ofrecen. Tampoco aparece si lo único que falta lo completa el agente.

### 9. Seguridad del enlace

Quien tenga el correo puede usar el enlace, igual que podría responderlo. Estas medidas limitan lo que eso permite:

| Riesgo | Medida |
|---|---|
| Alguien en copia, o a quien le reenvían el correo, abre el enlace | La página no muestra datos del ticket, y solo se pueden llenar campos vacíos |
| El enlace queda en un correo viejo | Vence a los 14 días, como la encuesta, o antes si el ticket se resuelve |
| Se usa el código para otra cosa | Vale para una sola solicitud y solo en esta página; no es un token de cliente ni de agente (regla de oro 10) |
| Se adivina o se falsifica | 22 caracteres con 128 bits, derivados de la solicitud con una clave propia que sale de la clave de sellado (ADR-0052) |
| Alguien lee la base de datos | Solo está el hash SHA-256 del código: con él no se puede abrir la página |
| Abuso de la página o de las subidas | Límite de solicitudes por dirección de red, y el de subidas por contacto de ADR-0111 §3 |
| El código se filtra | No se guarda en caché, no viaja en el `Referer` y no se escribe en logs, trazas ni métricas |

El código no dice nada por sí mismo. De qué solicitud y de qué organización es lo responde `field_request_links`, en la base
del directorio global (ADR-0030 §3), porque la página no nombra ninguna organización. Cada entrada tiene el hash del código,
los dos ids y el vencimiento, y MongoDB la borra cuando vence. Una entrada sola no abre nada: la solicitud tiene que
existir, y nace cuando el correo sale.

El código se deriva de la solicitud, en lugar de sortearse, para que todos los intentos de enviar un mismo correo lleven el
mismo enlace. Si el primero salió y no se supo, el enlace que ya tiene el cliente funciona igual. Cambiar la clave de
sellado no rompe los enlaces enviados.

El guard de la ruta solo busca de qué solicitud es el código y fija la organización. El caso de uso lee la solicitud, decide
si ese ticket todavía admite el cambio y arma el actor, que es el contacto del ticket (regla de oro 9).

Sin clave de sellado no se puede armar un enlace: un aviso que lo lleva no sale (omitido, `LINK_UNAVAILABLE`), para no
enviar un correo con un hueco en su lugar.

### 10. La regla de oro 1

Hoy dice que la encuesta es el único aviso que recoge datos del cliente por una página pública. La etapa 2 agrega otro,
así que esa frase tiene que cambiar. El dueño del producto aceptó el cambio el 2026-12-14. Este es el texto para
`CLAUDE.md`, aplicado al aceptar el ADR:

> …and the ADR-0086 satisfaction survey (an admin-authored template limited to its allowed placeholders plus the survey
> link). Only two public pages collect customer input: that survey's, and the ADR-0145 page, whose link travels in an
> ADR-0085 rule notice or in a reply. That page only fills empty form fields of the ticket and never shows a ticket
> value or message.

Lo demás no cambia: los avisos salen por su propio puerto, nunca por `ReplyToCustomer`, y no llevan mensajes ni datos
internos. El enlace del botón sale en una respuesta, por `ReplyToCustomer`, como cualquier otra.

## Contratos y datos

| | Etapa 1 | Etapa 2 |
|---|---|---|
| Reglas | Condición `CUSTOMER_REQUIRED_FIELDS`; variable `ticket.missingFields` | Variable `ticket.missingFieldsLink` |
| Respuestas | Sin cambios | `POST /v1/tickets/:id/replies` suma `requestMissingFields`, opcional |
| API | Sin rutas nuevas | `GET` y `POST /v1/public/field-requests/:token` (HTML) |
| Datos | Colección nueva para las solicitudes | Las solicitudes suman el vencimiento y la respuesta que las originó; el mensaje, si pidió el enlace. Colección nueva `field_request_links`, en el directorio global |
| Migración | Ninguna: las reglas y los tickets guardados no cambian | Ninguna |

`openapi.json` y el SDK se regeneran. Un consumidor generado antes no conoce la condición nueva. El proxy de cada
instalación tiene que admitir en la API peticiones del tamaño del cupo de los campos, 25 MB por defecto; la guía de
instalación lo dirá.

## Consecuencias

- Un producto pide los datos de todos sus temas con una sola regla, que sigue al formulario cuando cambia.
- Con la etapa 1, el agente todavía copia los datos. Con la etapa 2, solo lo hace si el cliente responde el correo en
  lugar de usar el enlace.
- Los campos que dependen del producto, como la obra, los sigue completando el agente en los tickets de correo.
- **La regla depende de que el campo esté bien configurado.** Un `companyId` creado como «Manual» se pide por correo, igual
  que hoy lo pide el widget. El modo no cambia una vez creado el campo (ADR-0118 §2): para corregirlo hay que archivarlo
  y crear otro. La indicación de «Formulario» (§4) ayuda a detectarlo.
- El aviso de una regla **no cuenta como primera respuesta** (regla de oro 4): el reloj del SLA sigue hasta que un agente
  responde, o hasta que el ticket pasa a un estado que lo pausa. Lo que manda el botón sí cuenta, porque es una respuesta.
- Si el tema lo pone una regla, «Cuando cambia el tema» no se dispara, porque una regla no dispara otras (ADR-0085 §4).
  En ese caso, la regla que pide los datos usa el mismo disparador que la que pone el tema y va después en la lista. La
  guía lo explicará.
- Los tickets del widget y de la API siguen sin recibir avisos por correo. Uno abierto por un servicio sin sus archivos
  (ADR-0143 §6) queda marcado, como hoy.
- La API suma una segunda superficie pública, la primera que recibe archivos sin sesión. Por riesgo, la etapa 2 lleva
  revisión de seguridad propia.

## Alternativas consideradas

- **Una plantilla por tema, sin desarrollo:** es lo que se puede hacer hoy. Sirve para pocos temas, con los límites del
  Contexto.
- **Que el sistema pida los datos siempre, sin una regla:** sería comunicación con el cliente que nadie encendió. Con una
  regla, cada producto decide el texto, los temas y el momento.
- **Crear la regla encendida al marcar un campo como obligatorio:** tiene el mismo problema, y sorprende a quien solo
  editaba el formulario del widget.
- **Leer los datos de la respuesta del cliente** (por formato o con IA): evita la página, pero puede guardar un dato
  equivocado sin que nadie lo note, y no resuelve a qué campo va cada archivo. Se puede sumar después como sugerencia
  para el agente.
- **Nombrar los campos con opciones del producto y pedir que los respondan por correo:** un cliente puede saber el nombre
  de su obra, pero no su identificador, y el pedido confunde más de lo que ayuda.
- **Excluir campos por su nombre** (`projectId`, los que terminan en `Id`): adivina. El modo de llenado dice lo mismo sin
  equivocarse con las claves de cada producto.
- **Un interruptor por campo, «Pedir por correo»:** es una opción más para configurar en cada campo, y el modo ya la
  responde. Se puede sumar si aparece un campo manual que el widget deba pedir y el correo no.
- **Poner el enlace en el texto de la respuesta:** quedaría guardado en el mensaje, a la vista de los agentes, y llegaría
  a Slack, Linear y los clientes MCP cuando reciben los mensajes. Habría que ocultarlo en cada lugar.
- **Un enlace firmado que lleva sus datos adentro, como el de la encuesta:** no necesita guardar nada, pero suma unos 260
  caracteres. En un aviso de texto plano el cliente ve toda esa dirección, y puede parecerle sospechosa. La encuesta no
  cambia con este ADR.
- **Que el botón mande un aviso del sistema, sin pasar por el compositor:** el agente no podría ajustar el texto ni
  deshacerlo.
- **Que el cliente entre al widget para completarlos:** quien escribe por correo puede no tener cuenta en el producto.
- **Una página del panel:** el panel no tiene páginas públicas (ADR-0012).
- **Mostrar en la página los valores ya cargados, para corregirlos:** cualquiera con el correo los vería. Para corregir,
  el cliente responde el correo.

## Entrega

1. **Etapa 1, API:** el cálculo de los campos que faltan, la condición, la variable y las solicitudes.
2. **Etapa 1, panel:** la condición y la variable en el editor de reglas, y la sugerencia en «Formulario».
3. **Etapa 2, API:** el enlace, la página, el guardado parcial y los archivos.
4. **Etapa 2, panel:** el enlace en el editor, la sugerencia de agregarlo y el origen del cambio en el historial.
5. **Etapa 2, botón:** la opción en la respuesta, el bloque en el correo y «Pedir al cliente» en el detalle del ticket.

Cada etapa actualiza [03](../03-modelo-de-dominio.md), [04](../04-casos-de-uso.md), [05](../05-flujos.md) y la guía de
[reglas de automatización](../14-operacion/10-reglas-de-automatizacion.md).

## Preguntas resueltas

1. ~~¿Se acepta el cambio de la regla de oro 1 (§10)?~~ **Resuelta el 2026-12-14 por el dueño del producto: sí. La página
   no muestra datos del ticket y solo llena campos vacíos.**
2. ~~¿La etapa 2 incluye un botón «Pedir al cliente» para el agente?~~ **Resuelta el 2026-12-14 por el dueño del
   producto: sí (§8).**
3. ~~¿La página ofrece también los campos opcionales vacíos?~~ **Resuelta el 2026-12-14 por el dueño del producto: sí, al
   final y con los obligatorios señalados (§6), sin pedir datos como `projectId` o `companyId`.**
4. ~~¿El enlace puede ser más corto que uno firmado, a cambio de guardar un hash de su código?~~ **Resuelta el 2026-12-14
   por el dueño del producto: sí (§9).**
5. ~~¿La página lleva la marca del producto?~~ **Resuelta el 2026-12-14 por el dueño del producto: sí, por ahora la
   apariencia de su widget (§6).**

## Fuera de alcance

- Pedir campos a los tickets del widget o de la API.
- Corregir desde la página un campo que ya tiene valor.
- Recordatorios automáticos fijos: se escriben como una regla por tiempo (§3).
- **Personalizar las páginas públicas por separado, esta y la de la encuesta.** El dueño del producto lo quiere más
  adelante, con opciones propias como las del widget. Necesita su propio ADR.
