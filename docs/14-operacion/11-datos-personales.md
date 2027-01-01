---
# Published on the documentation site by apps/site (Starlight).
title: "Datos personales"
description: "Atender a quien pide que se eliminen sus datos, qué se elimina y qué queda, los respaldos, y qué hacer ante una filtración."
slug: guias/operacion/datos-personales
sidebar:
  order: 2.11
---

# Datos personales

Cómo atender a una persona que pide algo sobre sus datos y qué hacer ante una filtración. Forma parte de la guía de
[operación de la instalación autohospedada](../14-operacion.md). Lo que se decidió, y por qué, está en
[ADR-0191](../adr/0191-derechos-sobre-los-datos-personales.md).

> **Antes de eliminar datos de clientes reales,** un abogado tiene que confirmar los puntos marcados con ⚖ en ese ADR. Esta
> guía no es asesoría legal.

## En pocas palabras

1. El administrador de la organización da el permiso **«Responsable de privacidad»** a otra persona, en «Personas».
2. Esa persona registra la solicitud en **«Privacidad»**, con el día en que se la pidieron: el plazo corre desde ese día.
3. Anota cómo comprobó la identidad, marca quién es la persona y revisa qué se elimina.
4. Confirma escribiendo el número de la solicitud. El borrado comienza 24 horas después y hasta entonces se puede cancelar.
5. Elimina a mano las copias que quedaron en Slack, Linear y Gmail.
6. Le responde a la persona por el medio de siempre y cierra la solicitud.

**Tasuke Desk no le envía nada a la persona.** Avisa al responsable en la campana a los 7 y a los 2 días de vencer, y el
día en que vence.

## Quién puede

- **El permiso no lo tiene nadie al instalar.** Lo da y lo quita el administrador de la organización, y queda en la auditoría.
- **Nadie se lo da a sí mismo.** Si la organización tiene un solo administrador, tiene que nombrar a otra persona.
- **Abre solo «Privacidad».** No da acceso a la bandeja ni a los tickets.

## Plazos

| Qué | Plazo |
|---|---|
| Responder | 30 días corridos desde que la persona lo pidió, o un mes si es menos |
| Extenderlo, una sola vez y con un motivo | 30 días corridos más. Hay que decírselo a la persona antes de que venza el primero |
| Congelar los datos | 2 días hábiles, de lunes a viernes. No se cuentan los feriados, así que el día nunca queda más tarde de lo que pide la ley |

**Hoy solo se ejecuta el borrado.** Ver los datos, llevárselos, corregirlos, congelarlos u oponerse a un uso se registran con
su plazo, pero lo que piden se hace a mano.

## Qué se elimina y qué queda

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

## Copias fuera de Tasuke Desk

La solicitud no se cierra mientras quede una pendiente en Slack, Linear o Gmail: muestra los enlaces, se eliminan a mano y se
marca «Ya las eliminé».

- **No se pueden recuperar** los correos ya enviados ni lo que leyó un asistente de IA conectado.
- **Si los tickets se importaron de Zendesk,** el original sigue allá y la solicitud no lo lista. Hay que eliminarlo en
  Zendesk mientras esa cuenta exista. Tasuke Desk no lo vuelve a traer.

## Respaldos

Los respaldos no se modifican: **la persona sigue en ellos hasta que vencen.** Hay que decírselo al responderle.

| Dónde sigue | Hasta cuándo | Qué hacer |
|---|---|---|
| Respaldos de la base (`mongodump`, Atlas) | Lo que cada organización los conserve | Definir un plazo y borrar los más viejos |
| Archivos en S3 con versionado | Lo que diga la regla del bucket para las versiones anteriores (35 días con el módulo de Terraform) | **Comprobar que la regla exista.** Sin ella, lo eliminado queda para siempre como versión anterior |
| Respaldos de adjuntos en GridFS | Lo mismo que la base | — |

**Al restaurar un respaldo, vuelve quien se eliminó después de hacerlo.** Hay que eliminarlo otra vez antes de abrir el
servicio: [Personas eliminadas después del respaldo](02-respaldo-y-restauracion.md#personas-eliminadas-después-del-respaldo).

## Qué queda como prueba

El tipo de solicitud, las fechas, el resultado de cada paso y de cada destino, y quién la atendió. Al cerrarla se eliminan
de ella el nombre y el correo de la persona. La auditoría guarda cada paso solo con ids.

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
