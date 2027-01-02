---
# Published on the documentation site by apps/site (Starlight).
title: "Roles y permisos"
description: "Qué puede hacer cada rol de Tasuke Desk: agente, supervisor, administrador del producto y administrador de la organización."
slug: guias/roles-y-permisos
sidebar:
  order: 3.5
---

# 18 — Roles y permisos

Quién puede realizar cada acción en Tasuke Desk. Los permisos se comprueban siempre en el servidor, en
cada caso de uso: el panel, Slack, el correo y la API aplican exactamente las mismas reglas.

## Cómo se decide un permiso

Tres cosas deciden lo que una persona puede hacer:

1. **Su rol en el producto.** Cada agente tiene, por producto, uno de estos roles, de menor a mayor:
   **Agente**, **Supervisor** y **Administrador del producto**. Un rol mayor incluye lo que permite el
   menor. Un rol en un producto no da nada en otro. En **Tasuke Dojo**, donde se escriben los artículos para
   los clientes, cada persona tiene un rol aparte (ver [Tasuke Dojo](#tasuke-dojo)). En **Tasuke Shirase**, donde se avisa
   de incidentes y mantenciones, el rol es de toda la organización (ver [Tasuke Shirase](#tasuke-shirase)).
2. **Sus equipos.** Pertenecer al **equipo dueño del ticket** (la mesa de ayuda que lo atiende) o al
   **equipo de la derivación** pesa tanto como el rol: hablar con el cliente es solo del equipo dueño,
   sea cual sea el rol.
3. **Si es administrador de la organización.** No es un rol de producto, sino una marca de la cuenta.
   Administra la instalación (personas, productos, integraciones), pero **por sí sola no da acceso a los
   tickets**: para trabajar en un producto necesita además un rol en él.

Aparte está el permiso **«Responsable de privacidad»**, para atender a quien pide algo sobre sus datos. Tampoco es un rol de
producto, y no da acceso a los tickets (ver [Datos personales](#datos-personales)).

Los roles y los equipos siempre se administran en Tasuke Desk; nunca se leen del proveedor de identidad
(Google Workspace u otro).

## Leyenda

| Marca | Significado |
|---|---|
| ✅ | Permitido. |
| ❌ | No permitido. |
| **Equipo** | Solo si es miembro del equipo dueño del ticket. |
| **Trabaja** | Si es del equipo dueño, es la persona asignada al ticket o tiene rol Supervisor o superior. |
| **Derivación** | Solo si es miembro del equipo que tiene la derivación en ese momento. |

La columna **Admin. organización** describe a un administrador de la organización **sin rol** en el
producto. Si además tiene un rol, suma los permisos de ese rol.

La columna **Lector** describe el rol de producto de solo lectura de [ADR-0121](adr/0121-rol-lector.md), por debajo de
Agente. Lo otorga y lo quita el administrador de la organización, como cualquier rol de producto. Un Lector nunca
pertenece a un equipo ni es persona asignable.

## Tickets y respuestas

| Acción | Lector | Agente | Supervisor | Admin. producto | Admin. organización |
|---|---|---|---|---|---|
| Ver todos los tickets del producto | ✅ | ✅ | ✅ | ✅ | ❌ |
| Cambiar prioridad, tema y persona asignada | ❌ | ✅ | ✅ | ✅ | ❌ |
| Cambiar los campos personalizados del ticket (sección «Campos») | ❌ | ✅ | ✅ | ✅ | ❌ |
| Responder al cliente, reenviar una respuesta fallida, respuesta común | ❌ | Equipo | Equipo | Equipo | ❌ |
| Responder al cliente desde un asistente de IA ([ADR-0153](adr/0153-responder-desde-un-cliente-mcp.md)) | ❌ | Equipo ¹² | Equipo ¹² | Equipo ¹² | ❌ |
| Editar un ticket desde un asistente de IA: estado (nunca cerrado), tema, asignado, prioridad, etiquetas y campos ([ADR-0156](adr/0156-modificar-tickets-desde-un-cliente-mcp.md)) | ❌ | Como en el panel ¹³ | Como en el panel ¹³ | Como en el panel ¹³ | ❌ |
| Agregar una nota interna desde un asistente de IA (ADR-0156) | ❌ | Como en el panel ¹³ | Como en el panel ¹³ | Como en el panel ¹³ | ❌ |
| Crear el issue de Linear de un ticket desde un asistente de IA (ADR-0156) | ❌ | Como en el panel ¹³ | Como en el panel ¹³ | Como en el panel ¹³ | ❌ |
| Relacionar tickets | ❌ | Equipo | Equipo | Equipo | ❌ |
| Vincular un ticket a un incidente o una mantención de Tasuke Shirase, o quitarlo ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §5) | ❌ | Equipo | Equipo | Equipo | ❌ |
| Descartar o restaurar, cambiar el asunto, omitir la encuesta de satisfacción | ❌ | Equipo | Equipo | Equipo | ❌ |
| Notas internas, adjuntos, dividir un ticket | ❌ ⁸ | Trabaja | ✅ | ✅ | ❌ |
| Cambiar el estado | ❌ | Trabaja ¹ | ✅ ¹ | ✅ ¹ | ❌ |
| Vincular al cliente con una empresa desde el ticket | ❌ | ❌ | ❌ | ✅ | ❌ |
| Bandeja de triaje (tickets sin producto): ver, clasificar, descartar, notas | ❌ | ✅ ² | ✅ ² | ✅ ² | ❌ |

¹ Además deben cumplirse las condiciones de la transición en el flujo de trabajo (rol mínimo, solo la
persona asignada, equipos permitidos). Ningún rol se salta esas condiciones.
² Cualquier agente que pertenezca al menos a un equipo, en cualquier producto.
⁸ El Lector lee las notas internas y la conversación completa, pero no escribe nada. Descarga los adjuntos de los
mensajes que ve, pero no sube ninguno.
¹² Con las mismas reglas que responder desde el panel, y además con tres condiciones: el asistente tiene el permiso
«Responder a los clientes», el producto tiene encendido «Responder desde asistentes de IA» y el agente no superó el
límite de respuestas por hora de la organización. La respuesta sale 60 segundos después y se puede deshacer en el
panel. Slackbot no puede responder.
¹³ Con las mismas reglas que la misma acción en el panel, y además con tres condiciones: el asistente tiene el permiso del
grupo («Editar los tickets», «Agregar notas internas», «Derivar a otros equipos» o «Crear el issue de Linear»), el
producto tiene encendido el interruptor del grupo y el agente no superó el límite de modificaciones por hora de la
organización (60 por defecto, de 1 a 500). Desde un asistente un ticket nunca pasa a «cerrado». Slackbot no puede.

## Derivaciones

| Acción | Lector | Agente | Supervisor | Admin. producto | Admin. organización |
|---|---|---|---|---|---|
| Derivar un ticket, contestar una solicitud de información | ❌ | Equipo | Equipo | Equipo | ❌ |
| Derivar un ticket desde un asistente de IA (ADR-0156) | ❌ | Equipo ¹³ | Equipo ¹³ | Equipo ¹³ | ❌ |
| Tomar, pedir información, devolver, redirigir | ❌ | Derivación | Derivación | Derivación | ❌ |
| Resolver | ❌ | Derivación, si la tomó | Derivación | Derivación | ❌ |
| Asignar o liberar | ❌ | Derivación | ✅ | ✅ | ❌ |
| Notas de la derivación | ❌ | Equipo o Derivación | Equipo o Derivación | Equipo o Derivación | ❌ |
| Ver una derivación o la cola de un equipo | ❌ ⁹ | Equipo o Derivación | ✅ | ✅ | ❌ |

Quien solo pertenece al equipo de la derivación ve el ticket y sus adjuntos, pero no escribe notas
internas del ticket ni habla con el cliente.

⁹ El Lector lee las derivaciones igual que un Agente: como no pertenece a ningún equipo, no ve las derivaciones, su
diálogo ni las colas de los equipos, y no es asignable.

## Configuración del producto

| Acción | Lector | Agente | Supervisor | Admin. producto | Admin. organización |
|---|---|---|---|---|---|
| Ver la configuración (equipos, estados, flujos, temas, SLA, ajustes) | ✅ | ✅ | ✅ | ✅ | Parcial ³ |
| Equipos y sus miembros | ❌ | ❌ | ❌ | ✅ | ❌ |
| Estados, flujos de trabajo y temas | ❌ | ❌ | ❌ | ✅ | ❌ |
| Campos personalizados y sus reglas por tema (página «Formulario», [ADR-0118](adr/0118-campos-personalizados-del-ticket.md)) | ❌ | ❌ | ❌ | ✅ | ❌ |
| Usar un campo de la organización en el producto o dejar de usarlo (página «Formulario», [ADR-0120](adr/0120-catalogo-de-campos-de-la-organizacion.md)) ¹⁰ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Campos de la organización: crearlos, editarlos, archivarlos y restaurarlos; usarlos en varios productos a la vez (página «Campos de la organización») ¹⁰ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Pasar un campo propio de un producto a la organización, con el mismo id (página «Formulario», ADR-0120 §5) ¹⁰ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Unificar el campo propio de un producto con un campo de la organización de la misma clave, y ver su avance y cuántos tickets afecta, no cuáles (página «Campos de la organización», ADR-0120 §5) ¹⁰ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Políticas de SLA | ❌ | ❌ | ❌ | ✅ | ❌ |
| Reglas de automatización | ❌ | ❌ | ❌ | ✅ | ❌ |
| Ajustes de respuesta, acuse de recibo y aviso de derivación | ❌ | ❌ | ❌ | ✅ | ❌ |
| Encuesta de satisfacción | ❌ | ❌ | ❌ | ✅ | ❌ |
| Identidad de clientes (claves, JWKS, orígenes del widget) | ❌ | ❌ | ❌ | ✅ | Solo ver |
| Crear un producto | ❌ | ❌ | ❌ | ❌ | ✅ |
| Renombrar un producto | ❌ | ❌ | ❌ | ✅ | ✅ |
| Casillas de correo del producto | ❌ | ❌ | ❌ | ✅ | ✅ |
| Casilla de correo por defecto (sin producto) | ❌ | ❌ | ❌ | ❌ | ✅ |
| Grupos de productos: crearlos, renombrarlos y eliminarlos; sus miembros, su identidad de clientes, sus alias y su apariencia ⁷ | ❌ | ❌ | ❌ | ❌ | ✅ |
| Ver los alias de los grupos que apuntan al producto (condición de alias de las reglas, filtros de los informes) | ✅ | ✅ | ✅ | ✅ | ❌ |
| Contenido de los tickets para los asistentes de IA (cinco interruptores: conversación, notas internas, diálogo de la derivación, datos del ticket y adjuntos, [ADR-0104](adr/0104-contenido-de-los-tickets-en-los-clientes-mcp.md) y [ADR-0157](adr/0157-adjuntos-en-los-clientes-mcp.md)) | ❌ | ❌ | ❌ | Si la organización lo permite ¹¹ | ✅ ¹¹ |
| Responder desde asistentes de IA (interruptor del producto, [ADR-0153](adr/0153-responder-desde-un-cliente-mcp.md)) | ❌ | ❌ | ❌ | Si la organización lo permite ¹¹ | ✅ ¹¹ |
| Editar tickets, notas internas, derivar y issues de Linear desde asistentes de IA (cuatro interruptores del producto, [ADR-0156](adr/0156-modificar-tickets-desde-un-cliente-mcp.md)) | ❌ | ❌ | ❌ | Si la organización lo permite ¹¹ | ✅ ¹¹ |

³ Algunas pantallas de configuración se pueden leer sin rol en el producto; las de trabajo diario no.

⁷ Solo el administrador de la organización, también para ver un grupo: un Administrador del producto no
ve ni cambia los grupos, aunque su producto sea miembro. Los alias que apuntan a un producto los ve, como
sus temas, cualquier rol en ese producto.

¹⁰ El administrador del producto ve los campos de la organización para elegir cuáles usar, pero no en qué
otros productos se usan: eso solo lo ve el administrador de la organización. En un campo de la organización,
el producto decide el orden, la regla por tema, la condición, si lo ve el cliente y si se comparte con las
integraciones; el nombre, la ayuda y las opciones son de la organización.

¹¹ El administrador de la organización los enciende o apaga en cualquier producto, aunque no sea miembro:
es una excepción a la regla de que no opera los productos, porque autoriza una salida de datos de la
organización hacia un tercero. El Administrador del producto los ve siempre, pero solo los cambia en sus
productos mientras la organización lo permite; si la organización lo retira, los interruptores quedan
como están. Los interruptores de acciones («Responder desde asistentes de IA» y los cuatro grupos de ADR-0156) tienen su propio
permiso de la organización, distinto del permiso del contenido y el mismo para los cinco.
El interruptor «Adjuntos» ([ADR-0157](adr/0157-adjuntos-en-los-clientes-mcp.md)) sigue la misma regla que los otros
cuatro tipos de contenido: lo enciende el administrador de la organización en cualquier producto, o el administrador del
producto en sus productos mientras la organización delegue el contenido (una sola delegación para los cinco tipos). Además
necesita el permiso «Adjuntos» del asistente, que solo decide el administrador de la organización y que Slackbot no tiene.

### Respuestas rápidas

| Alcance | Quién las usa | Quién las administra |
|---|---|---|
| Del producto | Todos los agentes del producto | Admin. producto |
| De un equipo | Los miembros del equipo | Los miembros del equipo y el Admin. producto |
| Personales | Solo su dueño | Solo su dueño |

El Lector (ADR-0121) no usa ni administra respuestas rápidas de ningún alcance.

## Tasuke Dojo

Los artículos para los clientes ([ADR-0170](adr/0170-academia-para-clientes.md) §9). Dojo tiene dos roles propios por
producto, **Autor** y **Editor**, que se dan y se quitan aparte de los de Desk. El Administrador del producto lo es en las
dos aplicaciones. Quien solo tiene un rol en Dojo **nunca ve un ticket**, un contacto ni la configuración del producto:
solo su nombre, sus temas y su marca. La configuración que usan las dos aplicaciones está en los dos menús, para quien la
administra: del producto, los temas, la marca y la identidad de clientes; de la organización, los productos y sus grupos, la
marca, las personas y el acceso.

| Acción | Con un rol en Desk, sin rol en Dojo | Autor | Editor | Admin. producto | Admin. organización |
|---|---|---|---|---|---|
| Leer los artículos publicados | ✅ | ✅ | ✅ | ✅ | ❌ |
| Escribir y editar borradores, subir imágenes y videos, ver las versiones | ❌ | ✅ | ✅ | ✅ | ❌ |
| Confirmar que un artículo sigue vigente | ❌ | Si está a su cargo | ✅ | ✅ | ❌ |
| Publicar, archivar y restaurar | ❌ | ❌ | ✅ | ✅ | ❌ |
| Ver y armar los cursos y las rutas, publicarlos y archivarlos | ❌ | ❌ | ✅ | ✅ | ❌ |
| Escribir el examen de un artículo o de un curso, y ver cuánta gente falla cada pregunta | ❌ | ❌ | ✅ | ✅ | ❌ |
| Ver quién completó un artículo, quién terminó un curso o una ruta y quién aprobó un examen (nombre, empresa y día) | ❌ | ❌ | ✅ | ✅ | ❌ |
| Dar un certificado con un examen, un curso o una ruta, ver el de cada persona y anularlo | ❌ | ❌ | ✅ | ✅ | ❌ |
| Cambiar la persona a cargo y la fecha de revisión | ❌ | ❌ | ✅ | ✅ | ❌ |
| Ver los indicadores de los artículos | ❌ | ❌ | ✅ | ✅ | ❌ |
| Ver los temas con más tickets que no tienen un artículo | ❌ | ❌ | Si tiene un rol en Desk ¹⁴ | ✅ | ❌ |
| Sugerir artículos en el widget (apagado por defecto) | ❌ | ❌ | ❌ | ✅ | ❌ |
| Poner el nombre y la dirección de la academia | ❌ | ❌ | ❌ | ✅ | ❌ |
| Configurar y encender el portal de la academia (apagado por defecto) ²⁰ | ❌ | ❌ | ❌ | ✅ | ❌ |
| Elegir cómo se ven los certificados: encabezado, marco, medalla, título y firma | ❌ | ❌ | ❌ | ✅ | ❌ |
| Permitir que los certificados tengan un enlace público (apagado por defecto) | ❌ | ❌ | ❌ | ✅ | ❌ |
| Permitir que las empresas vean el avance de su gente (apagado por defecto) | ❌ | ❌ | ❌ | ✅ | ❌ |
| Borrar lo que se guarda de lo que leyó, completó y aprobó una persona, con sus certificados, desde su ficha en Contactos | ❌ | ❌ | ❌ | ✅ | ❌ |

Lo que un cliente leyó antes de abrir un ticket, en el widget o en la academia, se ve junto al ticket, en Desk: lo ve quien
puede leer el ticket, y un rol en Dojo no alcanza. En la ficha del contacto en Contactos se ven además los últimos
artículos que abrió: los ve cualquiera con un rol en Desk en ese producto, también de solo lectura; un rol solo en Dojo,
no. Borrarlo sigue siendo del administrador del producto.

Los clientes del producto leen todo lo publicado, artículos, cursos y rutas, sin otro permiso, en la academia y en las sugerencias
del widget. Cada uno ve su propio avance. El de otra persona lo ve solo quien sigue la capacitación de su empresa: hace falta que
su producto lo marque en el token y que el administrador lo haya encendido. Ve qué completó o aprobó la gente de esa empresa, y
cuándo, por persona o por ruta, curso y artículo; nunca su nota ni sus intentos. Qué respondió alguien en un examen no se guarda, así
que no lo ve nadie. Su certificado lo ven esa persona y los editores del producto; por qué se anuló, solo ellos. Si el producto
lo permite y la persona lo hace público, lo ve también quien tenga el enlace, sin cuenta: nadie del equipo puede decidirlo
por ella. Quien puede responder a un cliente puede poner en la respuesta el enlace a un artículo publicado, con «Insertar
artículo».

¹⁴ Cuenta los tickets que esa persona ve en la bandeja del producto.

²⁰ El de un producto ([ADR-0176](adr/0176-portal-de-la-academia.md) §3). El de un grupo de productos lo configura el
administrador de la organización, en la página del grupo. Los dominios los agrega quien opera la instalación.

## Tasuke Shirase

Los incidentes y las mantenciones que se avisan a los clientes
([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §9). Tiene un solo rol, **Publicador**, que es de la organización y no
de un producto. Quien solo tiene ese rol **nunca ve un ticket**, un contacto ni la configuración de un producto. Un rol solo en
Dojo no abre Shirase. Su menú tiene también la configuración de la organización que usa, para quien la administra: los productos y
sus grupos, la marca y las páginas públicas, las personas y el acceso.

| Acción | Con un rol en Desk | Publicador | Admin. organización |
|---|---|---|---|
| Ver los componentes, sus grupos y en qué widgets se ven | ✅ | ✅ | ✅ |
| Crear, editar, ordenar y eliminar componentes y grupos, y elegir dónde se ven | ❌ | ❌ | ✅ |
| Ver los comunicados, también los borradores | ✅ | ✅ | ✅ |
| Escribir, cambiar y descartar borradores, y ver los nombres de las empresas para elegir a cuáles les llega | ✅ ¹⁵ | ✅ | ✅ |
| Juntar borradores en uno, e ignorar en un borrador un componente que sugiere una alerta | ✅ ¹⁵ | ✅ | ✅ |
| Publicar, actualizar, corregir y cerrar un incidente o una mantención | ❌ | ✅ | ✅ |
| Sumar borradores a un incidente publicado, e ignorar ahí un componente que sugiere una alerta | ❌ | ✅ | ✅ |
| Ver cuántas personas dijeron «Me pasa lo mismo» de un incidente | ✅ | ✅ | ✅ |
| Ver quiénes son | ✅ ¹⁶ | ❌ | ❌ |
| Ver cuántos tickets hay vinculados | ✅ | ✅ | ✅ |
| Ver cuáles son | ✅ ¹⁷ | ❌ | ❌ |
| Ver las conexiones con herramientas de monitoreo y lo que enviaron | ❌ | ✅ | ✅ |
| Ver los servicios del monitoreo, decir qué componentes afecta cada uno, agregarlos y quitarlos | ❌ | ✅ | ✅ |
| Conectar una herramienta, cambiar su clave y revocarla | ❌ | ❌ | ✅ ¹⁸ |
| Ver las páginas de estado en el panel, cómo quedan y copiar su enlace | ✅ | ✅ | ✅ |
| Encender y apagar las páginas de estado, y cambiar su dirección, su hora y cómo cuentan los últimos 90 días | ❌ | ❌ | ✅ ¹⁹ |

¹⁵ Menos el Lector. Un token de acceso personal puede escribir y juntar borradores, pero nunca publica ni cambia un incidente
publicado.
¹⁶ Solo la mesa de ayuda, y solo a los contactos que conoce su producto: el nombre, la empresa y cuándo lo dijeron. A los 90
días de resuelto el incidente queda solo la cantidad.
¹⁷ Solo los tickets que esa persona ve en Desk. La cantidad los cuenta a todos, menos los descartados, y dice cuántos son de
cada producto. Responderles juntos es de la mesa de ayuda de ese producto.
¹⁸ Nunca con un token de acceso personal: una conexión lleva una credencial.
¹⁹ Tampoco con un token de acceso personal: lo que se enciende lo ve cualquiera que tenga el enlace, sin iniciar sesión.

La hora de una mantención se le recuerda a quien la publicó. Si ya no puede publicar, a todos los que pueden.

## Contactos y empresas

| Acción | Lector | Agente | Supervisor | Admin. producto | Admin. organización |
|---|---|---|---|---|---|
| Ver contactos del producto | ✅ ⁴ | ✅ ⁴ | ✅ ⁴ | ✅ ⁴ | ❌ |
| Editar un contacto | ❌ | ❌ | ❌ | ✅ | ❌ |
| Ver empresas | ✅ | ✅ | ✅ | ✅ | ✅ |
| Administrar el registro de empresas | ❌ | ❌ | ❌ | ❌ | ✅ |

Son contactos de un producto quienes se identificaron con él, tienen un ticket en él o abrieron uno de sus artículos
([ADR-0170](adr/0170-academia-para-clientes.md) §10). Para vincular a alguien con una empresa tiene que cumplir una de las
dos primeras.

⁴ El correo del contacto solo lo ven los miembros del equipo dueño del producto.

## Datos personales

Las solicitudes de «Privacidad» ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §2) cruzan todos los productos, así
que ningún rol las atiende: hace falta el permiso **«Responsable de privacidad»**, que nadie tiene al instalar.

| Acción | Cualquier rol en Desk | Admin. organización | Responsable de privacidad |
|---|---|---|---|
| Dar o quitar el permiso | ❌ | ✅ ⁶ | ❌ |
| Ver, registrar, extender, responder o rechazar solicitudes | ❌ | ❌ | ✅ |
| Buscar a la persona y ver qué se elimina ²¹ | ❌ | ❌ | ✅ |
| Leer lo que el equipo escribió en los tickets de quien pidió ver sus datos ²¹ | ❌ | ❌ | ✅ |
| Preparar y descargar el archivo con los datos de una persona | ❌ | ❌ | ✅ |
| Eliminar los datos de una persona, y cancelarlo antes de que comience | ❌ | ❌ | ✅ |
| Congelar y descongelar los datos de una persona, y corregir su nombre o su correo | ❌ | ❌ | ✅ |
| Leer un ticket con los datos congelados | ❌ | ❌ | Solo si su rol ya le deja leer ese ticket |
| Cambiar o responder un ticket con los datos congelados | ❌ | ❌ | ❌ |

²¹ Ve el nombre y el correo de los contactos que coinciden, y los textos de tickets de otras personas que nombran a quien lo
pidió. En una solicitud para ver los datos o llevárselos lee también las notas internas y derivaciones de los tickets de esa
persona, para decidir qué contarle. No abre la bandeja ni los tickets: para eso necesita además un rol en el producto.

Nada de esto se puede hacer con un token de acceso personal.

## Reportes

| Acción | Lector | Agente | Supervisor | Admin. producto | Admin. organización |
|---|---|---|---|---|---|
| Reporte de satisfacción | Según ajuste ⁵ | Según ajuste ⁵ | Según ajuste ⁵ | ✅ | ❌ |
| Desglose del reporte por persona asignada | ❌ | ❌ | ✅ | ✅ | ❌ |
| Ver un tablero de informes del producto | Según el tablero ²² | Según el tablero ²² | Según el tablero ²² | ✅ | ❌ |
| Ver en un tablero las tarjetas por agente | ❌ | ❌ | ✅ | ✅ | ❌ |
| Crear, editar o eliminar un tablero del producto | ❌ | ❌ | ✅ ²² | ✅ | ❌ |
| Ver un tablero de varios productos (en «Organización») | Según el tablero ²³ | Según el tablero ²³ | Según el tablero ²³ | Según el tablero ²³ | ❌ |
| Crear, editar o eliminar un tablero de varios productos | ❌ | ❌ | ✅ ²³ | ✅ ²³ | ❌ |

⁵ Cada producto elige el rol mínimo que ve el reporte; por defecto, solo el Administrador del producto. El ajuste admite
también al Lector (ADR-0121).

²² Cada tablero tiene su rol mínimo, desde Lector hasta Administrador del producto; uno nuevo es para supervisores y administradores
([ADR-0192](adr/0192-tableros-de-informes.md) §4). Nadie elige un rol más alto que el suyo. El tablero «Tiempo en estado» nació con el
rol mínimo que tenía el reporte al que reemplaza.

²³ El rol hace falta en **todos** los productos del tablero (ADR-0192 §8): el mínimo para verlo, y Supervisor o más para crearlo,
editarlo o eliminarlo. Administrar la organización no alcanza.

Los filtros por grupo de productos y por alias no cambian quién ve un reporte: siguen su acceso.

## Personas e instalación

| Acción | Lector | Agente | Supervisor | Admin. producto | Admin. organización |
|---|---|---|---|---|---|
| Ver las personas | ❌ | ❌ | ❌ | De sus productos | ✅ |
| Registrar, invitar o vincular una identidad | ❌ | ❌ | ❌ | ❌ | ✅ |
| Dar o quitar roles de producto, en Desk y en Tasuke Dojo | ❌ | ❌ | ❌ | ❌ | ✅ ⁶ |
| Dar o quitar el rol Publicador de Tasuke Shirase | ❌ | ❌ | ❌ | ❌ | ✅ ⁶ |
| Nombrar o quitar administradores de la organización | ❌ | ❌ | ❌ | ❌ | ✅ ⁶ |
| Dar o quitar el permiso «Responsable de privacidad» | ❌ | ❌ | ❌ | ❌ | ✅ ⁶ |
| Desactivar o reactivar una cuenta | ❌ | ❌ | ❌ | ❌ | ✅ ⁶ |
| Proveedores de identidad | ❌ | ❌ | ❌ | ❌ | ✅ |
| Claves de API | ❌ | ❌ | ❌ | ❌ | ✅ |
| Conectar Slack y elegir el canal de triaje | ❌ | ❌ | ❌ | ❌ | ✅ |
| Elegir el canal de Slack del producto o de un equipo | ❌ | ❌ | ❌ | ✅ | ❌ |
| Cliente de Gmail | ❌ | ❌ | ❌ | ❌ | ✅ |
| Importar desde Zendesk | ❌ | ❌ | ❌ | ❌ | ✅ |
| Motor de búsqueda de tickets | ❌ | ❌ | ❌ | ❌ | ✅ |
| Plazos de los datos ([ADR-0191](adr/0191-derechos-sobre-los-datos-personales.md) §6). También los lee el responsable de privacidad | ❌ | ❌ | ❌ | Solo ver | ✅ |
| Retención de adjuntos y contenido en integraciones | ❌ | ❌ | ❌ | Solo ver | ✅ |
| Asistentes de IA: habilitarlos, sus permisos de contenido (incluido «Adjuntos», que Slackbot nunca recibe) y sus permisos de acciones: responder, editar tickets, notas internas, derivar y Linear (no para Slackbot) ([ADR-0104](adr/0104-contenido-de-los-tickets-en-los-clientes-mcp.md), [ADR-0153](adr/0153-responder-desde-un-cliente-mcp.md), [ADR-0156](adr/0156-modificar-tickets-desde-un-cliente-mcp.md)) | ❌ | ❌ | ❌ | Solo ver | ✅ |
| Permitir que el administrador de cada producto encienda el contenido de sus productos para los asistentes de IA | ❌ | ❌ | ❌ | Solo ver | ✅ |
| Permitir que el administrador de cada producto encienda las acciones desde asistentes de IA en sus productos (responder y los cuatro grupos de ADR-0156) | ❌ | ❌ | ❌ | Solo ver | ✅ |
| Límite de respuestas por agente y por hora desde asistentes de IA | ❌ | ❌ | ❌ | Solo ver | ✅ |
| Límite de modificaciones por agente y por hora desde asistentes de IA (60 por defecto, [ADR-0156](adr/0156-modificar-tickets-desde-un-cliente-mcp.md)) | ❌ | ❌ | ❌ | Solo ver | ✅ |
| Estado de la instalación y primeros pasos | ❌ | ❌ | ❌ | ❌ | ✅ |

⁶ Nadie puede cambiar su propia cuenta (roles, administración, desactivación): lo hace otro
administrador de la organización. El último administrador de la organización no se puede quitar ni
desactivar.

## Otros actores

No todo lo hace una persona del equipo:

- **Cliente** (con el token firmado por el producto, o por correo): abre tickets en su producto, ve sus
  propios tickets y escribe en ellos. Nunca cambia prioridad, tema, asunto ni estado, y nunca ve notas
  internas. Desde el widget edita los campos personalizados que puede ver mientras el ticket no esté
  resuelto, cerrado ni descartado (ADR-0118 §10). Lee los artículos publicados del producto mientras este los sugiera en
  el widget (ADR-0170 §4). Las claims `tasuke_fields` y `tasuke_context` de su token son
  datos, nunca permisos: no cambian su `ActorRef` ni sus alcances, y un valor de un campo «Del sitio» solo vale si está
  entre las opciones del token de esa misma petición (ADR-0118 §7). No ve ni edita los campos de contexto.
- **Producto con clave de API**: crea tickets en nombre de sus clientes. No administra nada. Al abrir un ticket puede dar
  cualquier `{ value, label }` en un campo «Del sitio» y el contexto del producto de los dos orígenes (`PAGE` y `TOKEN`),
  porque es el backend del propio producto (ADR-0118 §7, §8).
- **Herramienta de monitoreo** (con la clave de su conexión): envía señales a su organización
  ([ADR-0173](adr/0173-comunicados-y-estado-del-servicio.md) §6). No lee nada, no ve un ticket y nunca publica ni cierra un
  comunicado.
- **Regla de automatización**: actúa solo sobre los tickets de su producto. Asigna, cambia prioridad y
  tema, agrega notas internas de texto y solo usa transiciones de estado sin condiciones de rol,
  asignación o equipo. Puede decidir por un campo personalizado (nunca uno de contexto informado por la página), pero
  ninguna acción cambia sus valores (ADR-0118 §13).
- **Sistema**: envía los avisos automáticos (acuse de recibo, aviso de derivación, avisos de reglas,
  encuesta de satisfacción) y hace limpiezas, como quitar la asignación de una cuenta desactivada.
