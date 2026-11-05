---
# Published on the documentation site by apps/site (Starlight).
title: "Importar desde Zendesk en el panel"
description: "Guía para administradores de la organización: conectar Zendesk, mapear marcas, grupos y estados, probar con una vista previa, importar, hacer el corte y terminar la migración desde el panel, sin línea de comandos."
slug: guias/operacion/importar-desde-zendesk-en-el-panel
sidebar:
  order: 2.09
---

# Importar desde Zendesk en el panel

Esta guía es para **quien administra la organización** (rol `TENANT_ADMIN`). Lleva los tickets de una cuenta de Zendesk a
los productos de la organización desde el panel, en «Importar desde Zendesk», sin acceso a la línea de comandos: sirve
también en el servicio gestionado. Las reglas detrás de cada paso están en
[ADR-0079](../adr/0079-importacion-desde-zendesk-en-el-panel.md) y [ADR-0078](../adr/0078-importador-de-tickets-desde-zendesk.md).

El panel usa el mismo motor que el comando `import zendesk` de quien opera la instalación
([Importar tickets desde Zendesk](08-importar-tickets-desde-zendesk.md)): lo que se importa de cada ticket, los motivos
del informe y el cambio de la casilla son los mismos. Requiere una versión **posterior a 0.4.0**
([Notas de versión](../17-notas-de-version.md)).

## Antes de empezar

- [ ] **Ser administrador de la organización** en Tasuke Desk. Los demás roles no ven «Importar desde Zendesk» y la API
  les responde 403.
- [ ] **Un administrador de Zendesk** que cree un token de API. En el Admin Center de Zendesk:
  1. «Apps and integrations» › «APIs» › «API configuration»: habilitar el acceso por token («Allow API token access»).
  2. «Apps and integrations» › «APIs» › «API tokens» › «Add API token»: crear el token y copiarlo. Zendesk lo muestra
     una sola vez.

  Hacen falta también el correo de ese administrador y el subdominio de la cuenta (`acme` en `acme.zendesk.com`). El
  token da acceso de lectura a toda la cuenta: tratarlo como una contraseña.
- [ ] **Un producto de Tasuke Desk por cada marca de Zendesk** que se vaya a importar, activo y con su mesa de ayuda, y
  los equipos de cada producto si se van a mapear grupos.
- [ ] **La casilla de soporte de cada uno de esos productos, conectada** (Gmail, modo **Activa** o **Solo lectura**). Es
  la casilla desde la que saldrán las respuestas a los tickets importados; tiene que seguir conectada durante todo el
  cambio.
- [ ] **Los agentes, con el mismo correo que tienen en Zendesk**, para que sus comentarios queden a su nombre y se
  conserve el asignado. Un agente que no existe en Tasuke Desk no se crea: sus comentarios quedan con el nombre que
  tenían en Zendesk.
