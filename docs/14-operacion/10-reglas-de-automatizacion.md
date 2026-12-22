---
# Published on the documentation site by apps/site (Starlight).
title: "Reglas de automatización de tickets"
description: "Guía para administradores de producto: pantalla de automatizaciones, disparadores, condiciones, acciones, historial y reglas precreadas de acuse, aviso al derivar, aviso al mover y aviso al dividir."
slug: guias/operacion/reglas-de-automatizacion
sidebar:
  order: 2.10
---

# Reglas de automatización de tickets

Esta guía es para **administradores de un producto** (`PRODUCT_ADMIN`). Las reglas viven en **Producto ›
Automatizaciones** (`/product/automations`). El comportamiento completo está en
[ADR-0085](../adr/0085-automatizaciones-de-tickets.md).

Requiere una versión con panel de automatizaciones (a partir de **0.6.0** en
[Notas de versión](../17-notas-de-version.md)).

## Qué hace una regla

Cada regla tiene un **disparador** (evento o tiempo), **condiciones** sobre el ticket y **acciones** que ejecuta el
motor con el actor «Automatización». Las reglas con el **mismo disparador** se evalúan **en el orden de la lista**; una
regla puede marcar **no seguir con las demás**. Lo que hace una regla **no dispara** otras reglas por evento.

En el ticket, el historial y la campana muestran **Automatización: «nombre de la regla»** cuando aplica. Las notas
internas de una regla no llevan nombre de persona en integraciones externas.

## Pantalla de automatizaciones

- **Lista por disparador:** las reglas se agrupan por lo que las pone en marcha, porque el orden solo cuenta entre las
  que tienen el mismo disparador. Cuando un grupo tiene más de una, cada regla lleva su número. Las reglas por tiempo
  forman un solo grupo, que se revisa una vez por hora.
- **Última vez:** cada fila dice cuándo se aplicó la regla por última vez. «Nunca se aplicó» es una regla reciente sin
  ejecuciones; «Sin aplicarse en 90 días», una más antigua, porque el historial guarda 90 días.
- **Cada regla en una frase:** bajo el nombre, la lista dice a qué tickets alcanza y qué hace, por ejemplo «Si el canal
  es correo: cambia la prioridad a Alta.». «Lo ve el cliente.» marca las que envían un aviso al cliente.
- **Encender y apagar:** el interruptor de cada regla se aplica al momento, sin guardar.
- **Menú «⋯»:** «Subir» y «Bajar» dentro del grupo, el historial, «Editar», «Duplicar» y «Eliminar». El nombre de la
  regla también la abre.
- **Se detiene aquí:** una regla encendida que no sigue con las demás lo dice en su fila, con el nombre de las reglas
  encendidas que quedan fuera. En las reglas por tiempo vale para esa revisión: en la siguiente, el ticket sí puede
  pasar por ellas.
- **Duplicar:** crea una copia **apagada** al final de su grupo, con el nombre «{nombre} (copia)», para ajustarla antes
  de encenderla.
- **Nueva regla:** se parte de una **plantilla** (subir la prioridad o asignar según el tema, avisar cuando se vence un
  SLA, recordar los que esperan al cliente, cerrar los resueltos, confirmar que recibimos el ticket) o **de cero**,
  eligiendo el disparador. La regla se crea **apagada**, salvo que se marque «Encender al crearla». Lo que la plantilla
  no puede saber, como el tema o la persona, queda por elegir y se pide al guardar.
