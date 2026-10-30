# ADR-0005: Slack como interfaz principal, con hilo interno por defecto

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-03
- Modificada por: [ADR-0037](0037-slack-opcional-y-panel-como-espacio-de-trabajo-completo.md) (Slack pasa a ser un adaptador opcional y el panel el espacio de trabajo completo; lo decidido aquí para Slack sigue vigente cuando está activo)

## Contexto
Se busca que la mesa de ayuda no tenga que salir de Slack.

## Decisión
Slack es un adaptador de entrada completo. Lo escrito en el hilo es interno por defecto;
responder al cliente requiere acción explícita (modal o shortcut) que invoca
`ReplyToCustomer`. Los mensajes de Slack no incluyen datos de contacto del cliente.

## Consecuencias
Menor riesgo de enviar contenido interno por error; misma autorización que el panel.
El panel queda para configuración, estadísticas y casos complejos.

## Alternativas consideradas
Prefijos o emojis para marcar mensajes públicos (propenso a errores); canales separados para público e interno.