- [ ] **Una clave maestra de secretos en la instalación.** El token se guarda cifrado con ella. Si falta, el panel
  responde que la instalación no puede guardar el token: pedirla a quien opera Tasuke Desk (ver
  [Lo que necesita la instalación](08-importar-tickets-desde-zendesk.md#lo-que-necesita-la-instalación-para-el-panel)).

## El recorrido

El asistente tiene seis pasos. Se puede salir y volver en cualquier momento: el panel muestra el paso y la corrida en
curso donde van.

| Paso | Qué se hace | Cómo se sabe que salió bien |
|---|---|---|
| [1. Conectar](#1-conectar) | Subdominio, correo y token de Zendesk | «Última prueba: Funcionó» |
| [2. Mapear](#2-mapear) | Cada marca a un producto y su casilla; grupos, estados y prioridades | «Guardado el …» |
| [3. Vista previa](#3-vista-previa) | Recorrer la cuenta sin crear nada | El informe no tiene rechazos inesperados |
| [4. Importar](#4-importar-la-primera-pasada) | La primera pasada, días antes del corte | Corrida «Completada»; los tickets aparecen en el panel |
| [5. Corte](#5-el-corte) | Mover el correo a Tasuke Desk y lanzar la pasada de corte | Corrida «Completada»; un correo de prueba se hila en el ticket |
| [6. Terminar](#6-terminar-la-migración) | Borrar el token y cerrar el asistente | «Migración terminada» |

### 1. Conectar

Escribir el subdominio, el correo del administrador de Zendesk y el token, y pulsar **Conectar**. Tasuke Desk prueba las
credenciales con una consulta de solo lectura y, si funcionan, guarda el token cifrado. El token **nunca vuelve a
mostrarse**: la pantalla muestra solo el subdominio, el correo, cuándo se conectó y el resultado de la última prueba.

- **Probar de nuevo** repite la prueba; **Cambiar credenciales** reemplaza el token; **Desconectar** lo borra (el mapeo y
  las corridas se conservan).
- En «Opciones avanzadas», **Pedidos por minuto a Zendesk** (por defecto 200, de 1 a 2500). Bajarlo si otras
  integraciones comparten el límite de la cuenta; subirlo hasta el límite del plan (400 Professional, 700 Enterprise)
  acorta la importación.

### 2. Mapear

El panel lee de Zendesk las marcas, los grupos y los estados personalizados, y ofrece selectores con los productos,
equipos, casillas y estados de la organización.

| Sección | Qué se elige | Si no se mapea |
|---|---|---|
| Marcas | Un producto y una casilla conectada de ese producto | Sus tickets **quedan fuera** de la importación (`unmapped_brand`). Solo se importan las marcas mapeadas |
| Grupos (opcional) | Un equipo de uno de los productos mapeados | El ticket va a la mesa de ayuda de su producto |
| Estados personalizados (opcional) | Un estado de uno de los productos mapeados | El ticket toma el estado por defecto de su categoría |
| Prioridades | La prioridad de Tasuke Desk de cada prioridad de Zendesk | Baja, normal, alta y urgente van a la misma; un ticket sin prioridad queda en Normal |

Grupos, estados y prioridades van plegados bajo la tabla de marcas, en **Grupos, estados y prioridades (opcional)**, justo
antes de **Guardar mapeo**, que guarda también lo que hay allí. La sección se abre sola cuando el mapeo guardado tiene una
elección en ella.

Pulsar **Guardar mapeo**. Tasuke Desk rechaza un producto que no recibe tickets, una casilla que no está conectada o no
es de su producto, y un equipo o un estado que no es de ninguno de los productos mapeados, nombrando la sección.

**Exportar JSON** descarga el mapeo con el formato del archivo del comando `import zendesk`, e **Importar JSON** carga
uno: así una prueba con el comando y una corrida desde el panel usan exactamente lo mismo.

### 3. Vista previa

**Iniciar vista previa** recorre la exportación de Zendesk desde el primer ticket de la cuenta con las mismas
comprobaciones que la importación (producto, equipo, casilla, estado, comentarios), sin crear tickets, contactos ni
adjuntos. Al terminar, el informe dice qué se importaría, qué se actualizaría, qué se rechazaría y qué quedaría fuera, con
el motivo de cada ticket. Los motivos y qué hacer con cada uno están en
[la guía del comando](08-importar-tickets-desde-zendesk.md#paso-3-prueba-sin-escribir-nada).

Con **Importar tickets creados desde** (opcional) la vista previa recorre solo desde esa fecha, igual que la importación
que la use (ver el paso 4).

Corregir el mapeo o los productos y repetir la vista previa hasta que los rechazos sean los esperados. La vista previa
no ve una cosa: no resuelve los contactos, así que un correo de usuario final que Tasuke Desk no acepta aparece como
«Se importaría» y la importación lo rechaza con `invalid_data`.

### 4. Importar: la primera pasada

**Iniciar importación** trae los tickets en el orden en que se crearon en Zendesk, días antes del corte, mientras se
sigue atendiendo en Zendesk. Cada ticket recibe un número nuevo de Tasuke Desk; el número de Zendesk queda visible
(«Zendesk #12345») y se busca con `zendesk 12345`. La importación no envía nada a los clientes ni a los agentes, y no
arranca relojes de SLA.

- **Importar tickets creados desde** (opcional): solo se importan los tickets creados desde ese día, a las 0:00 de la
  zona horaria del navegador. La corrida lee la exportación desde esa fecha en vez de desde el primer ticket, así en una
  cuenta con años de historial termina mucho antes. **Los tickets creados antes quedan en Zendesk**, también los que
  siguen abiertos: quedan fuera con el motivo `created_before_start` y no se importan ni se actualizan. La fecha no
  puede ser futura. El corte (paso 5) usa la misma fecha sin pedirla: no se ofrece allí.
- **Solo los tickets que no están cerrados**, por defecto. En «Opciones avanzadas», **Incluir tickets cerrados** suma los
  resueltos y cerrados; en una cuenta grande tarda bastante más.
- **La corrida sigue en el servidor.** Recargar, cerrar la pestaña o entrar desde otro equipo no la afecta, y un reinicio
  de la API tampoco: el panel la encuentra al volver. Otro administrador de la organización ve la misma corrida y puede
  cancelarla.
- **El progreso** se actualiza cada pocos segundos: fase (recolectando o importando tickets), contadores (recolectados,
  importados, actualizados, salteados, rechazados, fuera de la importación, con error, adjuntos sin importar,
  conversaciones laterales) y último avance.
- **Cancelar corrida** la detiene al terminar el lote en curso. Lo ya importado se conserva.
- **Una sola corrida a la vez** por organización, la lance el panel o el comando `import zendesk`. Mientras haya una en
  curso, el panel no deja iniciar otra.
- **Pausas de Zendesk.** Cuando Zendesk pide esperar por su límite de pedidos, la corrida espera lo indicado y sigue
  sola. Si sigue sin poder avanzar después de dos horas seguidas de pausas, falla.

Volver a importar es seguro: un ticket ya importado nunca se duplica. Una importación después de una completa sigue desde
el cursor de esa (es la pasada de corte del paso 5), siempre que use la misma opción de **Incluir tickets cerrados**; la
vista previa y la primera importación leen siempre desde el primer ticket.

### El informe y las corridas

Cada corrida tiene su **informe**: una fila por ticket de Zendesk con el número de Zendesk, el número de Tasuke Desk, el
resultado y el motivo (un código como `unmapped_brand`), y los adjuntos que no se importaron, con su nombre de archivo.
Se filtra por resultado y por motivo.

- **Los tickets de una marca sin mapear (`unmapped_brand`) y los creados antes de la fecha elegida
  (`created_before_start`) no tienen fila**: en una cuenta con muchas marcas o años de historial son la mayoría, y solo se
  cuentan. Aparecen en el contador «Fuera de la importación» de la corrida y en los totales del informe (`counts`), no en
  la tabla ni en la descarga por ticket. Los contadores pueden contar más de una vez un ticket que se modificó durante la
  recolección.
- El progreso muestra cada motivo con su nombre y su código, por ejemplo «Marca sin mapear (unmapped_brand): 120».

- **Descargar JSON** entrega el mismo contenido que el informe del comando (`--report`); **Descargar CSV**, una fila por
  ticket y una más por cada archivo que no se importó. La descarga empieza enseguida aunque la corrida sea grande.
- **Corridas** lista las de la organización, la más reciente primero, también las lanzadas con el comando. **Ver informe**
  abre el de cualquiera.
- Ni el informe ni la descarga muestran correos, teléfonos, asuntos ni textos: solo identificadores, números, códigos y
  nombres de archivo. Los nombres de archivo son datos de los clientes: guardar la descarga como un dato personal y
  borrarla cuando ya no haga falta.

### 5. El corte

El corte pasa la atención de Zendesk a Tasuke Desk. Primero se mueve el correo y después se lanza la pasada de corte.

**El correo.** Las respuestas de los clientes tienen que llegar a la casilla conectada en Tasuke Desk. Tasuke Desk
guardó los `Message-ID` de los correos que Zendesk envió, así que una respuesta a un correo viejo de Zendesk se hila en
el ticket importado.

| La dirección de soporte | Qué hacer |
|---|---|
| **De dominio propio** (`soporte@acme.example.com`) | Quitar el reenvío hacia Zendesk (o cambiar los registros MX) para que el correo llegue a la casilla conectada en Tasuke Desk. Si la casilla estaba en **Solo lectura**, pasarla a **Activa** |
| **Alojada en Zendesk** (`soporte@acme.zendesk.com`) | Configurar en Zendesk el reenvío de esa dirección a la casilla conectada en Tasuke Desk y **mantener la cuenta de Zendesk activa** mientras queden clientes respondiendo a esos correos. El reenvío tiene que conservar las cabeceras `In-Reply-To` y `References`; si no, la respuesta abre un ticket nuevo |

**La pasada de corte.** Con el correo nuevo entrando por Tasuke Desk, **Iniciar pasada de corte** trae lo que cambió en
Zendesk desde la última importación completa: tickets nuevos y, en los ya importados, los comentarios nuevos y el
estado, la prioridad y el asunto. El paso pide antes una importación completa, porque sigue desde su cursor.

- **Un ticket que alguien ya respondió desde Tasuke Desk no se actualiza** (`answered_in_tasuke`): desde ahí Tasuke Desk
  es la fuente de verdad. Tampoco uno cerrado o descartado en Tasuke Desk, ni uno con derivaciones abiertas que se
  resolvió en Zendesk (regla de oro 6).
- Un ticket resuelto o cerrado en Zendesk después de la primera pasada se actualiza; uno resuelto o cerrado que nunca se
  importó sigue fuera, salvo que la corrida incluya los cerrados.

Comprobar con un correo de prueba: responder desde una cuenta propia a un correo viejo de Zendesk de un ticket importado
abierto; en menos de un minuto aparece en ese ticket, no como uno nuevo. Desde que termina la pasada de corte, se deja de
responder en Zendesk.

### 6. Terminar la migración

Cuando ya no haga falta importar más, **Terminar migración** borra el token de Zendesk guardado y deja el asistente de
**solo lectura**: el mapeo y las corridas quedan como historia. Para volver a importar hay que conectar la cuenta de
nuevo; recién entonces se puede cambiar el mapeo e iniciar corridas. Con una corrida en curso, primero hay que esperar a
que termine o cancelarla.

Después de terminar, revocar también el token en Zendesk (Admin Center › «Apps and integrations» › «APIs» › «API
tokens»).

## Qué se importa y qué no

| | |
|---|---|
| Se importa | Los tickets de las **marcas mapeadas** (por defecto los que no están cerrados), con sus fechas originales, sus comentarios públicos (mensajes públicos) e internos (notas internas), el estado por categoría, la prioridad, el asunto, el asignado si es un agente activo del equipo dueño, y los adjuntos dentro de los límites de cualquier correo. El detalle, en [Qué se importa de cada ticket](08-importar-tickets-desde-zendesk.md#qué-se-importa-de-cada-ticket) |
| No se importa | Macros, disparadores, automatizaciones, vistas, políticas de SLA, encuestas, centro de ayuda, etiquetas, campos personalizados ni conversaciones laterales (el informe cuenta cuántos tickets las tenían); tampoco un ticket cuyo solicitante no tiene correo |
| No se refresca | Un ticket importado que alguien ya respondió desde Tasuke Desk: las pasadas siguientes lo dejan como está |
| Efectos | Ninguno: no sale ningún correo al cliente, acuse, aviso a agentes ni mensaje de Slack, y no arranca ningún reloj de SLA |

## El token de Zendesk vence

Zendesk está retirando los tokens de API
([Managing API token access](https://support.zendesk.com/hc/en-us/articles/4408889192858-Managing-API-token-access-to-the-Zendesk-API),
[aviso de Zendesk](https://support.zendesk.com/hc/en-us/articles/8843683464346-Important-update-Password-access-for-APIs-will-soon-be-removed)):

- **Desde el 2026-07-28, Zendesk borra solo un token que no se usó en 30 días.** Entre la primera pasada y la pasada de
  corte no deben pasar 30 días sin ninguna corrida; si pasan, el token deja de existir y hay que crear otro y
  **Cambiar credenciales**. Una vista previa también usa el token.
- **El 2027-04-30 todos los tokens de API dejan de funcionar** y Zendesk exige tokens de acceso OAuth. Esta versión de
  Tasuke Desk solo se conecta con token de API, así que la migración tiene que terminar antes de esa fecha. La conexión
  por OAuth está pendiente ([ADR-0079](../adr/0079-importacion-desde-zendesk-en-el-panel.md)).

## Límites

- **Una corrida que deja de avanzar se abandona.** Si una corrida pasa **3 horas sin avanzar** y ningún proceso la tiene
  tomada, falla con «La corrida dejó de avanzar y se dio por abandonada» y la organización puede iniciar otra. Una corrida
  que espera su turno o que un proceso está corriendo no se abandona, aunque tarde.
- **El detalle por ticket se borra a los 90 días** de que termina la corrida. Los contadores de la corrida quedan. Descargar
  el informe antes si se quiere conservar.
- **Duración:** cada ticket se pide a Zendesk con sus comentarios, así que manda el límite de pedidos por minuto. Con 400
  por minuto, unos 100 000 tickets llevan del orden de 8 a 10 horas; con solo los abiertos, una fracción de eso.
- **Las importaciones de varias organizaciones** de la misma instalación se turnan: cada proceso de la API corre una
  corrida a la vez, así que una corrida puede quedar «En cola» un rato.
- **El aviso al derivar** ([ADR-0053](../adr/0053-aviso-al-cliente-al-derivar.md)) no sale en un ticket importado hasta
  que el cliente escriba por correo a Tasuke Desk, y los relojes de SLA no son retroactivos.

## Errores que muestra el panel

| Mensaje | Qué hacer |
|---|---|
| «Zendesk no aceptó el correo o el token de API» | Revisar que el token esté activo y sea de ese correo. Si no se usó en 30 días, Zendesk pudo haberlo borrado: crear otro |
| «No existe una cuenta de Zendesk con ese subdominio» | Revisar el subdominio (lo que va antes de `.zendesk.com`) |
| «El token es de un usuario que no administra Zendesk» | Crear el token con un administrador de Zendesk |
| «No se pudo contactar con Zendesk» o «Zendesk respondió algo que la importación no esperaba» | Reintentar en unos minutos. Si sigue, pedir a quien opera Tasuke Desk que revise la salida a `*.zendesk.com` |
| «La instalación no tiene una clave maestra para guardar secretos cifrados» | Pedir a quien opera Tasuke Desk que la configure |
| «En «Marcas» hay una casilla que no está conectada o no es de su producto» (y los demás rechazos del mapeo) | Conectar la casilla o corregir la sección que nombra |
| «Falta guardar un mapeo con al menos una marca» | Mapear al menos una marca y guardar |
| «Ya hay una corrida en curso» | Esperar a que termine o cancelarla. Puede ser una del comando `import zendesk` |
| «La migración ya terminó» | El asistente es de solo lectura: conectar la cuenta otra vez para volver a importar |
| «La fecha de creación no es válida…» | La fecha es futura, o se pidió otra fecha para una pasada que sigue desde una importación completa (que usa la suya). Elegir otra fecha, o ninguna |

Si una corrida falla, su pantalla dice por qué:

| Motivo | Qué hacer |
|---|---|
| «Zendesk dejó de aceptar el token» o «Zendesk negó el acceso» | El token se revocó, venció o perdió permisos: crear otro, **Cambiar credenciales** e iniciar la corrida de nuevo |
| «La conexión con Zendesk ya no estaba disponible» | La cuenta se desconectó (o la migración terminó) durante la corrida: conectar de nuevo |
| «El mapeo guardado no sirve para importar: guárdalo de nuevo» | Abrir el mapeo, revisarlo y guardarlo |
| «Se agotaron los reintentos» o «Zendesk no estuvo disponible» | Zendesk siguió sin responder (o hubo un error del lado de Tasuke Desk): iniciar la corrida de nuevo más tarde |
| «La corrida dejó de avanzar y se dio por abandonada» | Iniciarla de nuevo. Si se repite, avisar a quien opera Tasuke Desk |
| «Tasuke Desk no pudo guardar el avance» | Avisar a quien opera Tasuke Desk: la base de datos rechazó guardar la corrida |

Reiniciar una corrida que falló no duplica nada: lo ya importado se reconoce y se actualiza o se saltea.

## Datos personales

- El token se guarda cifrado, nunca vuelve al panel y se borra al terminar la migración.
- El informe, la descarga y la auditoría no llevan correos, teléfonos, asuntos ni textos.
- La importación no publica nada en Slack, Linear ni avisos internos.
