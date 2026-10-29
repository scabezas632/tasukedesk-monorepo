---
# Published on the documentation site by apps/site (Starlight).
title: "Reglas de automatización de tickets"
description: "Guía para administradores de producto: pantalla de automatizaciones, disparadores, condiciones, acciones, historial y reglas precreadas de acuse y aviso al derivar."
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

## Disparadores

**Por evento:** ticket creado; cliente respondió; cambió el estado (incluye reapertura y el paso automático a
«Esperando al cliente»); cambió asignado, prioridad o tema; SLA vencido; derivación creada.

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
  plantilla, el editor lista los campos que admite el disparador elegido: `{{ticket.number}}`, `{{product.name}}` y
  `{{contact.firstName}}` siempre, y `{{ticket.subject}}` solo cuando la regla corre al crearse el ticket. La API
  rechaza una plantilla con cualquier otro campo.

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
