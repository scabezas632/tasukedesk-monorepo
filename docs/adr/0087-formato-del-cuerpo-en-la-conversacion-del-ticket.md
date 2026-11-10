# ADR-0087: Formato enriquecido en la conversación, la firma y las respuestas rápidas

- Estado: Aceptada (2026-10-29)
- Implementación: Parcial (falta: la verificación en Gmail, Outlook y Apple Mail; el contrato de Atlas Search, que necesita un
  despliegue de Atlas; la encuesta a los agentes del piloto; las suites de Playwright del panel y del widget sobre este
  trabajo, T4 de `odd/tasks/message-body-format-gaps.md`, sin corrida registrada)
- Fecha: 2026-10-26; ampliada y aceptada el 2026-10-29
- Modifica a: [ADR-0048](0048-canal-de-correo.md) (§8: la firma pasa a markdown con imágenes; la respuesta sale como
  `multipart/alternative`), [ADR-0080](0080-respuestas-rapidas-por-producto.md) (el formato enriquecido deja de estar
  fuera de alcance), [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (§4 y §7–§9: la copia entre almacenes
  y la retención alcanzan a los archivos de la firma), [ADR-0044](0044-origenes-permitidos-del-widget.md) (§2: la
  descarga de un archivo responde CORS, para el widget)
- Modificada por: [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) (registra las enmiendas hechas aquí en §5,
  §8 y «Fuera de alcance»; §3, §7 y §10: una respuesta escrita en Slack sale con formato; §5: la purga espera a las
  respuestas sin enviar; §6: una respuesta rápida con un campo vacío);
  [ADR-0105](0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md) (§3: un comentario importado que
  conserva imágenes en línea se guarda como `MARKDOWN`, con el texto escapado y cada imagen en su lugar);
  [ADR-0108](0108-enlaces-del-panel-con-pagina-de-redireccion.md) (los enlaces del subconjunto se abren en el panel a
  través de `/redirect`, y las URLs sueltas del texto también son enlaces)
- Origen: tickets importados desde Zendesk que muestran entidades HTML literales (`&nbsp;`) en el panel; expectativa de «texto enriquecido» al migrar desde otras mesas de ayuda
- Ampliación (2026-10-29, pedido del dueño del producto): el alcance incluye la **firma del producto** y las
  **respuestas rápidas**, además de respuestas y notas internas, y el formato pedido suma títulos, subrayado, emojis e
  imágenes y archivos intercalados en el texto
- Relacionada con: [ADR-0034](0034-nucleo-de-tickets.md) (cuerpo del mensaje), [ADR-0048](0048-canal-de-correo.md) (entrada y salida por correo; §8 firma),
  [ADR-0049](0049-adjuntos.md) (adjuntos), [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (hilo de conversación),
  [ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md) (texto en Slack), [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (almacén de adjuntos),
  [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (cuerpo limpio, firma y cita), [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (cuerpo de comentarios importados),
  [ADR-0080](0080-respuestas-rapidas-por-producto.md) (respuestas rápidas; formato enriquecido hoy fuera de alcance), [ADR-0082](0082-busqueda-de-texto-en-tickets.md) (índice del cuerpo),
  [ADR-0085](0085-automatizaciones-de-tickets.md) (plantillas de avisos), [11](../11-oportunidades-y-paridad.md) (paridad con mesas de ayuda)

## Resumen
Hoy la conversación del ticket es **texto plano** en todo el producto: lo que se guarda en `Message.body` es una cadena
UTF-8 NFC sin interpretar HTML ni markdown; el panel la muestra con `pre-wrap` y, en mensajes públicos de correo,
imágenes en línea registradas en el adaptador. La firma del producto y las respuestas rápidas también son texto plano.

Este ADR propone un **formato enriquecido acotado**, guardado como **markdown con un subconjunto cerrado** y escrito
desde un **editor visual** en el panel, para cuatro superficies que escribe un agente o un administrador: la respuesta
al cliente, la nota interna, la firma del producto y la respuesta rápida. El subconjunto cubre títulos, negrita,
cursiva, subrayado, tachado, listas, enlaces, código, emojis e imágenes y archivos intercalados en el texto. Fija
además qué implica para el correo saliente, el widget, las importaciones, la búsqueda y las integraciones.

## Contexto

### Comportamiento actual (verificado en código)
- **Dominio** ([ADR-0034](0034-nucleo-de-tickets.md) §4): el cuerpo se guarda tal como lo escribió la persona, con límites de longitud y sin NUL; no hay campo de formato.
- **Correo entrante** ([ADR-0048](0048-canal-de-correo.md) §6, [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md)): la parte `text/plain` es el cuerpo; si solo hay HTML, se convierte a texto sanitizado (`html-to-text`). El HTML original queda como adjunto derivado para agentes, no como fuente del hilo.
- **Correo saliente** (`compose-email.ts`): solo `text/plain`; no hay parte `text/html` generada por Tasuke.
- **Panel**: compositores de respuesta y nota interna son `<textarea>`; `EmailText` muestra segmentos de **texto, nunca HTML**; notas internas interpolan el cuerpo en un `<p>` sin markup.
- **Firma** ([ADR-0048](0048-canal-de-correo.md) §8): una por producto, texto plano con un conjunto cerrado de campos
  inteligentes (`{{agent.displayName}}`, `{{product.name}}`, `{{team.name}}`, `{{ticket.number}}`); se resuelve al crear
  la respuesta y se guarda con ella, aparte del cuerpo. Solo en respuestas al cliente.
- **Respuestas rápidas** ([ADR-0080](0080-respuestas-rapidas-por-producto.md)): texto con campos cerrados y adjuntos
  opcionales (punto 7); el «formato enriquecido» quedó explícitamente fuera de alcance (punto «Fuera de alcance»).
- **Importación Zendesk** ([ADR-0078](0078-importador-de-tickets-desde-zendesk.md)): se prefiere `plain_body`; si falta, se usa `body`, que a menudo es HTML. Sin normalización, las entidades (`&nbsp;`, `&amp;`, etiquetas sueltas) llegan al hilo como caracteres visibles — no es «soporte de rich text», es **HTML sin convertir**.
- **Integraciones** ([ADR-0070](0070-contenido-de-los-mensajes-en-las-integraciones.md)): el texto que sale a Slack se escapa; el subconjunto de mrkdwn de Slack no es un contrato del panel.

### Por qué importa ahora
- Migraciones desde Zendesk, Freshdesk o Help Scout traen hilos con listas, negritas y espaciado que el agente espera **ver** aunque el canal de origen fuera correo o web.
- Si el cuerpo admite formato pero la firma o la respuesta rápida no, el agente envía un correo a medias: una respuesta
  con títulos y negritas que termina en una firma plana, o una respuesta rápida que pierde su formato al insertarse.
- El piloto es **correo primero** ([ADR-0048](0048-canal-de-correo.md)): cualquier formato enriquecido no puede romper el hilado, la firma, la cita configurable ni la regla de que el cliente recibe correo legible sin ejecutar scripts.
- La búsqueda ([ADR-0082](0082-busqueda-de-texto-en-tickets.md)) indexa el cuerpo almacenado: un segundo formato paralelo duplica índices o exige normalización al indexar.

### Reglas de oro y límites que no negocian
1. **Regla 2:** una nota interna nunca sale por un canal del cliente; el render enriquecido del panel no puede filtrar markup a respuestas públicas por error de plantilla. Una imagen o un archivo intercalado en una nota interna es un adjunto interno.
2. **Regla 7:** integraciones no reciben HTML crudo del cliente; Slack sigue con escape y recorte; los adjuntos intercalados nunca se suben a una integración, a lo sumo su nombre con enlace al ticket.
3. **Regla 1:** solo `ReplyToCustomer` (y avisos del sistema acotados) llegan al cliente; el formato del aviso de automatización ([ADR-0085](0085-automatizaciones-de-tickets.md)) es plantilla de texto, no un editor WYSIWYG general. Una respuesta rápida usada por una regla sigue siendo solo una nota interna.
4. **Seguridad:** no almacenar ni renderizar HTML arbitrario de agentes, administradores o importaciones sin sanitización estricta (XSS en el panel es superficie de ataque real). Los valores de los campos inteligentes nunca se interpretan como markup.

## Decisión

### 1. Una sola fuente de verdad, con discriminador de formato
- Se mantiene **un** campo de texto por superficie (sin duplicar HTML y texto en el agregado): `Message.body`, el cuerpo
  de la firma del producto y el cuerpo de la respuesta rápida.
- **El formato enriquecido es el único modo** para lo que escribe un agente o un administrador (decisión del dueño del
  producto, 2026-10-29): no hay un ajuste para encenderlo o apagarlo, ni por producto ni global.
- La firma del producto y la respuesta rápida son **siempre markdown**; no llevan discriminador.
- `Message` gana un discriminador `bodyFormat: 'PLAIN' | 'MARKDOWN'` *(propuesto)* que dice **de dónde viene** el texto,
  no una preferencia: `MARKDOWN` para todo lo que escribe un agente; `PLAIN` para lo que llega del cliente o de otro
  sistema (correo entrante normalizado, widget, API del cliente, importaciones) y para los mensajes guardados antes de
  este cambio.
- Lo que esté fuera del subconjunto del punto 2 se rechaza al guardar (422) cuando llega por la API; el editor del
  panel nunca lo produce.
- **Largo máximo:** se mide sobre el **markdown guardado**, no sobre el texto plano derivado (decisión del dueño del
  producto, 2026-10-29): es lo que ocupa espacio y lo que la API valida de forma predecible. El límite sube lo
  suficiente para absorber las marcas de formato *(propuesto)*, y el contador del editor muestra ese mismo número.

> Fijado al implementar (2026-10-30): `bodyFormat` se llama así y toma `PLAIN` o `MARKDOWN`; un mensaje guardado antes
> de este cambio, sin el campo, se lee como `PLAIN`. Los límites sobre el markdown guardado son 25.000 caracteres para un
> mensaje `MARKDOWN` (un mensaje `PLAIN` sigue en 20.000), 2.000 para la firma (antes 1.000) y 10.000 para la respuesta
> rápida (antes 5.000): el doble de los anteriores en las dos superficies que la migración escapa. Eso alcanza para casi
> todo texto, no para todo: el escape duplica como mucho un carácter, pero un tabulador al comienzo de una línea pasa a
> cuatro espacios. La migración escribe el resultado sin mirar el límite, y un texto que lo supere se rechaza por largo en
> su siguiente guardado. Un mensaje fuera del subconjunto se rechaza con `INVALID_MESSAGE_MARKDOWN` (422);
> una imagen intercalada sin texto alternativo, también, con el motivo `IMAGE_ALT_REQUIRED`. Ese rechazo es solo al
> escribir: un cuerpo guardado con un `alt` vacío se sigue leyendo.

**Datos existentes (piloto en staging):** no se borra nada. Una migración hacia adelante convierte la firma y las
respuestas rápidas guardadas a markdown **escapando** su texto (un `*` o un `#` del texto original siguen siendo
literales), así que se leen igual, con estas excepciones aceptadas por el dueño del producto el 2026-10-30: varias líneas en
blanco se ven como una, la sangría pasa a espacios de no separación (un tabulador, a cuatro) y los espacios al final de
una línea se pierden. Los mensajes ya guardados quedan como `PLAIN` sin tocarse: son historia
del ticket y se muestran como hoy.

### 2. Subconjunto permitido *(propuesto)*
| Elemento | Sintaxis guardada | Notas |
|----------|-------------------|-------|
| Párrafos y saltos de línea | línea en blanco / salto simple | Como hoy |
| Títulos | `#`, `##`, `###` | Tres niveles; en el correo se emiten como `h2`–`h4` para no competir con el asunto |
| Negrita, cursiva, tachado | `**…**`, `*…*`, `~~…~~` | |
| Subrayado | `++…++` | Extensión fuera de CommonMark; el parser del subconjunto la reconoce explícitamente |
| Listas | `-` y `1.`, hasta dos niveles de anidamiento | |
| Cita | `>` | Convive con la cita plegada de ADR-0073 sin ambigüedad: esa solo existe en el correo entrante (`PLAIN`) y esta solo en lo que escribe un agente (`MARKDOWN`), así que nunca están en el mismo cuerpo (decisión del dueño del producto, 2026-10-29) |
| Código | `` `…` `` y bloque con ```` ``` ```` | El bloque es útil para soporte técnico (resuelve la antigua pregunta 3) |
| Enlaces | `[texto](url)` | Solo `https` y `mailto`; el texto visible es obligatorio |
| Emojis | carácter Unicode | El editor ofrece un selector y autocompletado `:nombre:`, pero siempre guarda el carácter, nunca el código corto |
| Imagen intercalada | `![alt](attachment:<id>)` | Solo un adjunto del mismo mensaje (o de la misma firma o respuesta rápida) que sea imagen raster mostrable en línea (ADR-0049 §4). Nunca una URL remota |
| Archivo intercalado | `[nombre](attachment:<id>)` | Un adjunto del mismo dueño; se muestra como una ficha con nombre, tamaño y descarga |

Sin HTML embebido, sin tablas, colores ni tamaños de fuente libres.

> Fijado al implementar (2026-10-30): el subconjunto es el de la tabla, sin cambios. Lo lee un parser propio, sin
> dependencias, en `@tasuke/contracts` (`message-markdown`), con una copia en `@tasuke/sdk` que genera
> `pnpm turbo run generate` y que `generate:check` comprueba; la API, el panel y el correo saliente leen el mismo subconjunto.

**Integridad de adjuntos:** al guardar, cada `attachment:<id>` del cuerpo debe estar en los adjuntos del mismo dueño
(`attachmentIds` del mensaje, de la firma o de la respuesta rápida); una referencia a un adjunto ajeno, borrado o sin
escanear se rechaza. Un adjunto puede estar en la lista sin aparecer en el cuerpo: sale como adjunto común, como hoy.

### 3. Dónde aplica
| Superficie | Formato al guardar | Render en panel |
|------------|-------------------|-----------------|
| Respuesta al cliente (`ReplyToCustomer`) escrita en el panel o por la API de agentes | `MARKDOWN` | Subconjunto seguro |
| Respuesta al cliente escrita en Slack (decisión del dueño del producto, 2026-11-01, [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §3) | `MARKDOWN`, con el texto escapado: se lee literal y la sintaxis de Slack no se interpreta | Subconjunto seguro |
| Nota interna (`AddInternalNote`) | `MARKDOWN`; escrita en Slack, `PLAIN` | Subconjunto seguro; `PLAIN`, como hoy |
| Firma del producto | Markdown | Vista previa con campos de ejemplo |
| Respuesta rápida | Markdown | Vista previa e inserción |
| Mensajes guardados antes de este cambio | `PLAIN` (sin migrar) | Como hoy |
| Correo entrante del cliente | Siempre `PLAIN` (tras limpieza ADR-0073) | Texto + inline `cid` como hoy |
| Widget / API del cliente | `PLAIN` | Texto |
| Importación histórica (Zendesk, etc.) | Siempre normalizar a **`PLAIN`** (HTML → texto; entidades decodificadas). Excepción ([ADR-0105](0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md) §4): un comentario que conserva imágenes en línea es `MARKDOWN`, con el texto escapado y cada imagen en su lugar | Texto; no recrear el WYSIWYG de Zendesk en el panel |
| Automatizaciones y avisos del sistema | `PLAIN` con placeholders | Sin cambio |

**Importaciones:** no se persiste markdown reconstruido desde HTML de terceros en la primera versión: reduce riesgo de fidelidad falsa (listas rotas, tablas imposibles) y mantiene la búsqueda predecible. Si más adelante hace falta fidelidad visual, sería un ADR aparte («vista de archivo» o adjunto HTML, no el cuerpo canónico).

### 4. Editor del panel
- Un **editor visual** (decisión del dueño del producto, 2026-10-29) reemplaza el `<textarea>` en todas partes: barra con
  títulos, negrita, cursiva, subrayado, tachado, listas, cita, código, enlace, emoji, imagen y archivo, más los atajos
  de teclado habituales. El agente no escribe markdown; el editor **serializa al subconjunto** del punto 2.
- **Pegar:** el HTML del portapapeles (Gmail, Outlook, Docs) se convierte al subconjunto y se descarta el resto (colores,
  fuentes, tablas pasan a texto). Una imagen pegada o arrastrada se sube como **adjunto pendiente** (ADR-0049) y se
  intercala donde cayó; una imagen remota pegada se descarta con un aviso, nunca se descarga desde el servidor.
- **Mismo editor** para respuesta, nota interna, firma y respuesta rápida, con la barra recortada donde un elemento no
  aplica (por ejemplo, la firma sin títulos de nivel 1).
- La ventana para deshacer (regla 4) y el borrador no cambian: el borrador guarda el markdown serializado.

### 5. Firma del producto
- El `PRODUCT_ADMIN` la escribe con el mismo editor; admite el subconjunto, incluidas **imágenes intercaladas** (un logo)
  desde la primera entrega (decisión del dueño del producto, 2026-10-29), que se guardan como adjuntos de la firma en el almacén de ADR-0072, con un tope de cantidad y tamaño.
  > Fijado al implementar (2026-10-30): hasta 3 imágenes de hasta 1 MiB cada una, solo de los tipos raster que un
  > navegador muestra en línea (ADR-0049 §4), en la colección `product_signature_attachments`.
  > Retención (decisión del dueño del producto, 2026-10-30): una imagen que la firma usa se conserva; una que se quitó de
  > la firma se borra cuando pasa el plazo «Conservar los adjuntos» de la organización (ADR-0072 §5), contado desde que se
  > quitó, sin importar el modo de ADR-0072 §6. La purga es la tarea diaria `products.expire-signature-attachments`, una por
  > organización, con la misma forma que la de ADR-0072 §7–§10: sin configuración guardada solo informa; con ella reclama
  > el archivo (`EXPIRING`), vuelve a leer el plazo, borra el contenido y deja la fila `EXPIRED` sin nombre ni SHA-256, y
  > registra `products.signature-attachments-expired` por producto con los ids, la cantidad y los bytes. El conteo que el
  > administrador de la organización confirma al guardar la retención (ADR-0072 §10) incluye estos archivos, y el panel
  > dice cuántos son. Un archivo
  > purgado (o que la purga ya reclamó) responde 410 `ATTACHMENT_EXPIRED`, como un adjunto expirado de un ticket; uno que
  > nunca existió o que es de otro producto sigue respondiendo 404. El panel muestra el texto alternativo de la imagen en
  > las respuestas viejas, y los correos ya enviados no cambian. `attachments copy-store` y `--verify` copian, verifican y cuentan también estos archivos, y
  > saltan los reclamados o purgados (ADR-0072 §4).
  > Modificado por [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §4: la purga salta una imagen que usa una
  > respuesta sin enviar (`SCHEDULED` o `SENDING`) y lo reintenta después.
- **Campos inteligentes:** el conjunto sigue cerrado (ADR-0048 §8). Al resolverse, el valor se inserta como **texto
  literal escapado**: un nombre de agente con `**` o `[` nunca produce formato ni un enlace.
- Se resuelve y se guarda con la respuesta como hoy, ya en markdown.
- Sigue aplicándose solo a respuestas al cliente, nunca a notas internas.

### 6. Respuestas rápidas
- Se guardan en markdown, con el mismo editor y el mismo subconjunto; sus
  campos cerrados (ADR-0080 §4) se escapan igual que los de la firma.
- **Imágenes y archivos intercalados** referencian los adjuntos propios de la respuesta rápida (ADR-0080 §7). Al
  insertarla en un borrador, esos adjuntos se copian como adjuntos pendientes del ticket y las referencias del cuerpo se
  reescriben a los nuevos ids.
- Una regla de automatización que usa una respuesta rápida (ADR-0085) sigue creando solo una nota interna, con su formato.
- Un campo vacío nunca deja markdown ilegible; las reglas están en [ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §6.
- Modifica, si se acepta, el «Fuera de alcance» de ADR-0080 en lo que respecta al formato enriquecido.

### 7. Correo saliente
- Toda respuesta sale como **`multipart/alternative`** *(propuesto, primera entrega)*:
  - `text/plain` siempre presente, derivado del markdown de forma determinista (enlaces como `texto <url>`, títulos como
    líneas propias, sin asteriscos de énfasis, imágenes como `[imagen: alt]`, archivos por su nombre);
  - `text/html` generado del mismo markdown con un **renderizador propio del subconjunto** (estilos en línea, sin
    scripts, sin recursos remotos), dentro de un `multipart/related` con cada imagen intercalada como parte `cid:`.
- Los archivos intercalados que no son imagen salen como adjuntos comunes y en el cuerpo se nombran.
- El subrayado, los títulos y las imágenes no tienen equivalente en texto plano: por eso la parte HTML entra en la
  primera entrega (resuelve la antigua pregunta 1). La firma y la cita configurable (ADR-0073 §8) se componen en ambas
  partes.
- Una respuesta `PLAIN` guardada antes de este cambio y todavía agendada sale como hoy, solo `text/plain`.

> Fijado al implementar (2026-10-30): la estructura es la propuesta. Una respuesta `MARKDOWN` sale como
> `multipart/alternative` (`text/plain` y `text/html`); con imágenes intercaladas, la parte HTML va en un
> `multipart/related` con una parte `cid:` por imagen, y con adjuntos todo queda dentro de un `multipart/mixed`. Una
> respuesta `PLAIN` sigue saliendo solo como `text/plain`. Una respuesta escrita en Slack es `MARKDOWN` y sale igual, con
> la firma completa ([ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §3); una agendada desde Slack antes de
> esa decisión es `PLAIN`.

### 8. Render en el panel y en el widget
- Sustituir la interpolación cruda por un componente que **parsea markdown del subconjunto** y emite solo nodos seguros (sin `v-html` de HTML libre). Las imágenes intercaladas usan la URL de vista previa de adjuntos del panel; los archivos, la ficha de descarga.
- Los mensajes `PLAIN` siguen el camino actual (`EmailText`, `InternalNote`), también los de agentes guardados antes de
  este cambio: no hay migración de mensajes (resuelve la antigua pregunta 2).
- Accesibilidad: el árbol renderizado debe ser legible con lectores de pantalla (títulos reales, listas reales, enlaces con texto visible, `alt` en imágenes).
- **Widget:** en la primera entrega muestra las respuestas `MARKDOWN` del agente como el texto plano derivado del
  punto 7, con sus adjuntos listados; el render enriquecido en el widget queda para la Fase 8d.
  > Adelantado al implementar (2026-10-31): el widget ya muestra las respuestas `MARKDOWN` con formato. La vista del
  > cliente suma `bodyFormat` y `markdown` (solo mensajes `PUBLIC`, regla 2; `body` sigue siendo el texto plano), el
  > widget dibuja el árbol del subconjunto con plantillas de Lit (sin HTML libre) y carga las imágenes intercaladas por
  > la API con el token del cliente ([ADR-0049](0049-adjuntos.md) §4). Para eso la descarga de un archivo
  > responde CORS como las demás rutas del cliente ([ADR-0044](0044-origenes-permitidos-del-widget.md) §2). Lo que
  > escribe el cliente sigue en texto plano (Fase 8d).

### 9. Búsqueda, eventos e integraciones
- El índice de texto ([ADR-0082](0082-busqueda-de-texto-en-tickets.md)) indexa una **forma normalizada a texto plano** derivada del cuerpo (markdown sin markup, con el `alt` de las imágenes y el nombre de los archivos), no el markdown crudo, para que «factura» encuentre `**factura**`.
  > Fijado al implementar (2026-10-30): en un mensaje `MARKDOWN`, `pii.body` guarda esa forma de búsqueda y
  > `pii.markdown` el markdown; un mensaje `PLAIN` sigue con su texto en `pii.body`. Los índices no cambian.
- Los eventos de dominio **no** incluyen el cuerpo (como hoy); el formato no cambia los contratos de eventos.
- Slack y Linear **no** interpretan markdown del panel: reciben texto escapado derivado del plain normalizado (regla 7); las imágenes y archivos intercalados aparecen solo por su nombre, con enlace al ticket.

### 10. Sin configuración
- No hay ajuste por producto ni global (decisión del dueño del producto, 2026-10-29): el editor visual y el correo con
  formato son el comportamiento de todos los productos desde la versión que lo publique. El `<textarea>` de texto plano
  y el correo saliente solo `text/plain` para respuestas nuevas se eliminan, también para las escritas en Slack
  ([ADR-0096](0096-enmiendas-tras-la-revision-del-2026-11-01.md) §3).
- La versión que lo publique lleva en sus notas la migración de la firma y las respuestas rápidas (punto 1).

### 11. Normalización de importación (independiente del rich text del panel)
- Aunque este ADR no se acepte, la importación debe **normalizar siempre** el cuerpo de comentarios externos a texto plano (HTML y entidades), alineado con ADR-0048 §6. Eso corrige `&nbsp;` y etiquetas visibles sin abrir rich text en el hilo.

## Alternativas consideradas

| Alternativa | Ventaja | Por qué no (o cuándo) |
|-------------|---------|------------------------|
| **Solo texto plano para siempre** | Simple; coherente con correo; cero XSS | Paridad baja con Zendesk/Help Scout; agentes pierden énfasis en respuestas largas |
| **HTML sanitizado como almacenamiento** | Fidelidad WYSIWYG; subrayado e imágenes nativos | Peor para búsqueda y diff; sanitización costosa en cada lectura; duplicaría el problema del correo entrante |
| **Documento estructurado (JSON de ProseMirror/TipTap)** | Encaja natural con un editor visual; subrayado e imágenes sin extensiones | Acopla el almacenamiento a una librería del panel; la API pública y el SDK exponen un formato propietario; peor para búsqueda y exportación |
| **Dos campos (`body` + `bodyHtml`)** | Render fiel | Dos fuentes que divergen; eventos, búsqueda y exportación se complican; viola el espíritu de ADR-0034 §4 |
| **Ajuste por producto para encender o apagar el formato** | Cada producto decide cuándo adoptarlo | Dos caminos que mantener en el panel, el correo y los datos, y casos raros al apagarlo con firma o respuestas rápidas ya formateadas; descartado por el dueño del producto (2026-10-29) |
| **Borrar los datos del piloto en lugar de migrarlos** | Sin migración | Innecesario: escapar el texto existente a markdown es una migración trivial y no pierde nada |
| **Rich text solo en respuestas y notas, firma y respuestas rápidas planas** | Menos superficie | Correos a medias y respuestas rápidas que pierden formato al insertarse; descartado por el dueño del producto (2026-10-29) |
| **Rich text solo en notas internas** | Menor riesgo al cliente | Mitad de la expectativa del agente; dos compositores distintos |
| **Mostrar HTML de importación sin convertir** | «Se ve como en Zendesk» | XSS si algún día se renderiza; entidades rotas en texto plano (el bug actual) |
| **Markdown escrito a mano en un `<textarea>` con barra** | Editor más simple | Los agentes de soporte no escriben markdown; pegar desde Gmail/Outlook pierde todo. Descartado por el dueño del producto (2026-10-29) |

## Fuera de alcance (de este ADR)
- Editor colaborativo, menciones `@agente`, tablas, colores y tamaños de fuente libres.
- Imágenes remotas en cualquier superficie (solo adjuntos guardados).
- Formato enriquecido en lo que escribe el **cliente** desde el widget (Fase 8d).
- Firmas personales por agente (siguen descartadas por ADR-0048 §8).
- Formato enriquecido en los avisos de automatización, el acuse, el aviso de derivación y la encuesta CSAT (siguen siendo plantillas de texto).
- Reescribir cuerpos ya importados (backfill de formato): igual que ADR-0073, solo mensajes nuevos salvo script operativo explícito.
- Macros con acciones ([ADR-0080](0080-respuestas-rapidas-por-producto.md) «macros»).
- Formato enriquecido en las notas de una derivación (decisión del dueño del producto, 2026-10-30): siguen en texto
  plano, y una respuesta rápida insertada en una de ellas entra como su texto plano derivado. Darles formato sería un
  ADR aparte.

## Consecuencias
- El SDK y OpenAPI ganan `bodyFormat` en las vistas de mensajes; la firma y las respuestas rápidas pasan a documentarse como markdown del subconjunto.
- Una migración hacia adelante escapa a markdown la firma y las respuestas rápidas existentes.
- Tests de contrato: markdown → render seguro; markdown → plain y → HTML en correo saliente; escape de campos
  inteligentes; integridad de referencias `attachment:`; importación → siempre `PLAIN`.
- La firma gana adjuntos propios en el almacén de ADR-0072, con su retención.
- ADR-0048 §8 (firma en texto plano) y ADR-0080 (formato enriquecido fuera de alcance) llevan una nota de modificación.
- Slack y Linear **no** interpretan markdown del panel: siguen recibiendo texto escapado derivado del plain normalizado (regla 7).

## Preguntas abiertas
Ninguna: todas quedaron resueltas por el dueño del producto el 2026-10-29.

## Verificación pendiente
- Encuesta rápida a agentes del piloto: ¿el subconjunto basta o exigen algo más al pegar desde Gmail/Outlook?
- Prueba con correos salientes en Gmail, Outlook y Apple Mail: render del HTML generado, imágenes `cid:`, firma con logo y legibilidad de la parte plain.
- Contrato de Atlas Search: necesita un despliegue de Atlas (`ATLAS_SEARCH_MONGODB_URI`).
- Suites de Playwright del panel y del widget sobre este trabajo: sin corrida registrada.
