---
# Published on the documentation site by apps/site (Starlight).
title: "Datos personales"
description: "Atender a quien pide ver sus datos, llevárselos, corregirlos, congelarlos o eliminarlos, cuánto se guarda cada dato, los respaldos, y qué hacer ante una filtración."
slug: guias/operacion/datos-personales
sidebar:
  order: 2.11
---

# Datos personales

Cómo atender a una persona que pide algo sobre sus datos, cuánto se guarda cada uno y qué hacer ante una filtración. Forma parte de la guía de
[operación de la instalación autohospedada](../14-operacion.md). Lo que se decidió, y por qué, está en
[ADR-0191](../adr/0191-derechos-sobre-los-datos-personales.md).

> **Antes de eliminar datos de clientes reales o de entregar lo que el equipo escribió sobre ellos,** un abogado tiene que
> confirmar los puntos marcados con ⚖ en ese ADR. Esta guía no es asesoría legal.

## En pocas palabras

1. El administrador de la organización da el permiso **«Responsable de privacidad»** a otra persona, en «Personas».
2. Esa persona registra la solicitud en **«Privacidad»**, con el día en que se la pidieron: el plazo corre desde ese día.
3. Anota cómo comprobó la identidad y marca quién es la persona.
4. Hace lo que la persona pidió:
   - **Ver sus datos o llevárselos:** [prepara el archivo, lo revisa y lo descarga](#ver-los-datos-o-llevárselos).
   - **Eliminarlos:** [revisa qué se elimina y lo confirma](#eliminar-los-datos).
   - **Congelarlos:** [pregunta por los tickets abiertos y los congela](#congelar-los-datos).
   - **Corregirlos:** [cambia el nombre o el correo](#corregir-los-datos).
5. Le responde a la persona por el medio de siempre y cierra la solicitud.

**Tasuke Desk no le envía nada a la persona.** Avisa al responsable en la campana a los 7 y a los 2 días de vencer, y el
día en que vence.

## Quién puede

- **El permiso no lo tiene nadie al instalar.** Lo da y lo quita el administrador de la organización, y queda en la auditoría.
- **Nadie se lo da a sí mismo.** Si la organización tiene un solo administrador, tiene que nombrar a otra persona.
- **Abre «Privacidad»** y deja leer, sin cambiarla, la página «Retención de datos». No da acceso a la bandeja ni a los tickets.

## Plazos

| Qué | Plazo |
|---|---|
| Responder | 30 días corridos desde que la persona lo pidió, o un mes si es menos |
| Extenderlo, una sola vez y con un motivo | 30 días corridos más. Hay que decírselo a la persona antes de que venza el primero |
| Congelar los datos | 2 días hábiles, de lunes a viernes. No se cuentan los feriados, así que el día nunca queda más tarde de lo que pide la ley |

**A mano:** oponerse a un uso se registra con su plazo, pero lo que pide lo tiene que hacer una persona.

## Ver los datos o llevárselos

Las dos solicitudes se atienden con el mismo archivo: un ZIP con una página para leer, los mismos datos en JSON para llevarlos a
otro sistema y los adjuntos.

1. En **«Quién es»**, marcar todos los contactos y direcciones de la persona.
2. En **«Lo que el equipo escribió»**, leer las notas internas y derivaciones de cada ticket y escribir qué se le cuenta de ellas.
3. Con **«Preparar archivo»**, elegir el idioma: español o inglés. Tarda unos minutos y se puede salir de la página. Si en
   6 horas no terminó, queda como fallido y se puede pedir otra vez.
4. **Descargarlo, revisarlo** y entregárselo a la persona.
5. Cerrar la solicitud. El archivo se elimina en ese momento, o a los 7 días si sigue abierta.

Cada descarga queda registrada. Cambiar quién es la persona o lo que se le cuenta elimina el archivo: hay que prepararlo otra vez.
Si se quita a alguien que no era la persona, también se borra lo que se había escrito sobre los textos internos.
También se puede responder sin preparar ninguno.

### Qué lleva el archivo

| Lleva | No lleva |
|---|---|
| Su ficha de contacto y su empresa | Notas internas, derivaciones y solicitudes internas |
| Los tickets que abrió, con lo que ella ve: mensajes, campos y archivos | Lo que no ve de sus tickets: el asunto que usa el equipo, los campos ocultos y las etiquetas |
| Lo que escribió en tickets de otras personas | El resto de esos tickets, la conversación que citaba al responder y los tickets donde solo estaba en copia |
| Encuestas, academia, certificados y «Me pasa lo mismo» | |
| A qué servicios externos llegaron sus datos y cuánto se guardan | |

**El archivo dice cuántos textos quedaron fuera y por qué,** junto con lo que el responsable escribió sobre ellos.

### Qué revisar antes de entregarlo

- **Los adjuntos van tal como se enviaron.** Nadie revisa si adentro hay datos de otras personas.
- **Los nombres y correos de otras personas** que participaron en un ticket se reemplazan por «Otra persona» en sus textos. Un
  apodo, un nombre de pila solo o alguien que participó en otro ticket, pero no en ese, no se reconoce.
- **Lo que la persona respondió dentro de una cita,** en un ticket de otra persona, puede faltar: cuando no se sabe dónde
  termina la cita, se deja fuera lo que sigue, para no mostrar lo que escribió otro.
- **Lo que el responsable escribió** va sin cambios.

## Eliminar los datos

1. Revisar qué se elimina, y conservar los tickets que se deban conservar.
2. Confirmar escribiendo el número de la solicitud. El borrado comienza 24 horas después y hasta entonces se puede cancelar.
   Si hay issues de Linear, elegir ahí si se vacían o se eliminan.
3. Revisar [las copias en Slack, Linear y Gmail](#copias-fuera-de-tasuke-desk): se eliminan solas, y a mano solo lo que quede.

**Si la persona también pidió ver sus datos,** entregarle primero el archivo: después del borrado ya no hay qué poner en él. El
borrado no elimina un archivo ya preparado en otra solicitud; ese se va a los 7 días o al cerrar la suya.

### Qué se elimina y qué queda

| Dato | Qué pasa |
|---|---|
| Su ficha de contacto | Se elimina, con sus identidades y lo que marcó con «Me pasa lo mismo» |
| Los tickets que abrió | Se vacían asunto, campos, contexto y **todos** los textos: mensajes, notas internas y derivaciones, también los que escribieron los agentes |
| Sus archivos | Se eliminan el contenido, el nombre y la huella |
| Tickets de otras personas donde estaba en copia | Se quitan su dirección y lo que escribió |
| Encuestas | Se elimina el comentario y queda la nota |
| Academia y certificados | Se eliminan |
| Sesiones y enlaces vigentes | Dejan de servir |

**Queda lo estadístico de cada ticket:** número, producto, tema, estado, prioridad, fechas, equipo, agente asignado, tiempos
de SLA y nota de la encuesta. En la bandeja dice «Datos eliminados» y ya no admite cambios. Todos apuntan a una misma
«Persona eliminada»: no se puede saber cuáles eran de la misma.

**Lo que frena el borrado:**

- **Un ticket abierto.** Quien lo atiende tiene que resolverlo o cerrarlo; el plazo sigue corriendo.
- **Un ticket que se debe conservar.** Se excluye uno por uno, porque la ley obliga o porque se necesita para un reclamo.

### Lo que Tasuke Desk no encuentra solo

Busca a la persona por su correo exacto y por su nombre completo. **Lo demás lo tiene que revisar el responsable:**

- **Textos de tickets de otras personas que la nombran.** La solicitud los lista (mensajes, notas internas y asuntos) y
  quedan como están, salvo los que se marquen.
- **El ticket que otra persona abrió a partir de uno suyo**, por ejemplo quien estaba en copia y escribió cuando ya estaba
  cerrado. Es de esa otra persona y no se elimina: pierde la dirección y lo que escribió quien pidió el borrado.
- **Un nombre de pila solo** («Ana dice que…») no se busca: nombraría a cualquiera.
- **Las derivaciones, los campos personalizados y los datos técnicos de tickets de otras personas** tampoco se revisan.
- **Los contactos no se unen.** Quien escribió desde dos correos tiene dos fichas: hay que marcar las dos.

### Si el borrado se detiene

La solicitud dice en qué paso y el responsable recibe un aviso. Lo eliminado no vuelve. Tasuke Desk lo reintenta varias
veces; después se pide con «Reintentar ahora». La causa más común es un ticket que se volvió a abrir: resolverlo y
reintentar.

## Congelar los datos

Sirve para quien pide que sus datos se guarden sin usarse, por ejemplo mientras reclama que están mal.

1. Marcar quién es la persona.
2. **Preguntarle por cada ticket abierto.** Uno sigue solo si lo acepta: se anota en «Acepta que … siga». Los demás se congelan y
   nadie puede responderlos.
3. Elegir **«Congelar sus datos»**, responderle y cerrar la solicitud. Los datos siguen congelados después de cerrarla.

**Qué cambia:**

- **En sus tickets se lee «Datos congelados»** en lugar del asunto, los mensajes y el cliente. Solo ve el contenido quien es
  responsable de privacidad, y solo si su rol ya le dejaba leer el ticket.
- **Nadie los cambia ni los responde,** tampoco el responsable. Una respuesta que esperaba su hora de envío no sale.
- **Nadie cambia su empresa,** tampoco desde un ticket suyo que sigue abierto. Si la cambia su producto, se guarda cuando la
  persona vuelve a entrar.
- **Los reportes los siguen contando,** sin su empresa ni sus campos.
- **No van a Slack, a Linear ni a un asistente de IA,** y no los alcanza ninguna regla, encuesta ni plazo.
- **Si la persona escribe,** se abre un ticket nuevo. Se atiende como siempre y se congela solo cuando termina, igual que los que
  aceptó.

**Qué no cambia:** lo que ya estaba en Slack o en Linear, los tickets de otras personas donde escribió y lo que ella ve en el
widget.

### Descongelar

En la pestaña **«Datos congelados»** de «Privacidad» está quién los tiene así. Hay que **avisarle antes a la persona** y
confirmarlo al descongelar. Todo queda como estaba.

Si la solicitud con la que se congeló sigue abierta, deja de figurar como hecha: se puede congelar otra vez desde ahí, o
rechazarla.

## Corregir los datos

1. Marcar quién es la persona. Cada contacto se corrige por separado.
2. Con **«Corregir»**, cambiar el nombre, el correo o los dos. Cambian también en sus tickets, terminados incluidos. Los mensajes
   quedan como se escribieron.
3. **Corregirlo también en el producto,** si la solicitud lo dice: la próxima vez que la persona ingrese, lo que diga el producto
   reemplaza lo de aquí.

- **Un correo que ya tiene otro contacto** se rechaza. Los contactos no se unen.
- **La dirección anterior sale del hilo de correo** de sus tickets: ninguna respuesta vuelve a ir allí.
- **Un certificado de la academia** conserva el nombre con que se emitió.

## Copias fuera de Tasuke Desk

Cuando termina el borrado, Tasuke Desk elimina lo que copió en Slack, Linear y Gmail. **No hay que hacer nada,** salvo que la
solicitud diga «Falta eliminar».

| Dónde | Qué elimina Tasuke Desk | Qué no |
|---|---|---|
| Slack | Los mensajes que publicó, en los hilos y por mensaje directo | Lo que escribieron las personas |
| Linear | Lo que copió en el issue, o el issue completo: se elige al confirmar | Si se vacía, los comentarios del equipo y las versiones anteriores de la descripción, que Linear guarda |
| Gmail | Los correos del ticket, que van a la papelera | Gmail los borra del todo a los 30 días |

La solicitud no se cierra mientras quede una copia. Cada una dice dónde está y por qué no se pudo:

| Motivo | Qué hacer |
|---|---|
| Está desconectado | Volver a conectarlo y elegir «Reintentar» |
| Tasuke Desk no llega a ellas o no tiene permiso | Invitar otra vez al bot al canal, o devolver el acceso al equipo de Linear, y elegir «Reintentar» |
| No se pudo, después de un día | Elegir «Reintentar». Si se repite, [mirar los registros](03-logs.md#copias-fuera-de-tasuke-desk) |
| Queda lo que escribieron otras personas | Leerlo, pedir que eliminen lo que hable de la persona y marcar «Ya las eliminé» |
| Son de tickets de otras personas | Eliminar a mano solo lo que sea de la persona y marcar «Ya las eliminé» |
| Tasuke Desk no sabe cuáles son | Buscarlas, eliminarlas a mano y marcar «Ya las eliminé» |

- **«Ya las eliminé» aparece** cuando Tasuke Desk terminó con las demás copias de ese destino.
- **De los tickets vencidos,** lo que no se pudo eliminar aparece en «Retención de datos», solo para el responsable de privacidad. Ahí el
  botón marca solo las copias que están en pantalla; las siguientes aparecen después.
- **Los mensajes directos de Slack enviados por versiones anteriores** no se pueden encontrar. Hay que pedir a cada agente que elimine los
  suyos, si hace falta.

- **No se pueden recuperar** los correos ya enviados ni lo que leyó un asistente de IA conectado.
- **Si los tickets se importaron de Zendesk,** el original sigue allá y la solicitud no lo lista. Hay que eliminarlo en
  Zendesk mientras esa cuenta exista. Tasuke Desk no lo vuelve a traer.

## Cuánto se guarda

Además de lo que pide cada persona, los datos vencen solos. Los plazos están en **«Retención de datos»** y los cambia el
administrador de la organización.

| Dato | Plazo |
|---|---|
| Tickets resueltos o cerrados | 24 meses, o lo que se elija: de 1 mes a 10 años, para toda la organización o para un producto |
| Tickets descartados | 90 días |
| Clientes sin tickets | 24 meses desde la última vez que escribieron o entraron, con lo que leyeron y sus certificados |
| Registro de auditoría | 24 meses, o lo que se elija. Nunca menos que el ticket que más dura |
| Eventos internos del sistema | 90 días desde que se entregaron |
| Adjuntos | Con su ticket, o antes si se configuró [su propio plazo](02-respaldo-y-restauracion.md#retención-de-los-adjuntos) |

> **Antes de guardarlos en producción,** un abogado tiene que confirmar los plazos ⚖: algunos países obligan a conservar ciertos
> registros más tiempo.

**Para encenderlos:**

1. Abrir «Retención de datos» y elegir los plazos. Mientras nadie los guarde no se borra nada, y la página dice cuántos tickets
   alcanzarían.
2. Guardar y confirmar esa cantidad. **No se puede deshacer:** alargar un plazo después no recupera lo ya borrado.
3. Desde ese momento, una vez al día se borra lo que cumplió su plazo.

**Un ticket vencido queda igual que el de una persona eliminada:** pierde los textos, los archivos y de quién era, y
[conserva lo estadístico](#qué-se-elimina-y-qué-queda).

**No vencen:**

- **Un ticket abierto.** Si se reabre, su plazo vuelve a empezar cuando se resuelva de nuevo.
- **Un ticket que un responsable de privacidad decidió conservar** en una solicitud, aunque ya esté cerrada.
- **Los tickets de quien tiene una solicitud abierta,** hasta que se cierre.
- **Nada de quien tiene sus datos congelados,** hasta que se descongelen.

**Conviene saber:**

- **Un ticket importado de Zendesk** cuenta desde el día en que se importó, no desde que se resolvió allá.
- **Las copias en Slack, Linear y Gmail** de un ticket vencido [se eliminan solas](#copias-fuera-de-tasuke-desk). Sus issues de Linear se
  vacían.
- **Si algo falla,** se intenta otra vez al día siguiente y queda [en los registros](03-logs.md#plazos-de-los-datos).

## Respaldos

Los respaldos no se modifican: **la persona sigue en ellos hasta que vencen.** Hay que decírselo al responderle.

| Dónde sigue | Hasta cuándo | Qué hacer |
|---|---|---|
| Respaldos de la base (`mongodump`, Atlas) | Lo que cada organización los conserve | Definir un plazo y borrar los más viejos |
| Archivos en S3 con versionado, también los que se prepararon para quien pidió ver sus datos | Lo que diga la regla del bucket para las versiones anteriores (35 días con el módulo de Terraform) | **Comprobar que la regla exista.** Sin ella, lo eliminado queda para siempre como versión anterior |
| Respaldos de adjuntos en GridFS | Lo mismo que la base | — |

**Al restaurar un respaldo, vuelve quien se eliminó después de hacerlo.** Hay que eliminarlo otra vez antes de abrir el
servicio: [Personas eliminadas después del respaldo](02-respaldo-y-restauracion.md#personas-eliminadas-después-del-respaldo).

**También se pierde lo que se congeló o se corrigió después de hacerlo,** y eso no se repite solo:
[Datos congelados o corregidos después del respaldo](02-respaldo-y-restauracion.md#datos-congelados-o-corregidos-después-del-respaldo).

## Qué queda como prueba

El tipo de solicitud, las fechas, el resultado de cada paso y de cada destino, y quién la atendió. De un archivo quedan cuándo
se preparó, cuánto llevaba y cuántas veces se descargó. Al cerrarla se eliminan de ella el nombre y el correo de la persona, lo
que se escribió para ella y el archivo. La auditoría guarda cada paso solo con ids.

Aparte queda un **registro de eliminaciones**, que permite repetirlas al restaurar. No tiene nombres ni direcciones: guarda
ids y huellas. Una huella no dice de quién es, pero quien ya sospecha de una dirección y puede leer el registro puede
comprobarla. Está donde los adjuntos y necesita el mismo cuidado que ellos.

## Si hay una filtración

Con el reglamento europeo, la organización tiene **72 horas** desde que lo sabe para avisar a la autoridad de protección de
datos ([artículo 33](https://eur-lex.europa.eu/legal-content/ES/TXT/?uri=CELEX:32016R0679)). Otros países piden otra cosa:
confirmarlo con un abogado.

1. **Anotar la hora** en que se supo y quién la detectó. El plazo corre desde ahí, aunque falte saber el alcance.
2. **Cortar el acceso.** Según qué se filtró: desactivar la cuenta en «Personas», revocar la clave de API, desconectar la
   integración, o cambiar los secretos de la instalación ([Actualizar](01-actualizar.md), [Logs](03-logs.md)).
3. **Guardar la evidencia** antes de limpiar: registros de la API y del proxy, y la auditoría. No borrar respaldos.
4. **Medir el alcance:** qué datos, de cuántas personas y desde cuándo.
5. **Avisar a la autoridad** dentro del plazo, aunque la información esté incompleta: se puede completar después.
6. **Avisar a las personas** cuando el riesgo para ellas sea alto, con lo que pasó y qué pueden hacer.
7. **Dejar registro** de todo, también si se decide no avisar y por qué.

**En la versión alojada,** quien opera el servicio avisa a cada organización afectada sin demora, y la organización avisa a la
autoridad.
