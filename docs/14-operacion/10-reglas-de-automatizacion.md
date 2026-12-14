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
motor con el actor «Automatización». Las reglas de un producto se evalúan **en el orden de la lista**; una regla puede
marcar **no seguir con las demás**. Lo que hace una regla **no dispara** otras reglas por evento.

En el ticket, el historial y la campana muestran **Automatización: «nombre de la regla»** cuando aplica. Las notas
internas de una regla no llevan nombre de persona en integraciones externas.

## Pantalla de automatizaciones

- **Lista ordenable:** botones para subir o bajar cada regla; interruptor para encender o apagar.
- **Editor:** nombre, disparador, condiciones (todas / alguna), acciones y la opción de parar el resto de la lista.
- **Historial:** por regla, ejecuciones recientes (éxito, omitido o error por acción).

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
«Esperando al cliente»); cambió asignado, prioridad o tema; SLA vencido; derivación creada; ticket creado por un movimiento desde otro producto;
ticket creado por una división desde otro producto.

**Por tiempo:** cantidad de minutos, horas o días en el **estado actual**, con alcance por categoría de estado y,
opcionalmente, un estado concreto. No aplica a tickets cerrados, descartados ni en triage; los resueltos sí entran. El
motor revisa **una vez por hora** (con tope de tickets por pasada), así que una regla en minutos se aplica en la primera
revisión después de cumplido el plazo: «30 minutos» puede actuar hasta una hora más tarde.

El producto incluye una regla de ejemplo **apagada** para cerrar resueltos tras N días; el administrador la ajusta y la
enciende. No envía aviso previo al cliente (fuera de alcance; ver conflicto C13 en
[11](../11-oportunidades-y-paridad.md)).

## Acciones disponibles

- Cambiar asignado, prioridad, tema o **estado por categoría** (mismas reglas que un agente en el panel).
- **Nota interna** (texto en la regla o respuesta rápida del producto; nunca al cliente).
- **Avisar a agentes** (asignado, equipo dueño, equipo concreto o agentes nombrados).
- **Aviso al cliente** (solo plantilla permitida; puerto de avisos del sistema, no respuesta al cliente). Bajo la
  plantilla, el editor lista los campos que admite el disparador elegido: `{{ticket.number}}`, `{{product.name}}`,
  `{{contact.firstName}}`, `{{ticket.missingFields}}` y `{{ticket.missingFieldsLink}}` siempre, `{{ticket.subject}}` solo cuando la regla corre al crearse el ticket, y
  `{{ticket.previousNumber}}` solo con los disparadores de ticket creado por un movimiento o por una división desde
  otro producto (que no admiten `{{ticket.subject}}`). La API rechaza una plantilla con cualquier otro campo.

## Pedir los campos que faltan

Un ticket que llega por correo se abre sin los campos obligatorios de su tema. Una sola regla los pide para todos los
temas ([ADR-0145](../adr/0145-pedir-por-correo-los-campos-que-faltan.md)).

La forma más corta de crearla es desde **Formulario**:

1. Elige un tema con la marca «Sin automatización que los pida por correo».
2. Pulsa **Crear automatización**, o **Editar** si ya hay una regla que se puede aprovechar.
3. Revisa la regla que abre el editor y guárdala. Nada se guarda ni se enciende antes.

La regla sugerida es esta, y también puedes armarla a mano:

| Parte | Valor |
|-------|-------|
| Disparador | Cuando cambia el tema |
| Condiciones | Canal es Correo, y Campos obligatorios del cliente: Faltan |
| Acción | Enviar aviso al cliente, con `{{ticket.missingFields}}` en la plantilla |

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
junto a la lista, por ejemplo: «Complétalos aquí: `{{ticket.missingFieldsLink}}`. También puedes responder a este correo.»

- **La página muestra solo los campos vacíos:** primero los obligatorios y al final los opcionales. No muestra la
  conversación ni los valores que el ticket ya tiene.
- **Guarda lo que llegó bien** y vuelve a mostrar lo que falta. El cliente puede completarla en varias veces.
- **El enlace vence a los 14 días**, o antes si el ticket se resuelve, se cierra, se descarta, se mueve o cambia de contacto.
- **No es una respuesta del cliente:** no cambia el estado ni cuenta para el SLA. Para mover el ticket cuando termina, crea
  una regla con «Cuando se modifican los campos» y «Campos obligatorios del cliente: Completos».
- El enlace existe solo en el correo. Si el cliente responde citándolo, se quita del mensaje y de la copia del original.
- **Requisitos de la instalación:** una clave de sellado (`SECRET_SEALING_KEYS`; sin ella el aviso no sale), la dirección
  pública de la API (`API_PUBLIC_URL`) y un proxy que acepte envíos de hasta 25 MB en ella, por los archivos.

## Límites y avisos en el ticket

- Tras **100 cambios automáticos** en un ticket (campos y notas; los avisos al cliente no cuentan), las reglas dejan de
  modificar ese ticket. El panel muestra un aviso con enlace a **Automatizaciones** para revisar las reglas.
- Los **avisos al cliente** de una regla solo salen en tickets que llegaron por **correo**; widget y API no los reciben.

## API

Los mismos datos están en `/v1/products/{productId}/automation-rules` (CRUD, orden, enable/disable, historial de
ejecuciones). El panel solo usa el SDK vía BFF.

## Qué sigue siendo fijo del sistema

No son reglas editables: el estado automático tras responder al cliente y al escribir el cliente
([05 Flujos](../05-flujos.md)); el aviso de ticket descartado (ADR-0035); avisos de derivación internos (ADR-0056) y de
SLA (ADR-0058).
