# ADR-0163: Marca de la organización y del producto, y páginas públicas configurables

- Estado: Aceptada (2026-12-22)
- Implementación: Completa
- Fecha: 2026-12-22
- Modificada por: [ADR-0170](0170-academia-para-clientes.md) (§2: dos páginas públicas más, la academia y la del
  certificado), [ADR-0173](0173-comunicados-y-estado-del-servicio.md) (§2: otra más, la de estado, con la marca de la
  organización), [ADR-0176](0176-portal-de-la-academia.md) (el portal de la academia es una superficie más de la marca),
  [ADR-0182](0182-color-de-destacado-e-imagen-de-los-cursos.md) (§1: un color más, opcional, que solo usa ese portal) y
  [ADR-0185](0185-tasu-por-categoria-de-empresa.md) (§1: la categoría de Tasu)
- Decidido por el dueño del producto, 2026-12-22: una página de configuración de marca, con el logotipo y los colores
  principales, que hereden el widget y las páginas públicas; la marca de confirmación verde al terminar el formulario, y
  decirle al cliente el plazo que tiene. El mismo día pidió que el cliente pueda corregir lo que envió, y aprobó hacerlo
  con «Reemplazar» y los límites de §8. Aceptó el ADR completo ese mismo día.
- Modifica a:
  - [ADR-0086](0086-encuesta-csat.md) (§3: la apariencia de la página; §5: los motivos se ofrecen en la misma pantalla)
  - [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (§17, §21 y §22: los colores, el radio y el
    logotipo pasan a la marca; la herencia gana niveles)
  - [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (§5: de quién hereda un grupo)
  - [ADR-0119](0119-contraste-del-widget-como-recomendacion.md) (§4: los avisos también al guardar la marca)
  - [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) (§6: apariencia, textos, archivos y JavaScript opcional;
    «Fuera de alcance»: la personalización de las páginas públicas)
  - [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (§5 y §7: tope de lo que el cliente da a los campos, por §8)
  - la regla de oro 1 de `CLAUDE.md`, solo por §8 (§10)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md)
  (almacén), [ADR-0162](0162-archivos-grandes-de-los-clientes-y-archivos-de-project.md) (límites de los archivos del cliente)

**En resumen:** el logotipo y los colores se cargan una vez, en «Marca». El widget, la encuesta de satisfacción y el
formulario de los campos que faltan los usan, y cada uno puede reemplazar lo que necesite.

| Página del panel | Qué se configura |
|---|---|
| **Marca** (nueva) | Logotipo claro y oscuro, colores y radio de los bordes |
| **Widget** | Variante, tema, tipografía, Tasu y sello |
| **Páginas públicas** (nueva) | Encabezado, fondo, tema, calificación con caras o números, y textos |

## Contexto

El cliente ve a Tasuke Desk en tres lugares: el widget, la encuesta (ADR-0086) y la página de los campos que faltan
(ADR-0145). Hoy cada uno resuelve la marca a su manera:

| Lugar | Apariencia de hoy |
|---|---|
| Widget | Configurable por organización, producto y grupo (ADR-0107, ADR-0116) |
| Campos que faltan | Copia la del widget; no se puede cambiar aparte |
| Encuesta | Un azul fijo, sin logotipo |

La marca es de la empresa, pero se configura en «Widget». Nadie buscaría ahí el color de la encuesta, y un producto que no
usa el widget tendría que configurarlo igual.

La revisión de las dos páginas (2026-12-22) encontró además:

- **Encuesta:** la escala de 1 a 5 no dice cuál es el mejor valor; la opción elegida casi no se distingue; tras una
  calificación baja hay una segunda pantalla que vuelve a mostrar el comentario; al terminar, el título sigue siendo la
  pregunta; en un teléfono de 375 px el comentario se sale 2 px; el grupo de opciones no tiene nombre para un lector de
  pantalla. Tampoco envía `Content-Security-Policy`, `Referrer-Policy` ni `X-Robots-Tag`, que la otra página sí envía.
- **Campos que faltan:** en el teléfono, el control de archivos corta su texto; con varios archivos no se ve cuáles se
  eligieron ni cómo avanza el envío; no dice hasta cuándo sirve el enlace; y un campo que admite tres archivos y recibió
  uno ya no acepta los otros dos, porque la página solo llena campos vacíos. Por lo mismo, quien se equivoca de archivo
  tiene que responder el correo, y el agente lo cambia a mano.

## Decisión

### 1. La marca

- Tiene los siete colores de ADR-0107 §15 (acento, tinta sobre el acento, tinta, superficie, borde, y fondo y tinta del
  encabezado), para el tema claro y el oscuro; el **radio**, y un **logotipo** por tema.
- Los valores, los formatos y los límites del logotipo son los de ADR-0107 §15 y §21. No cambian.
- La tienen **la organización y cada producto**. El producto la hereda opción por opción: un valor vacío es «heredado».
- La marca no cambia el aspecto del panel ni de los correos.

### 2. Widget y páginas públicas son superficies de la marca

- Cada superficie usa la marca y puede **reemplazar cualquiera de sus valores**, en la organización o en un producto, sin
  afectar a la otra superficie.
- Cada valor heredado dice de dónde viene y ofrece «Personalizar». Cada valor propio ofrece «Volver a heredar».
- El tema (claro, oscuro o automático) es de cada superficie y no de la marca: el widget acompaña a la página donde está,
  y las páginas públicas se abren solas.

### 3. Qué valor gana

Opción por opción, y en los colores, color por color. Gana el primero que tenga valor:

| Orden | Widget o página de un producto | Widget de un grupo |
|---|---|---|
| 1 | La superficie, en el producto | El grupo |
| 2 | La marca del producto | — |
| 3 | La superficie, en la organización | El widget, en la organización |
| 4 | La marca de la organización | La marca de la organización |
| 5 | El valor de Tasuke Desk | El valor de Tasuke Desk |

- **El nivel más cercano gana.** Un producto con marca propia no la pierde por un ajuste que la organización hizo para
  todos los widgets.
- Lo que la página anfitriona define por atributos o CSS sigue ganando en el widget (ADR-0107 §19).
- El borde y el encabezado sin valor se derivan de los colores ya resueltos, y un logotipo oscuro que falta es el claro,
  como hoy.
- Un grupo conserva su apariencia (ADR-0116 §5) y no tiene una marca aparte.
- La resolución vive en una sola función del kernel, que usan el widget, las páginas y las vistas previas.

### 4. Dónde se edita y quién

| Página | Organización | Producto |
|---|---|---|
| Marca | `TENANT_ADMIN` | `PRODUCT_ADMIN` |
| Widget | `TENANT_ADMIN`, como hoy | `PRODUCT_ADMIN`, como hoy |
| Páginas públicas | `TENANT_ADMIN` | `PRODUCT_ADMIN` |

- «Marca» tiene entrada propia en el menú del producto y en el de la organización: viste varias superficies, así que no
  pertenece a «Canales» ni a «Productos». «Widget» sigue en su lugar. «Páginas públicas» va junto a «Marca», en la misma
  entrada.
- «Marca» muestra una vista previa del widget, la encuesta y el formulario. «Páginas públicas», la de las dos páginas, en
  computador y teléfono, con sus estados.
- «Widget» deja de mostrar los colores y el logotipo como lo principal: muestra de qué marca vienen, con un enlace a
  «Marca», y los reemplazos en una sección aparte.
- El contraste sigue siendo una recomendación (ADR-0119). Guardar la marca de la organización lista también los
  productos y grupos que heredan y quedan por debajo del umbral.
- Cada cambio se audita con los ids y los nombres de las opciones, nunca con los textos.

### 5. Qué se configura en las páginas públicas

| Opción | Valores | Por defecto |
|---|---|---|
| Encabezado | Franja de color, logotipo centrado o solo el nombre | Franja de color |
| Fondo | Tono suave, superficie o color de la marca | Tono suave |
| Tema | Claro, oscuro o automático | Claro |
| Calificación | Caras o números, en las escalas 1-3 y 1-5; bueno/malo usa siempre caras | Caras |
| Pregunta y agradecimiento de la encuesta | Texto | «¿Cómo te atendimos?» y «Tu opinión nos ayuda a mejorar.» |
| Título e introducción del formulario | Texto | «Completa tu solicitud» y «Necesitamos estos datos para avanzar.» |
| Pie de página | Texto | «Si tienes dudas, responde al correo que recibiste.» |

- Los textos se escriben **en español y en inglés**, y cada idioma se hereda por separado. La página elige el idioma del
  navegador, como hoy.
- Son **texto plano**, de hasta 120 caracteres los títulos y 300 los demás, sin variables, HTML ni enlaces activos. La API
  los escapa al mostrarlos. Así no pueden llevar datos del ticket.
- Los mensajes de error, de plazo y de enlace vencido no se editan: dicen lo que hace el sistema.
- La escala y los motivos siguen en «Encuesta de satisfacción», y los campos, en «Formulario».
- Un enlace que no sirve o un producto inactivo usan la apariencia de Tasuke Desk. Si la marca no se puede leer, también:
  la página se muestra igual.

### 6. Las dos páginas comparten su base

Una sola plantilla con la tarjeta, el encabezado, los colores, los mensajes y el pie, y con las mismas cabeceras de
seguridad: las de ADR-0145 §9. La encuesta las recibe **antes** que el resto del cambio (etapa 1).

Al terminar, las dos muestran la misma confirmación: una marca verde, un título que lo dice y qué puede hacer el cliente.

### 7. La encuesta

- Cada opción es una tarjeta de al menos 44 px de alto, y la elegida se distingue por el fondo, el borde y el peso, no solo
  por el color.
- En 1-5 los extremos llevan su nombre visible («Muy mala» y «Muy buena»). Cada valor tiene su nombre para un lector de
  pantalla.
- **Los motivos aparecen en la misma pantalla** al elegir una calificación baja, con CSS y sin JavaScript. Un navegador que
  no lo admite los muestra siempre. Un formulario abierto antes de actualizar sigue funcionando con la segunda pantalla.
- **Una calificación que no es baja descarta los motivos.** Hoy la API la rechaza si llega con alguno. Con todo en una
  pantalla, un cliente puede marcar un motivo, subir su calificación y dejar el motivo marcado y oculto: perdería su voto.
- La confirmación dice hasta cuándo puede cambiar su respuesta: el vencimiento de ADR-0086 §5.
- Abrir la página sigue sin registrar un voto (ADR-0086 §3), y la encuesta sigue sin JavaScript.

### 8. El formulario de los campos que faltan

- **Plazo a la vista**, al abrirlo y al terminar: «Tienes hasta el 5 de enero, o hasta que se resuelva tu ticket». Es el
  vencimiento de 14 días que ya existe (ADR-0145 §9). No se agrega un ajuste.
- La fecha, aquí y en la encuesta, se escribe con la hora («5 de enero a las 14:32») y en la zona horaria del calendario
  del producto, para que el último día no engañe a nadie. Sin calendario, en UTC y con la zona escrita.
- Los obligatorios van bajo «Datos necesarios», en lugar de una marca en cada campo. Cada uno sigue anunciado como
  obligatorio a un lector de pantalla.
- **Agregar archivos después de enviar.** Un campo de archivo que se le pide al cliente y tiene lugar se sigue ofreciendo
  mientras el enlace sirva:
  - Los archivos nuevos se suman a los que están, los haya puesto el cliente o el agente.
  - Sumar archivos a un campo que llenó el agente no lo vuelve reemplazable.
  - La página dice cuántos más admite. El lugar se vuelve a calcular al guardar, con los tipos, el escáner y las cuotas de
    ADR-0143 §5 y ADR-0162.
- **Reemplazar lo enviado.** La página lista los campos que se completaron **desde ese enlace**, con «Ya lo recibimos» y la
  acción «Reemplazar», que abre el control vacío:

  | Caso | Qué pasa |
  |---|---|
  | El campo se llenó desde ese enlace y nadie más lo cambió | Se puede reemplazar mientras el enlace sirva |
  | Lo cargó o lo cambió después el agente, u otro canal | No se ofrece |
  | El agente lo cambia mientras el cliente escribe | Se conserva lo del agente, y la página dice que ese dato ya no se puede cambiar |
  | «Reemplazar» queda vacío | No cambia nada: un campo nunca se vacía desde la página |
  | Un campo de archivo | Los archivos nuevos toman el lugar de todos los que había en el campo |
  | Se usan «Agregar» y «Reemplazar» en el mismo envío | Quedan los archivos nuevos de los dos |

  - **La página nunca muestra el valor ni los nombres de los archivos enviados.** El enlace también les llega a las personas
    en copia.
  - Funciona sin JavaScript: «Reemplazar» es un bloque que se despliega con HTML.
  - **Nada se pierde.** El historial guarda el valor anterior y el nuevo, y un archivo que sale de un campo sigue en el
    ticket para el agente (ADR-0143 §7).
- **Tope de lo que el cliente carga en los campos.** Un archivo reemplazado o quitado deja de contar en la cuota del ticket
  (ADR-0143 §5), pero sigue guardado. Por eso, todos los que el cliente dio a los campos después de abrir el ticket, los
  actuales y los que ya salieron, no pueden pasar de **cuatro veces esa cuota**: 40 archivos y 100 MB por defecto.
  - Vale igual para el enlace y para el widget. No limita al agente, y no cuenta los archivos de los mensajes.
  - Al llegar al tope no se guarda el archivo nuevo y lo demás queda como estaba. La página pide responder al correo; el
    widget usa los errores de cuota que ya tenía.
  - Lo decidió el dueño del producto el 2026-12-22. Borrar los reemplazados se descarta: el agente pudo haberlos usado, y
    quien tenga el enlace podría hacer desaparecer lo enviado.
- Los dos son el mismo `TicketCustomFieldsChanged` desde el enlace, con el contacto como actor y el aviso al agente asignado.
  El historial distingue «completó» de «reemplazó».
- Qué campo «falta» no cambia: la condición «Campos obligatorios del cliente», los avisos y el botón «Pedir al cliente»
  siguen contando solo los vacíos.

### 9. JavaScript opcional para los archivos

Sin JavaScript no se puede quitar un archivo de la selección ni mostrar el progreso, y con archivos de hasta 35 MB el
cliente no sabe si el envío avanza.

- El formulario, y solo él, suma un script pequeño: lista los archivos con su nombre y tamaño, permite quitarlos, avisa
  antes de enviar si uno supera el límite y muestra el progreso.
- **Es una mejora, no un requisito.** Sin el script, la página funciona completa con el control del navegador. La API decide
  siempre.
- La política de seguridad permite solo ese script, por su hash, y enviar a la misma dirección. No carga nada de terceros
  ni guarda nada en el navegador.
- Un escáner de correo que ejecute scripts tampoco envía nada: solo lo hace el botón «Enviar».
- Si el envío se detiene un minuto, o la respuesta tarda más de tres, el script lo corta y deja el formulario con sus archivos
  para intentarlo de nuevo.

### 10. La regla de oro 1

La página deja de llenar solo campos vacíos, así que la frase cambia. Este es el texto de `CLAUDE.md`, aplicado al aceptar este ADR:

> …that page only fills empty form fields of the ticket, adds files to a file field that has room, or replaces an answer
> given through that same link that nobody has changed since, and never shows a ticket value or message.

Los textos de §5 no son avisos ni respuestas: se ven solo en la página y no llevan datos del ticket.

## Contratos y datos

- **API, en `/v1`, solo agregados:** `GET` y `PUT` de `installation/brand`, `products/:productId/brand`,
  `installation/public-pages` y `products/:productId/public-pages`, y los logotipos en `.../logos/:theme` de cada una. El
  SDK se regenera.
- **Las rutas `widget-appearance` conservan su forma.** Sus opciones propias pasan a ser los reemplazos del widget. Quien
  escribe colores por esa ruta sigue cambiando el widget, pero no la marca. Tras migrar, la lectura devuelve vacías las
  opciones propias que pasaron a la marca; el resultado resuelto es el mismo.
- **El valor de un campo recuerda el enlace que lo llenó** (el id de la solicitud, opcional). Cualquier cambio por otro medio
  lo quita, y así se sabe si todavía se puede reemplazar. No necesita migración: un valor sin ese dato, como los de hoy, no
  se ofrece para reemplazar. El id no sale en la API ni en las integraciones.
- **La lectura pública del widget no cambia.** Los widgets ya incrustados no necesitan actualizarse. Su `ETag` también cambia
  con la marca.
- **Los logotipos** de la marca y de las páginas públicas se sirven por la ruta pública de hoy, que admite solo los que un
  widget o una página muestra en ese momento.

### Migración

Staging y producción tienen datos, y el widget está incrustado en productos en uso. **Ninguna apariencia puede cambiar al
actualizar.**

1. La marca y los reemplazos del widget se guardan en **campos nuevos**. El campo de hoy, `widgetAppearance`, no se modifica.
2. Una migración hacia adelante copia, en la organización y en cada producto, los colores, el radio y el logotipo a la
   marca, y las demás opciones al widget nuevo. El tema se copia también a las páginas públicas, para que el formulario se
   vea igual. Se puede repetir sin efecto y no pisa una marca ya guardada.
3. Los grupos no se migran: siguen usando su campo.
4. Mientras conviven las dos versiones, la anterior sigue leyendo el campo de siempre. Un cambio de apariencia que guarde la
   versión anterior después de migrar se pierde. Si ese cambio reemplaza o quita un logotipo, la versión anterior borra
   además el archivo que la marca ya nombra, y hay que subirlo de nuevo. Las notas de versión piden no editar la apariencia
   durante la actualización.
5. El campo viejo se borra en una versión posterior.

**Por qué el resultado es el mismo:** los valores pasan de «producto, luego organización» en el widget a «producto, luego
organización» en la marca, y ningún nivel queda con un reemplazo que se interponga. Una prueba compara la apariencia
resuelta de cada producto y grupo antes y después, con combinaciones de valores propios y heredados.

**Los logotipos necesitan cuidado.** Hoy cada referencia tiene un solo dueño, y reemplazarla borra el archivo. Tras la
migración, el campo viejo y la marca nombran el mismo archivo. Un archivo se borra solo cuando ningún campo lo nombra,
incluido el viejo mientras exista. Eliminar un producto borra los de todos sus campos.

## Etapas

Cada una se puede publicar sola:

1. **Seguridad y errores de la encuesta:** las cabeceras, el desborde en el teléfono y el nombre del grupo de opciones.
2. **Marca:** el modelo, la migración, la página «Marca» y el cambio en «Widget». La encuesta toma la marca.
3. **Páginas públicas:** el rediseño de §6 a §8, menos agregar y reemplazar, y su configuración.
4. **Después de enviar:** agregar archivos, «Reemplazar» y el script de §9.

## Alternativas consideradas

- **Heredar del widget, sin una página de marca.** Es menos trabajo y no necesita migración. Se descarta: obliga a
  configurar el widget para cambiar la encuesta, también a quien no lo usa.
- **Una apariencia independiente para cada superficie.** Se descarta: la misma marca se cargaría varias veces, y un cambio
  de logotipo quedaría a medias.
- **Que la superficie gane siempre sobre la marca, también la de la organización sobre la del producto.** Se descarta: un
  ajuste general taparía la marca propia de un producto.
- **Mover los valores y borrar el campo viejo en la misma versión.** Se descarta: las réplicas de la versión anterior
  mostrarían los colores de Tasuke Desk durante la actualización, y no se podría volver atrás.
- **No dejar corregir lo enviado, y pedir que respondan el correo.** Era la primera versión de esta propuesta. Se descarta:
  equivocarse de archivo es común, le deja el trabajo al agente, y el widget ya permite reemplazar (ADR-0143 §7).
- **Mostrar lo enviado para corregirlo.** Se descarta: lo vería cualquiera que tenga el enlace.
- **Dejar reemplazar también lo que cargó el agente.** Se descarta: quizás ya lo usó, y el cliente no sabría qué pisa.
- **Variables en los textos de las páginas.** Se descartan: la página ya muestra el producto y el número, y sin variables no
  hay forma de filtrar un dato del ticket.

## Consecuencias

- Una organización carga su marca una vez, y un producto nuevo nace con ella en el widget y en las páginas.
- La herencia pasa de dos niveles a cuatro. El panel tiene que decir siempre de dónde sale cada valor.
- La encuesta cambia de aspecto en todos los productos al publicarse la etapa 2, sin que nadie la configure.
- Una persona en copia puede reemplazar lo que envió el cliente. Queda en el historial, el agente recibe el aviso y el valor
  anterior se puede recuperar.
- Un ticket puede guardar hasta cuatro veces la cuota de sus campos en archivos reemplazados (§8). Quien se equivoca muchas
  veces con archivos pesados llega al tope y tiene que responder al correo.
- Es la primera página pública con JavaScript.
- El modelo de dominio se actualiza con cada etapa.

## Fuera de alcance

- La marca en los correos y en el panel.
- Una marca propia para los grupos.
- Tipografías subidas, CSS propio y dominios propios para las páginas.
- Mostrar la escala dentro del correo de la encuesta, que ADR-0086 §3 ya permite.
- Cambiar el plazo de 14 días.

## Preguntas abiertas

Ninguna.