- **Editor por pasos:** «Cuando», «Si», cada acción y «Después». Cada paso dice lo que tiene, y al elegirlo se abre su
  detalle al lado; en un teléfono, el detalle ocupa la pantalla y «Listo» vuelve a los pasos. Arriba, la regla completa
  se lee en una frase que cambia con cada ajuste.
  - **Si:** sin condiciones, la regla alcanza a todos los tickets que cumplen el disparador, y el paso lo dice.
  - **Acciones:** «Subir», «Bajar» y «Quitar» cambian el orden y la lista. «Agregar acción» las ofrece según a quién
    llegan: el ticket, el equipo o el cliente.
  - **Después:** sigue con las reglas que vienen, o se detiene aquí. Nombra las que vienen después.
  - Si falta un dato al guardar, se abre el paso que lo pide, con el error en su campo.
  - **Probar con un ticket:** dice si la regla se aplicaría a un ticket, sin tocarlo. Ver
    [Probar una regla antes de encenderla](#probar-una-regla-antes-de-encenderla).
- **Dirección propia:** cada regla abierta tiene su dirección (`/product/automations?rule=<id>`), que se puede compartir
  con otro administrador. El «Atrás» del navegador vuelve a la lista.
- **Cambios sin guardar:** al salir del editor con cambios sin guardar, el panel pregunta antes de descartarlos. La
  excepción es cambiar de producto en la barra lateral: descarta los cambios sin preguntar.
- **Historial:** cada ticket al que se aplicó la regla en los últimos 90 días, con su número y asunto, qué cambió
  («Prioridad: Normal → Alta») y el resultado de cada acción: «Hecho», «Sin cambios» si el ticket ya estaba así, o
  «Rechazado» con el motivo. Un ticket que no puedes leer, o que ya no existe, aparece como «Ticket no disponible». En un
  aviso al cliente, «Hecho» significa que la regla lo pidió, no que el correo se envió.

Dos reglas **precreadas** migran la configuración anterior del producto:

| Regla precreada | Disparador | Acción |
|-----------------|------------|--------|
| Acuse de recibo | Ticket creado (correo) | Aviso al cliente (plantilla del producto) |
| Aviso al derivar | Derivación creada | Aviso al cliente (plantilla del producto) |

En **Producto › Respuestas**, la tarjeta de avisos al cliente enlaza a esta pantalla en lugar de los paneles antiguos
de acuse y derivación.

Otras dos reglas **precreadas** avisan al cliente cuando la mesa de ayuda de otro producto le trae una consulta
([ADR-0095](../adr/0095-mover-un-ticket-a-otro-producto.md), a partir de **0.10.0**). Las evalúa el producto
**destino**, nacen **encendidas** con un texto sugerido en el idioma del cliente del producto, y el administrador las
edita, apaga o borra como cualquier regla:

| Regla precreada | Disparador | Acción |
|-----------------|------------|--------|
| Aviso al mover | Ticket creado por un movimiento desde otro producto | Aviso al cliente (plantilla del producto) |
| Aviso al dividir | Ticket creado por una división desde otro producto | Aviso al cliente (plantilla del producto) |

- **Aviso al mover:** un agente movió un ticket desde otro producto («Mover a otro producto»). El ticket de origen
  queda descartado y la conversación sigue en el ticket nuevo de este producto. Texto sugerido: «Hola
  {{contact.firstName}}: tu consulta {{ticket.previousNumber}} ahora la atiende el equipo de {{product.name}} con el
  número {{ticket.number}}. Si quieres agregar algo, responde a este correo.»
- **Aviso al dividir:** un agente dividió un mensaje del cliente hacia este producto («Dividir en un ticket nuevo» con otro producto). El
  ticket original sigue abierto en su producto. Texto sugerido: «Hola {{contact.firstName}}: lo que nos contaste en tu
  consulta {{ticket.previousNumber}} lo atiende ahora el equipo de {{product.name}} con el número {{ticket.number}}. Tu
  consulta {{ticket.previousNumber}} sigue abierta.»

En los dos, `{{ticket.number}}` es el número nuevo, `{{product.name}}` el producto destino y
`{{ticket.previousNumber}}` el número del ticket de origen, que el cliente ya conoce. El aviso nunca lleva el motivo, el
equipo ni las notas internas. Sale del buzón del producto destino y **solo a tickets de correo**: un ticket de widget o
de API no recibe aviso. Las reglas de «ticket creado» del destino (el acuse de recibo entre ellas) no corren para estos
tickets: el cliente no escribió nada nuevo. Los productos que ya existían reciben las dos reglas con la migración
`2026-11-14-001-automation-product-change-notice-rules`; los productos nuevos, al crearse.

## Disparadores

**Por evento:** ticket creado; cliente respondió; cambió el estado (incluye reapertura y el paso automático a
«Esperando al cliente»); cambió asignado, prioridad o tema; SLA vencido; derivación creada; se deriva a un equipo; se abre
una solicitud interna; termina el ticket de origen de una solicitud interna; ticket creado por un movimiento desde otro
producto; ticket creado por una división desde otro producto.

**Se crea una derivación o Se deriva a un equipo** ([ADR-0149](../adr/0149-disparador-derivacion-a-un-equipo.md)):

| Disparador | Cuándo corre | Para qué sirve |
|---|---|---|
| **Se crea una derivación** | Una vez, cuando el ticket pasa de no tener derivaciones abiertas a tener una | El aviso al cliente, que no debe repetirse |
| **Se deriva a un equipo** | Cada vez que el ticket llega a un equipo: una derivación nueva, un ticket vinculado a una derivación abierta o una redirección | Reglas según el equipo, con la condición **Equipo de la derivación** |

Ejemplo: para etiquetar con «Tecnología» todo ticket derivado a TI, usa el disparador **Se deriva a un equipo**, la
condición **Equipo de la derivación es TI** y la acción **Agregar etiqueta al ticket** con «Tecnología».

- **Equipo de la derivación** solo se puede usar con **Se deriva a un equipo**.
- **Se deriva a un equipo** no permite **Enviar aviso al cliente**: le diría al cliente a qué equipo interno fue su ticket. El
  aviso al derivar sigue en **Se crea una derivación**.
- Si el ticket llega dos veces al mismo equipo, la regla corre dos veces. Agregar una etiqueta que el ticket ya tiene no
  cambia nada, pero una nota interna o un aviso a agentes se repite.

**Se abre una solicitud interna** ([ADR-0151](../adr/0151-disparador-solicitud-interna-abierta.md)): corre en el producto
del ticket desde el que se abre una [solicitud interna](../adr/0110-solicitudes-internas-a-otro-producto.md) a otro
producto, y actúa sobre **ese ticket de origen**, no sobre el ticket nuevo del otro producto (para ese, usa **Se crea un
ticket** con la condición **Canal** es «Solicitud interna» en el producto de destino).

Ejemplo: para etiquetar con «Tecnología» todo ticket desde el que se le pide algo al producto TI, usa el disparador
**Se abre una solicitud interna**, la condición **Producto de la solicitud es TI** y la acción **Agregar etiqueta al
ticket** con «Tecnología».

- **Producto de la solicitud** compara el producto al que se abrió la solicitud (**es** o **no es**) y solo se puede usar con
  **Se abre una solicitud interna**. El producto debe existir en la organización y no puede ser el de la propia regla.
- **Se abre una solicitud interna** no permite **Enviar aviso al cliente**: que se pidió algo a otro producto es un dato
  interno. Las notas internas, los avisos a agentes, las etiquetas y el resto de las acciones sí se pueden usar.
- Corre una vez por solicitud: si desde el mismo ticket se abren dos, corre dos veces. Agregar una etiqueta que el ticket ya
  tiene no cambia nada, pero una nota interna o un aviso a agentes se repite.

**Termina el ticket de origen** ([ADR-0154](../adr/0154-aviso-y-disparador-cuando-termina-el-ticket-de-origen.md)): corre
en el producto que **recibió** una solicitud interna y actúa sobre **el ticket de la solicitud**, cuando el ticket desde el
que se abrió se resuelve, se cierra o se descarta. Solo corre si la solicitud sigue abierta en ese momento.

Ejemplo: para resolver las solicitudes cuyo ticket de origen se resolvió o se cerró, usa el disparador **Termina el ticket
de origen**, la condición **Estado del ticket de origen no es Descartado** y la acción **Cambiar el estado** a un estado
resuelto, con una nota interna. Conviene un estado resuelto y no uno cerrado: si quien abrió la solicitud vuelve a
escribir, un ticket resuelto se reabre, y uno cerrado ya no acepta mensajes.

- **Estado del ticket de origen** compara en qué estado quedó el ticket de origen (**es** o **no es** «Resuelto», «Cerrado»
  o «Descartado») y solo se puede usar con **Termina el ticket de origen**. Mira el ticket de origen, no el de la
  solicitud; las condiciones de estado siguen mirando el ticket de la solicitud. Sin esta condición, la regla corre en los
  tres casos.
- Si el ticket de origen se resuelve y después se cierra, la regla corre dos veces sobre una solicitud que siguió abierta.
- Corre aunque el ticket de origen lo haya terminado otra regla, como la de cerrar los resueltos tras N días.
- **Termina el ticket de origen** no permite **Enviar aviso al cliente**: quien pidió la solicitud es un agente. Para
  avisarle a alguien, usa **Avisar a agentes**.
- Sin una regla, la solicitud no cambia: su cabecera muestra «Ticket de origen resuelto el …» (o cerrado, o descartado),
  su historial lo registra y se avisa a su asignado o, si no tiene, a su equipo.

**Por tiempo:** cantidad de minutos, horas o días en el **estado actual**, con alcance por categoría de estado y,
opcionalmente, un estado concreto. No aplica a tickets cerrados, descartados ni en triage; los resueltos sí entran. El
motor revisa **una vez por hora** (con tope de tickets por pasada), así que una regla en minutos se aplica en la primera
revisión después de cumplido el plazo: «30 minutos» puede actuar hasta una hora más tarde.

El producto incluye una regla de ejemplo **apagada** para cerrar resueltos tras N días; el administrador la ajusta y la
enciende. No envía aviso previo al cliente (fuera de alcance; ver conflicto C13 en
[11](../11-oportunidades-y-paridad.md)).

## Acciones disponibles

- Cambiar asignado, prioridad, tema o **estado** (mismas reglas que un agente en el panel; ver
  [Cambiar el estado](#cambiar-el-estado)).
- **Nota interna** (texto en la regla o respuesta rápida del producto; nunca al cliente).
- **Avisar a agentes** (asignado, equipo dueño, equipo concreto o agentes nombrados).
- **Aviso al cliente** (solo plantilla permitida; puerto de avisos del sistema, no respuesta al cliente). Bajo el
  texto, «Insertar un dato del ticket» ofrece un botón por cada dato que admite el disparador elegido y lo pone donde
  está el cursor: `{{ticket.number}}`, `{{product.name}}`, `{{contact.firstName}}`, `{{ticket.missingFields}}` y
  `{{ticket.missingFieldsLink}}` siempre, `{{ticket.subject}}` solo cuando la regla corre al crearse el ticket, y `{{ticket.previousNumber}}` solo con los disparadores de ticket creado
  por un movimiento o por una división desde otro producto (que no admiten `{{ticket.subject}}`). También ofrece los
  campos del formulario que ve el cliente. «Así lo recibe el cliente» muestra el aviso con datos de ejemplo. La API
  rechaza una plantilla con cualquier otro campo.

## Cambiar el estado

Hay dos acciones, y una regla lleva **una sola** de las dos
([ADR-0144](../adr/0144-estado-especifico-en-las-automatizaciones.md)):

| Acción | A dónde lleva el ticket | Cuándo funciona |
|---|---|---|
| **Cambiar estado** | Al estado que eliges | El flujo tiene un paso hasta ese estado |
| **Cambiar categoría de estado** | Al único estado de esa categoría al que se puede pasar | El flujo tiene **un solo** paso a esa categoría |

En las dos, el paso no puede exigir un rol, un equipo ni tener el ticket asignado. Si la regla no puede cambiar el
estado de un ticket, el motivo queda en su **historial** y sus otras acciones se aplican igual.

**Ejemplo:** para que un ticket en pausa vuelva a trabajarse cuando el cliente escribe, usa el disparador «Cuando el
cliente responde», la condición de estado «En revisión interna» y la acción **Cambiar estado** a «En progreso». Por categoría
(«Abierto») la regla no funcionaría: desde «En revisión interna» hay dos pasos a esa categoría.

### Avisos del panel

| Momento | Aviso | Qué puedes hacer |
|---|---|---|
| Guardar o encender una regla | «La regla no cambiaría el estado», con el motivo | Corregir la regla o el flujo, o seguir de todos modos |
| Publicar una versión del flujo | «Hay automatizaciones que dejarían de funcionar», con cada regla y desde qué estados | Ajustar el flujo o las reglas, o publicar de todos modos |

Ninguno bloquea: puedes preparar la regla antes de publicar el flujo. Agregar un paso también puede romper una regla por
categoría, porque deja de haber un solo camino. Se corrige eligiendo el estado específico.

Si archivas el estado que nombra una regla, la regla sigue encendida, pero ese cambio se rechaza. Para volver a
guardarla, elige un estado activo.

## Pedir los campos que faltan

Un ticket que llega por correo se abre sin los campos obligatorios de su tema. Una sola regla los pide para todos los
temas ([ADR-0145](../adr/0145-pedir-por-correo-los-campos-que-faltan.md)).

La forma más corta de crearla es desde **Formulario**:

1. Elige un tema con campos obligatorios. Si ninguna automatización los pide, una línea arriba de la lista de campos lo
   dice ([ADR-0152](../adr/0152-pagina-formulario-mas-clara.md) §7). Si ya hay una, la línea la nombra, con **Ver regla**.
2. Pulsa **Crear automatización**, o **Editar** si ya hay una regla que se puede aprovechar.
3. Revisa la regla que abre el editor, en el paso que la sugerencia cambió, y guárdala. Nada se guarda ni se enciende antes.

La regla sugerida es esta, y también puedes armarla a mano:

| Parte | Valor |
|-------|-------|
| Disparador | Cuando cambia el tema |
| Condiciones | Canal es Correo, y Campos obligatorios del cliente: Faltan |
| Acción | Enviar aviso al cliente, con `{{ticket.missingFields}}` y `{{ticket.missingFieldsLink}}` en el texto |

`{{ticket.missingFields}}` se reemplaza, al enviar, por una línea por cada campo obligatorio sin valor, con su ayuda y,
si es de archivo, cuántos admite y de qué tipo.

- **Solo se piden los campos que el cliente puede contestar:** los de modo manual cuyas opciones no manda el producto. Un
  campo sugerido, de contexto o con opciones «Del sitio», como la obra, no se nombra: lo completa el agente.
- **El aviso no sale** si ya no falta ningún campo, ni si todos los que faltan ya se pidieron en ese ticket.
- **Para recordárselo al cliente**, crea una regla por tiempo con la misma variable: esa sí vuelve a pedirlos.
- El aviso no cambia el estado. Si quieres, suma la acción de pasar a una categoría de espera.
- **Si el tema lo pone otra regla**, «Cuando cambia el tema» no se dispara, porque una regla no dispara otras. Crea
  entonces la que pide los datos con el mismo disparador que la que pone el tema, y déjala después en la lista.
- **Formulario dice en cada campo si se pide por correo**, y el motivo cuando no. Estas marcas y la sugerencia aparecen solo
  si el producto tiene una casilla de correo conectada. Si los tickets entran por la casilla predeterminada, las ve
  solo quien administra la organización; la regla se puede crear igual desde **Automatizaciones**.

### El enlace para completarlos

`{{ticket.missingFieldsLink}}` lleva a una página donde el cliente completa esos campos, archivos incluidos. Puede ir solo o
junto a la lista: la regla sugerida escribe «Complétalos aquí:» y el enlace después de la lista. Deja el enlace al final de su
línea, sin un punto detrás: algunos programas de correo lo sumarían a la dirección.

Si una regla ya pide los campos sin el enlace, **Formulario** ofrece editarla para agregarlo.

- **La página pide los campos vacíos:** primero los obligatorios y al final los opcionales. No muestra la conversación ni los
  valores que el ticket ya tiene.
- **Se ve con la marca del producto:** su logotipo y sus colores se cambian en **Marca**, y su diseño y sus textos en
  **Páginas públicas**.
- **Guarda lo que llegó bien** y vuelve a mostrar lo que falta. El cliente puede completarla en varias veces.
- **El cliente puede corregir lo que envió** con «Reemplazar», y agregar archivos mientras el campo tenga lugar. La página
  nunca muestra lo enviado. Si un agente cambia el campo, ese campo ya no se puede reemplazar desde el enlace.
- **El enlace vence a los 14 días**, o antes si el ticket se resuelve, se cierra, se descarta, se mueve o cambia de contacto.
- **No es una respuesta del cliente:** no cambia el estado ni cuenta para el SLA. Para mover el ticket cuando termina, crea
  una regla con «Cuando se modifican los campos» y «Campos obligatorios del cliente: Completos».
- El historial del ticket dice qué se completó, qué se reemplazó y dónde se agregaron archivos desde el enlace, con el valor
  anterior y el nuevo. Un archivo reemplazado sigue en el ticket para el agente.
- El enlace existe solo en el correo. Si el cliente responde citándolo, se quita del mensaje y de la copia del original.
- **Requisitos de la instalación:** una clave de sellado (`SECRET_SEALING_KEYS`; sin ella el aviso no sale), la dirección
  pública de la API (`API_PUBLIC_URL`) y un proxy que acepte en ella los envíos con archivos: 25 MB, o el valor de
  `ATTACHMENT_MAX_CUSTOMER_BYTES` si la instalación lo usa.

### Pedirlos sin una regla

En un ticket de correo, el aviso «Faltan campos obligatorios» del detalle tiene el botón **Pedir al cliente**. Lo ve quien
puede responder al cliente, si falta algún campo que el cliente puede contestar y el ticket no está resuelto.

1. Pulsa **Pedir al cliente**. Se abre la respuesta con un texto que nombra los campos. Si ya tenías un borrador, se conserva.
2. Revisa el texto. La marca **Incluye el enlace para completar los campos** viene activada; quítala para enviar solo el texto.
3. Envía la respuesta. El correo lleva el enlace debajo del texto, y también lo reciben las personas en copia.

Es una respuesta normal: se puede deshacer, cambia el estado y cuenta para el SLA. Una regla por evento no vuelve a pedir
los campos que el agente ya pidió.

## Probar una regla antes de encenderla

1. Abre la regla, guardada o no, y elige **Probar con un ticket**.
2. Escribe el número de un ticket del producto y elige **Probar**.
3. Si la regla se aplicaría, verás qué haría cada acción. Si no, las condiciones marcadas son las que fallan, con el valor
   que tiene el ticket.
4. Ajusta la regla y prueba otra vez: el número se conserva.

La prueba no cambia el ticket, no avisa a nadie y no queda en el historial. Ten en cuenta:

- Mira el ticket **como está ahora**. Si la regla ya se aplicó, es normal que una acción diga «Sin cambios».
- En una regla por evento, supone que el evento acaba de ocurrir. Con **Se deriva a un equipo**, elige en **Derivado a**
  el equipo al que llegó el ticket; sin un equipo, la condición **Equipo de la derivación** no se cumple. Con **Se abre una
  solicitud interna**, elige en **Solicitud a** el producto al que se abrió la solicitud; sin un producto, la condición
  **Producto de la solicitud** no se cumple, ni con **es** ni con **no es**. Con **Termina el ticket de origen**, elige en
  **Estado del ticket de origen** cómo quedó; sin elegirlo, esa condición no se cumple, ni con **es** ni con **no es**. Si
  el ticket no nació de una solicitud interna, la prueba avisa que la regla nunca corre sobre él.
- Prueba **solo esa regla**, no las demás de la lista, ni revisa si está encendida.
- No cuenta el límite de avisos por dirección de correo.
- Si el aviso pide los campos que faltan, dice «No podría» cuando no falta ninguno, cuando ya se pidieron todos o cuando no
  se puede crear el enlace. No los pide ni crea ningún enlace.

## Límites y avisos en el ticket

- Tras **100 cambios automáticos** en un ticket (campos y notas; los avisos al cliente no cuentan), las reglas dejan de
  modificar ese ticket. El panel muestra un aviso con enlace a **Automatizaciones** para revisar las reglas.
- Los **avisos al cliente** de una regla solo salen en tickets que llegaron por **correo**; widget y API no los reciben.

## API

Los mismos datos están en `/v1/products/{productId}/automation-rules` (CRUD, orden, enable/disable, historial de
ejecuciones). El panel solo usa el SDK vía BFF. Las dos comprobaciones de los avisos también están en la API
(`POST …/automation-rules/status-check` y `POST …/workflow-versions/automation-check`): solo leen y no son obligatorias.
La prueba con un ticket es `POST …/automation-rules/trial`, que tampoco cambia nada
([ADR-0148](../adr/0148-prueba-e-historial-de-las-automatizaciones.md)).

## Qué sigue siendo fijo del sistema

No son reglas editables: el estado automático tras responder al cliente y al escribir el cliente
([05 Flujos](../05-flujos.md)); el aviso de ticket descartado (ADR-0035); avisos de derivación internos (ADR-0056) y de
SLA (ADR-0058).
