# ADR-0037: Slack es opcional; el panel es el espacio de trabajo completo

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-07
- Modifica a: [ADR-0005](0005-slack-interfaz-principal.md) (Slack deja de ser la interfaz principal y pasa a ser un adaptador de entrada opcional)
- Relacionada con: [ADR-0015](0015-panel-exclusivo-de-tasuke.md) (el panel solo contiene funciones de Tasuke Desk), [ADR-0016](0016-api-first-y-consumidores.md) (el panel es un cliente más de la API), [12 Modelo de producto](../12-modelo-de-producto.md) (instalaciones autohospedadas)

## Contexto
[ADR-0005](0005-slack-interfaz-principal.md) hizo de Slack la interfaz principal de la mesa de ayuda y dejó el panel para
configuración, estadísticas y casos complejos. Eso presupone que toda instalación tiene Slack y que los agentes viven en él.
Tasuke Desk también se piensa como producto autohospedable ([12](../12-modelo-de-producto.md), ADR-0028): una instalación puede
no tener Slack, o un agente puede no usarlo. Además, la bandeja es lo que más usa un agente: si solo existiera en Slack, el
panel no podría ser una alternativa real, y un caso de uso que exija Slack deja sin servicio a quien no lo tiene.

## Decisión

### 1. Slack es un adaptador de entrada opcional
- Slack es una integración que cada instalación activa o no; sin Slack, Tasuke Desk funciona completa.
- Cuando está activo, **todo lo decidido en [ADR-0005](0005-slack-interfaz-principal.md) para Slack sigue vigente**: lo escrito en
  el hilo es interno por defecto; responder al cliente requiere una acción explícita (modal o shortcut) que invoca
  `ReplyToCustomer`; los mensajes de Slack no incluyen datos de contacto del cliente; y se aplica la misma autorización que en el
  panel, porque ambos son adaptadores que traducen a los mismos casos de uso con un actor identificado (regla de oro 3).

### 2. El panel es el espacio de trabajo completo
- Todo caso de uso de un agente o de un administrador está disponible en el panel.
- **Ningún caso de uso puede exigir Slack**, tampoco enterarse de que hay tickets nuevos o asignados: esa información tiene que
  llegar también dentro del panel o por correo.
- El panel sigue siendo un cliente más de la API y usa `@tasuke/sdk` (ADR-0016). Las reglas de oro no cambian: la respuesta al
  cliente solo sale por `ReplyToCustomer`, con la autorización en el caso de uso y no en la interfaz.

### 3. [ADR-0015](0015-panel-exclusivo-de-tasuke.md) sigue vigente
Que el panel sea el espacio de trabajo completo de la ticketera no lo convierte en backoffice de la empresa: contiene solo
funciones de Tasuke Desk.

## Consecuencias
- Cuando lleguen `ReplyToCustomer` y las derivaciones (Fase 2 y siguientes), se podrán hacer **tanto en el panel como en
  Slack**, con los mismos casos de uso, las mismas reglas de visibilidad (un mensaje interno nunca sale por un canal del cliente ni
  por un canal Slack `external`) y la misma ventana para deshacer.
- Una instalación sin Slack necesita enterarse de los tickets nuevos o asignados dentro del panel o por correo. En la Fase 1 la
  bandeja se refresca sola; después llegan las notificaciones dentro del panel y las notificaciones push de una PWA (ver
  [08](../08-roadmap.md)).
- Sustituye la consecuencia de [ADR-0005](0005-slack-interfaz-principal.md) «El panel queda para configuración, estadísticas y
  casos complejos»: el panel cubre además la bandeja y el trabajo diario sobre los tickets, y Slack es una puerta más hacia los
  mismos casos de uso.
- Las funciones de Slack (hilos, App Home, notificaciones, modales) se diseñan como adaptadores intercambiables: nada del dominio ni
  de los casos de uso depende de que Slack exista.
- El diseño del panel y de su bandeja pasa a ser un trabajo de primera clase, no un complemento de Slack.

## Alternativas consideradas
- **Mantener Slack como interfaz principal (ADR-0005 tal cual):** descartada. Las instalaciones autohospedadas sin Slack
  ([12](../12-modelo-de-producto.md)) quedarían con un producto incompleto, y la bandeja es el uso principal del panel.
- **Dejar el panel solo de lectura para el trabajo diario:** descartada por la misma razón, y porque obligaría a que toda
  acción sobre un ticket exista en Slack antes que en el panel.
