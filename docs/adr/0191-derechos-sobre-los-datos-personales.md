# ADR-0191: Derechos sobre los datos personales y cuánto se guardan

- Estado: Aceptada (2026-12-31)
- Implementación: Parcial (están las cinco etapas, sin publicar; falta la revisión legal de lo marcado con ⚖)
- Fecha: 2026-12-31
- Decidido por el dueño del producto, 2026-12-31: Tasuke Desk toma como base el reglamento europeo (RGPD), y al borrar a
  una persona se elimina lo personal de sus tickets y se conserva lo estadístico (§4). Las solicitudes las atiende quien
  tiene un permiso propio (§2). Los tickets cerrados y la auditoría se guardan 24 meses por defecto, y los dos plazos se
  pueden cambiar (§6). El mismo día aceptó el resto, con los valores marcados como propuestos, y que la revisión legal sea
  antes de encender el borrado en producción.
- Modifica a:
  - [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (retención de los eventos y de la auditoría, §6)
  - [ADR-0032](0032-contactos-resolucion-y-administracion.md) y [ADR-0034](0034-nucleo-de-tickets.md) (el anonimizador
    pasa a ser un borrado, §4)
  - [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (un ticket borrado se lleva sus adjuntos sin esperar
    el plazo, §4)
  - [ADR-0048](0048-canal-de-correo.md), [ADR-0124](0124-sincronizacion-de-tickets-con-linear.md) y
    [ADR-0140](0140-suscripcion-a-contactos-y-empresas.md) (lo copiado en Gmail, Linear y Slack se elimina con su ticket, §7)
  - [07](../07-requisitos-no-funcionales.md), [08](../08-roadmap.md) y [14](../14-operacion.md)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (tareas programadas),
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (quién ve un contacto),
  [ADR-0078](0078-importador-de-tickets-desde-zendesk.md) (importación),
  [ADR-0115](0115-eliminar-productos-y-temas-sin-tickets.md) (un borrador por contexto),
  [ADR-0170](0170-academia-para-clientes.md) (§10: borrado de la academia)

**En resumen:** cuando una persona pide ver, corregir, congelar o borrar sus datos, alguien autorizado abre una
**solicitud** en el panel. Tasuke Desk encuentra los datos, muestra qué va a pasar, lo ejecuta en todos lados y guarda
la prueba. Aparte, los tickets cerrados dejan de guardarse para siempre.

| Tema | Propuesta |
|---|---|
| Base legal | El RGPD, con el plazo más corto entre las leyes revisadas (§1) |
| Quién atiende | Un permiso propio, «Responsable de privacidad» (§2) |
| Ver y llevarse los datos | Un archivo legible y otro para máquinas, revisado por una persona antes de salir (§3) |
| Borrar | Se borra el contenido, no se enmascara; del ticket quedan solo datos de medición (§4) |
| Congelar y corregir | Un contacto congelado no se usa; corregirlo cambia también sus tickets (§5) |
| Cuánto se guarda | Un plazo por organización, que nadie aplica hasta que se confirma (§6) |
| Slack, Linear y Gmail | Tasuke Desk elimina solo lo que copió; lo que no puede queda como tarea visible (§7) |
| Respaldos | Un registro de borrados que se vuelve a aplicar al restaurar (§8) |

> Este ADR no es asesoría legal. Lo marcado con ⚖ debe confirmarlo un abogado **antes de encender el borrado en
> producción**. Los plazos son valores que se cambian sin rehacer nada, y nada se borra hasta que alguien lo confirma.

## Contexto

### Qué exigen las leyes

| Derecho | RGPD | Chile, Ley 21.719 ⚖ |
|---|---|---|
| Plazo para responder | Un mes, prorrogable dos más si se avisa dentro del primero ([art. 12][a12]) | 30 días corridos, prorrogables 30 más |
| Ver los datos | Una copia, sin afectar los derechos de otros ([art. 15][a15]) | Sí |
| Borrar | Sí, con excepciones: obligación legal, reclamaciones y otras ([art. 17][a17]) | Sí |
| Congelar | Se pueden guardar, pero casi no usar ([art. 18][a18]) | «Bloqueo temporal», a responder en 2 días hábiles |
| Avisar a quienes recibieron los datos | Sí, salvo que sea imposible o desproporcionado ([art. 19][a19]) | Por confirmar |
| Llevarse los datos | En un formato estructurado y legible por máquinas ([art. 20][a20]) | Sí |
| Avisar de una filtración | 72 horas a la autoridad; el encargado avisa al responsable sin demora ([art. 33][a33]) | Por confirmar |

- **La ley chilena rige desde el 15 de octubre de 2027.** La Ley 21.855, publicada el 23 de noviembre de 2026, la postergó
  desde el 1 de diciembre de 2026 ([Garrigues][garrigues], [Diario Constitucional][dc]).
- **La columna de Chile sale de guías de terceros** ([Hackmetrix][hack]): el texto oficial no se pudo leer al escribir este
  ADR.
- **Cumplir el RGPD no garantiza cumplir las demás leyes.** Cubre casi todo, pero cada país agrega lo suyo. Por eso se
  toma el plazo más corto. California suma el derecho a prohibir la venta de datos: Tasuke Desk no los vende, así que no
  hay nada que construir.

### Qué dice el informe europeo de 2026 sobre el borrado

El [informe del EDPB][edpb] revisó cómo se cumple el derecho a borrar. Tres puntos definen este diseño:

- **Enmascarar no es borrar.** La seudonimización básica o tapar una parte «no cumpliría los requisitos» del borrado (§4.2.7).
- **Los respaldos cuentan.** Si no conviene modificarlos, hay que llevar registro de los borrados y aplicarlos en lo que se
  restaure (§4.2.6).
- **Hay que poder demostrarlo.** Recomienda verificar cada borrado, y una matriz que cruce tipo de dato, base legal y plazo.

### Qué hay hoy

- **No se puede borrar un contacto.** El esquema separó los datos en `pii` para un anonimizador que nunca se construyó
  (`contact.schema.ts:20`).
- **Vaciar el contacto no alcanzaría.** Su nombre y su correo también están copiados en cada ticket, los mensajes, las
  derivaciones, los certificados, Slack, Linear y Gmail.
- **Los tickets, los eventos y la auditoría se guardan para siempre.** Solo los adjuntos tienen plazo (ADR-0072).
- **No hay forma de corregir** el nombre o el correo de un contacto desde el panel, ni de exportar sus datos.
- **Hay piezas para reusar:** un borrador por contexto (ADR-0115), el borrado de la academia (`EraseReader`), la purga por
  lotes de los adjuntos y el scheduler.

## Decisión

### 1. La solicitud

Un contexto nuevo, `privacy`, con el agregado `PersonalDataRequest`. Cada solicitud tiene un número propio
(`PRI-12`), que se le da a la persona.

- **Tipos:** ver los datos, llevárselos, corregir, borrar, congelar y oponerse a un uso.
- **Plazos** *(propuestos; ⚖)*:

  | Qué | Plazo |
  |---|---|
  | Responder | 30 días corridos desde que se recibió, o un mes si es menos |
  | Prorrogar, una sola vez y con motivo | 30 días corridos |
  | Congelar | 2 días hábiles |

- **El plazo corre desde que la persona lo pidió,** no desde que alguien abrió la solicitud: la fecha se ingresa. La campana
  avisa a los siete y a los dos días de vencer, y al vencer.
- **De dónde llega.** Por ahora la abre a mano el responsable y, si vino en un ticket, lo vincula. Pedirlo desde el widget
  queda para después.
- **Quién la pide.** El responsable registra cómo comprobó la identidad, de una lista cerrada: escribió desde su correo
  registrado, entró con su cuenta del producto u otro medio. Tasuke Desk no guarda copias de documentos.
- **Una persona puede tener varios contactos,** porque Tasuke Desk nunca los une. La solicitud busca por correo exacto y
  por nombre, y el responsable marca cuáles son de ella, también las direcciones que solo están en copia.
- **Rechazar** pide un motivo de una lista cerrada y recuerda informar a la persona que puede reclamar ante la autoridad.
- **Nada se envía solo.** El responsable responde por el canal de siempre. Así no hace falta otra excepción a la regla de
  oro 1.

### 2. Quién puede hacerlo

- **«Responsable de privacidad»** *(decidido por el dueño del producto, 2026-12-31)* es un permiso de la organización que
  otorga su administrador, y queda en la auditoría. Hace falta uno propio porque una solicitud cruza todos los productos, y
  hoy ni el administrador de la organización ve los datos de un contacto (ADR-0057).
- **Abre solo «Privacidad»,** la página de las solicitudes. No da acceso a la bandeja ni a los tickets.
- Las reglas viven en la política del caso de uso, no en la pantalla (regla de oro 9).

### 3. Ver y llevarse los datos

- **Un solo archivo comprimido** con una página legible, un JSON y los adjuntos. Sirve para los dos derechos.
- **Qué lleva:** sus datos de contacto y empresa, los tickets que abrió con su conversación pública, sus archivos, sus
  encuestas, lo que guarda la academia, sus «Me pasa lo mismo», a qué servicios externos llegaron sus datos y cuánto se
  guardan.
- **Datos de otras personas.** El correo y el nombre de quien estaba en copia se reemplazan por «Otra persona».
- **Notas internas y derivaciones.** El derecho a ver también alcanza lo que se escribió sobre la persona, pero la regla de
  oro 2 impide que una nota interna salga. El responsable las lee en la solicitud y escribe un extracto con lo que
  corresponda informar. El archivo dice cuántos textos no se incluyeron y por qué. ⚖
- **Se descarga desde el panel,** con permiso y registro de cada descarga. Se borra a los 7 días *(propuesto)*.

**Precisiones al construirlo (2027-01-01).** El texto de arriba no las decía:

- **Tickets de otras personas.** De ellos va solo lo que escribió quien pide los datos, porque es suyo, sin la conversación que
  citaba ni lo que reenviaba. Uno donde solo estaba en copia no se cuenta: nada en él es suyo.
- **Lo que la persona no ve de sus propios tickets** cuenta como texto interno: el asunto que usa el equipo, los campos ocultos,
  las etiquetas y las solicitudes internas ([ADR-0110](0110-solicitudes-internas-a-otro-producto.md)). Estas últimas copian
  mensajes del cliente, así que nunca se listan como un ticket suyo: sus textos se cuentan con los del ticket del que nacieron.
- **Otras personas en los textos.** Su nombre y su correo se reemplazan también dentro de los mensajes, ticket por ticket: a
  quien participó en uno no se le reconoce en los demás. Los adjuntos no se leen ni se cambian, y el panel lo avisa antes de
  descargar.
- **El archivo dice lo que había al prepararlo.** Cambiar quién es la persona o el extracto lo descarta. Quitar a alguien que no
  era la persona borra también el extracto, porque puede hablar de ese alguien.
- **Una preparación que no termina en 6 horas** se da por fallida, y se puede pedir otra.
- **Un borrado no elimina un archivo ya preparado:** puede ser la copia que la persona pidió antes. Dura 7 días, o hasta que se
  cierre su solicitud.
- **El responsable elige el idioma,** español o inglés, y puede responder sin preparar un archivo.

### 4. Borrar

**Se borra el contenido.** No se cambia el nombre por asteriscos ni por un código.

| Dato | Qué pasa |
|---|---|
| Contacto | Se elimina el documento, con sus identidades, su empresa y sus avisos |
| Tickets que abrió | Se vacían asunto, extracto, campos personalizados, contexto y **todos** los textos: mensajes, notas y derivaciones |
| Adjuntos | Se borran el archivo, su nombre y su huella |
| Tickets donde estaba en copia | Se quitan su dirección y sus propios mensajes. Los demás textos que la nombran se listan para que el responsable decida |
| Encuestas | Se borra el comentario; queda la nota, sin persona |
| Historial de sus tickets y los eventos de donde sale | Se vacían los valores que tuvieron los campos, los nombres de archivo, el comentario de la encuesta y el número que tenía en Zendesk. Queda qué pasó, cuándo y quién lo hizo |
| Academia, certificados y «Me pasa lo mismo» | Se borran |
| Sesiones y enlaces vigentes | Se cierran |
| Buscador | Se actualiza con los documentos |

**Qué queda de un ticket** *(decidido por el dueño del producto, 2026-12-31)*: lo estadístico. Son su número, producto,
tema, estado, prioridad, fechas, equipo, agente asignado, tiempos del SLA y nota de la encuesta. Pierde la empresa, porque
en una de una sola persona la identificaría. Todos los tickets borrados apuntan a una misma «Persona eliminada», así que
tampoco se sabe cuáles eran de la misma. Los informes por producto, tema, equipo y agente no cambian; uno por empresa
dejaría de contar esos tickets. ⚖

**Se siguen las copias.** Un ticket dividido, movido, de seguimiento o nacido de una solicitud interna repite textos y
archivos: el borrado recorre esos vínculos. **Solo son suyas las copias que siguen siendo de ella**: si otro cliente, que
estaba en copia, escribió en un ticket cerrado, el de seguimiento es de ese cliente. No se borra; se trata como los tickets
de otras personas.

**Antes de borrar:**

1. **Vista previa** con cantidades: tickets, mensajes, archivos y copias externas.
2. **Tickets abiertos.** Bloquean el borrado, y la vista previa los lista. El plazo sigue corriendo.
3. **Lo que se debe conservar.** El responsable puede excluir un ticket con un motivo cerrado: obligación legal o
   reclamación. Se decide ticket por ticket, nunca en general, y lo excluido queda congelado (§5).
4. **Confirmar** escribiendo el número de la solicitud. Empieza 24 horas después *(propuesto)* y hasta entonces se puede
   cancelar. Después no hay vuelta atrás.

**Cómo se ejecuta.** Cada contexto registra un borrador de personas (`PersonalDataHolder`), como en ADR-0115. No es una
sola transacción, porque hay archivos y servicios externos: es una tarea del scheduler con un paso por contexto. Cada paso
se puede repetir sin daño y guarda su resultado; si uno falla, se reintenta ese y la solicitud muestra cuál. Al final una
verificación vuelve a buscar a la persona, y la solicitud no se cierra si encuentra algo.

**Si vuelve a escribir,** es un contacto nuevo, sin historia.

**Un inventario que no se desactualiza.** Un archivo declara qué guarda cada colección: nada personal, solo ids o datos
personales, con su plazo y su borrador. Una prueba falla si aparece una colección sin declarar. Es la matriz que recomienda
el EDPB, comprobada por el CI.

### 5. Congelar y corregir

- **Congelar** marca el contacto. Sus tickets cerrados muestran «Datos congelados» en lugar de su contenido, salvo al
  responsable. No salen a Slack, Linear ni asistentes de IA, y no entran en automatizaciones, encuestas ni en el borrado
  por plazo.
- **Un ticket abierto** sigue solo si la persona lo acepta, y el responsable lo registra. ⚖
- **Descongelar** recuerda avisarle antes a la persona, como pide el artículo 18.
- **Corregir** cambia el nombre o el correo en el contacto y en la copia de cada ticket. Los mensajes no se editan. Si el
  dato viene del producto, la solicitud recuerda corregirlo allí también, porque el próximo ingreso lo volvería a traer.

Precisiones al construirlo:

| Caso | Qué pasa |
|---|---|
| Quién lee un ticket congelado | El responsable de privacidad, y solo si ya podía leerlo por su rol: el permiso no abre la bandeja |
| El responsable fuera del panel | En Slack, desde un asistente de IA o en una tarea programada es un agente más: no lee ni encuentra nada congelado |
| Quién lo cambia | Nadie, tampoco el responsable. Tampoco se le suben adjuntos ni se deshace una respuesta que esperaba |
| La empresa de la persona | Nadie la cambia, ni desde un ticket suyo que sigue abierto, y un dominio nuevo no la vincula |
| Lo que dice su producto cuando la persona entra | Se guarda. Es ella quien actúa, y sus datos tienen que ser exactos (artículo 5) |
| Un tablero de reportes | Cuenta el ticket, para todos, sin su empresa ni sus campos: como uno borrado |
| La persona escribe en uno congelado | Se abre un ticket nuevo, como con uno cerrado. No se pierde ningún mensaje |
| Un ticket abierto aceptado, o uno que abre después | Se atiende como cualquiera, Slack incluido, y se congela solo al terminar |
| Un ticket que un borrado conservó (§4) | Se congela cuando el borrado termina |
| Una respuesta que esperaba su hora de envío | No sale, y queda «Fallida» con ese motivo |
| Tickets de otras personas donde escribió o estaba en copia | Siguen: son de quien los abrió |
| Lo que ya está en Slack, Linear o Gmail | Queda allá: congelar no elimina nada |
| La persona entra al widget | Sigue viendo sus tickets: el artículo 18 limita a la organización, no a ella |
| Corregir el correo por uno que tiene otro contacto | Se rechaza. Los contactos no se unen |
| Corregir el correo de un ticket que sigue por correo | La dirección anterior sale del hilo: ninguna respuesta vuelve a ir allí |
| Un certificado de la academia ya emitido | Conserva el nombre con que se emitió |

### 6. Cuánto se guarda

La página «Retención de datos» suma estos plazos. Los de los tickets y la auditoría los decidió el dueño del
producto (2026-12-31); los demás son propuestos ⚖:

| Dato | Plazo | Desde |
|---|---|---|
| Tickets y sus textos | 24 meses por defecto, configurable | Que se cerró o se resolvió |
| Tickets descartados | 90 días | Que se descartó |
| Contactos sin tickets | 24 meses | Su última actividad |
| Eventos ya entregados (`outbox`) | 90 días | Su entrega |
| Auditoría | 24 meses por defecto, configurable | El hecho |

- **Nada se borra hasta que el administrador de la organización guarda el plazo** y confirma cuántos tickets alcanza, igual
  que con los adjuntos (ADR-0072 §10). Hasta entonces no corre ninguna tarea, y la página dice cuántos tickets alcanzarían
  los plazos propuestos.
- **El plazo de los tickets se configura** para toda la organización, y cada producto puede tener el suyo. Va de 1 mes a 10
  años *(propuesto)*, sin «guardar siempre», igual que los adjuntos (ADR-0072). Los demás plazos son de la organización.
- **La auditoría nunca dura menos que los tickets.** Si un producto los guarda 5 años, la auditoría de la organización
  también: es la evidencia de lo que pasó con ellos. El panel no deja guardar un plazo menor, y al alargar el de los tickets
  avisa que alarga los dos.
- **Acortarlo** muestra de nuevo cuántos tickets alcanza y pide confirmación. Alargarlo no recupera lo ya borrado.
- **Es el mismo borrado del §4,** no otro: al vencer, el ticket conserva solo sus datos de medición.
- **Los eventos y la auditoría solo guardan ids,** pero el id de un contacto todavía agrupa los hechos de una persona. Por
  eso también vencen. Antes de borrar eventos hay que comprobar que ninguna clave de deduplicación (ADR-0075) siga
  haciendo falta.

**Precisiones al construirlo (2027-01-01).** El texto de arriba no las decía:

- **Una sola confirmación enciende todos los plazos.** Se eligen el de los tickets y el de la auditoría; los demás son fijos.
- **Lo que no vence:** un ticket abierto, el que un responsable de privacidad decidió conservar (§4) y los de quien tiene una
  solicitud abierta, hasta que se cierre. Si no, podría borrarse lo que la persona pidió ver.
- **Un ticket importado** cuenta desde el día en que se importó, como sus adjuntos (ADR-0072). La importación no trae de vuelta
  uno que ya venció.
- **Un contacto sin tickets** se elimina con todo lo suyo, también lo que leyó, su avance en los cursos y sus certificados.
  Cuentan como actividad escribir, entrar al widget o a la academia. A los que ya existían, los 24 meses les corren desde que se
  actualiza a la versión que trae los plazos. Quien escribió en el ticket de otra persona, o está en copia, espera a que ese
  ticket se borre.
- **Un evento con clave de deduplicación no se borra nunca:** la clave es lo que impide decir lo mismo dos veces. Son pocos,
  como los avisos de las metas por nivel, y solo llevan ids.
- **Las copias en Slack, Linear y Gmail** de un ticket que venció se eliminan solas, como las de una persona (§7). Sus issues de Linear
  se vacían, porque no hay nadie que elija.

### 7. Las copias fuera de Tasuke Desk

El artículo 19 pide avisar a quienes recibieron los datos. Cada destino queda en la solicitud con su resultado: hecho,
pendiente a mano o imposible, con el motivo.

| Destino | Qué se puede hacer | Qué queda a mano |
|---|---|---|
| Slack | Borrar los mensajes que publicó Tasuke Desk, en los hilos y por mensaje directo | Lo que escribieron las personas en Slack |
| Linear | Vaciar el título y la descripción, y borrar los comentarios que creó Tasuke Desk; o eliminar el issue completo | Los comentarios que se escribieron en Linear |
| Gmail | Mover los correos a la papelera, que es lo que permite el acceso actual (`gmail.modify`) | El borrado definitivo inmediato |
| Asistentes de IA | Nada: ya leyeron el contenido | Avisar al proveedor, si corresponde |
| Correos ya enviados | Nada: están en la casilla de quien los recibió | — |
| Zendesk, si el ticket se importó | Nada: la solicitud no lo lista | Eliminar el original allá, mientras esa cuenta exista |

La solicitud no se cierra mientras un destino esté pendiente. Lo que Tasuke Desk no pudo eliminar queda como una tarea, con su
motivo y sus enlaces.

**Precisiones al construirlo (2027-01-01):**

- **Qué pasa con los issues de Linear se elige en cada solicitud,** al confirmar el borrado (decisión del dueño del producto):

  | Opción | Qué queda |
  |---|---|
  | Vaciarlos (por defecto) | El issue, para el equipo que trabaja en él, sin lo que copió Tasuke Desk. Linear guarda las versiones anteriores de la descripción, y quien lee el issue puede abrirlas |
  | Eliminarlos | Nada: se va también lo que escribió el equipo. Linear los guarda 30 días en su papelera |

- **Vaciar borra la descripción completa,** también lo que alguien le agregó en Linear: no se puede separar. El título pasa a ser el número
  del ticket. Un comentario de Tasuke Desk que alguien respondió se reemplaza por un texto fijo, porque borrarlo se llevaría las
  respuestas.
- **Primero se borra adentro y después afuera.** Qué hay que eliminar se anota antes de comenzar, solo con ids, y esa nota se va cuando la
  copia ya no está o alguien la da por eliminada. Un fallo afuera nunca detiene ni deshace el borrado.
- **Los reintentos son solos,** durante un día. Después queda para una persona, que puede volver a intentarlo.
- **«Eliminada» solo se dice de lo que se comprobó.** Un canal al que Tasuke Desk ya no llega, o un issue que Linear dejó de mostrarle,
  queda a mano: que no se vea no quiere decir que ya no esté.
- **«Ya las eliminé» solo vale para lo que la persona vio.** En una solicitud aparece cuando Tasuke Desk ya no tiene nada en camino en ese
  destino. De los tickets vencidos marca las copias que están en pantalla, hasta 50, y después aparecen las siguientes.
- **En el ticket de otra persona** se elimina solo la copia de lo que escribió quien pidió el borrado. Si Tasuke Desk no puede separarla, o si
  es lo que da nombre a ese ticket, queda a mano.
- **Gmail mueve el hilo completo** solo cuando es de un ticket que se borra. Si lo comparte con otro que sigue, mueve sus correos, uno por
  uno.
- **Los mensajes directos de Slack** se anotan desde la versión que trae esta etapa. Los anteriores no se pueden encontrar, y la solicitud lo
  dice.
- **De los tickets vencidos** no hay solicitud: lo que no se pudo eliminar aparece en «Retención de datos», solo para el responsable de
  privacidad. Lo que escribieron las personas en Slack o en Linear sobre ellos no se marca: no es de Tasuke Desk y nadie lo pidió. ⚖
- **Límites conocidos:**
  - Lo que la persona escriba en el ticket de otra después de que el borrado comenzó se elimina adentro, pero su copia no se busca.
  - Un mensaje directo de Slack que salió, pero no se pudo anotar, no se encuentra después. Queda en los registros
    (`slack_direct_message_not_recorded`), con lo que hace falta para eliminarlo a mano.
  - Un hilo de Slack muy largo tarda: Slack limita cuántas páginas deja leer por minuto. Si no termina en un día, queda a mano.
  - Lo que se estaba enviando a Slack o a Linear en el mismo instante en que empieza a eliminarse su copia puede quedar allá.

### 8. Respaldos y prueba

- **Los respaldos no se modifican:** vencen solos. La guía dice cuánto dura cada uno, y ese tiempo se le informa a la
  persona.
- **Registro de borrados.** Guarda ids de contactos y tickets, y la fecha. Se copia fuera de la base, en el almacén de
  adjuntos: si solo estuviera en ella, restaurar un respaldo viejo también lo perdería.
  - **También guarda huellas** de las direcciones y de los identificadores de los correos (Message-ID). Hacen falta para
    reconocerlos cuando vuelven con un respaldo o con la importación. Nunca guarda una dirección, pero quien ya sospecha de una
    y puede leer el registro puede comprobarla. No tiene plazo todavía. ⚖
  - **Con los adjuntos en GridFS, esa copia está en la misma base.** Por eso `scripts/restore.sh` la guarda aparte antes de
    reemplazarla. Si se pierde el servidor, se pierde lo borrado después del último respaldo: `doctor` lo avisa.
- **Restaurar incluye un paso más:** `privacy reapply` vuelve a borrar lo que ya se había borrado, antes de abrir el servicio.
  El script de restauración del Compose lo hace solo y, si no puede, deja el servicio detenido. En Kubernetes es un paso de la
  guía. `doctor` avisa si falta.
- **La importación de Zendesk consulta el registro** para no traer de vuelta un ticket borrado.
- **La prueba** de cada solicitud es su tipo, fechas, resultado por contexto y destino, y quién la atendió. Al cerrarla se
  borran el nombre y el correo de la persona. Se conserva 3 años *(propuesto; ⚖)*.
- **Los eventos y la auditoría** registran cada paso solo con ids.

### 9. Instalación propia y versión alojada

El software es el mismo. Cambia quién responde ante la ley:

| | Instalación propia | Versión alojada |
|---|---|---|
| Responsable de los datos | La organización que la instala | La organización que la contrata |
| Quien opera el servicio | Es la misma organización | Es su encargado: hace falta un contrato ([art. 28][a28]) |
| Una filtración | La organización avisa a la autoridad | El operador avisa a la organización sin demora ([art. 33][a33]) |
| Respaldos y `privacy reapply` | Quien opera la instalación | El operador, para cada organización |
| Al terminar | La organización apaga su instalación | El operador devuelve o borra todo, a elección de ella |

Las etapas de este ADR sirven para los dos casos. Para ofrecer la versión alojada faltan, fuera de este ADR, cerrar una
organización completa, el acceso registrado del operador a los datos y la región donde se guardan.

## Etapas

| Etapa | Qué entrega |
|---|---|
| 1. Borrar | Inventario, permiso, solicitudes con plazos, borrado, copias externas como tareas, registro de borrados y `privacy reapply` |
| 2. Ver y llevarse | El archivo, la revisión de notas internas y las descargas |
| 3. Plazos | Retención de tickets, contactos, eventos y auditoría |
| 4. Congelar y corregir | El congelamiento en todos los canales y la corrección |
| 5. Copias externas | Slack, Linear y Gmail sin trabajo manual |

El RGPD exige todos estos derechos, así que **el cumplimiento llega con la etapa 4**. Oponerse a un uso se resuelve a mano,
con la solicitud abierta.

## Fuera de alcance

- **Los datos de los agentes.** También son personales, pero su relación es laboral y su nombre forma parte del historial.
  Necesitan su propio ADR.
- **Los documentos legales:** política de privacidad, contratos con encargados y registro de tratamientos. Tasuke Desk ayuda
  a cumplir, pero no los reemplaza.
- **La respuesta a una filtración.** Es un procedimiento, no una función: va como guía en [14](../14-operacion.md).
- **Cerrar una organización completa** en la versión alojada, que depende del operador del servicio (ADR-0030).
- **Detectar datos sensibles o de menores** en textos libres.
- **El enlace a la política de privacidad** en el widget y las páginas públicas. Hoy no existe y conviene agregarlo aparte.

## Consecuencias

- Una persona puede pedir que se borren sus datos y la organización puede demostrar que lo hizo.
- **Se pierde contenido útil:** un ticket borrado ya no sirve para buscar cómo se resolvió algo. Lo que valga la pena
  conservar debe estar en un artículo.
- **La empresa cliente también pierde** la conversación de los tickets que abrió esa persona. Para eso está la excepción por
  ticket del §4.
- Todo dato nuevo debe declararse en el inventario: es más trabajo por cambio, a cambio de no olvidar ninguno.
- Borrar eventos impide reconstruir proyecciones anteriores a 90 días. Las estadísticas ya tienen sus propios datos.
- Los tickets ya guardan desde cuándo corre el plazo (ADR-0072). Los contactos no guardan su última actividad: hace falta
  una migración.

## Alternativas consideradas

- **Vaciar `pii` y conservar el contacto,** como preveían ADR-0032 y ADR-0034: es una sola escritura, pero deja copias en
  todo el sistema y sigue agrupando los tickets de una misma persona.
- **Eliminar el ticket entero:** es lo más seguro frente a la ley, pero cambia informes ya entregados y rompe los vínculos
  con derivaciones y otros tickets.
- **Una clave de cifrado por persona,** que se destruye al borrar: resuelve los respaldos, pero impide buscar texto y obliga a
  migrar cada colección.
- **Hacerlo a mano con consultas a la base:** son decenas de colecciones y tres servicios externos. Se olvidaría algo y no
  quedaría prueba.
- **Que lo haga el administrador de cada producto:** un contacto es de toda la organización, y borrarlo desde un producto
  afectaría a los demás.

## Preguntas abiertas

Al dueño del producto no le queda ninguna: decidió las cuatro el 2026-12-31 (§2, §4 y §6).

Para un abogado (⚖): los plazos de Chile, si los datos que quedan de un ticket son anónimos, qué se informa de las notas
internas, los tickets abiertos de un contacto congelado, cuánto guardar la prueba, y si iBuilder es responsable o
encargado de los datos de los usuarios de sus empresas clientes.

[a12]: https://gdpr-info.eu/art-12-gdpr/
[a15]: https://gdpr-info.eu/art-15-gdpr/
[a17]: https://gdpr-info.eu/art-17-gdpr/
[a18]: https://gdpr-info.eu/art-18-gdpr/
[a19]: https://gdpr-info.eu/art-19-gdpr/
[a20]: https://gdpr-info.eu/art-20-gdpr/
[a28]: https://gdpr-info.eu/art-28-gdpr/
[a33]: https://gdpr-info.eu/art-33-gdpr/
[edpb]: https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf
[garrigues]: https://www.garrigues.com/node/16427
[dc]: https://www.diarioconstitucional.cl/estudios-juridicos/alerta-legal-nueva-ley-de-proteccion-de-datos-personales-se-posterga-al-15-de-octubre-de-2027
[hack]: https://blog.hackmetrix.com/derechos-del-titular-ley-21719-como-responder/
