# ADR-0139: Formato del tiempo del SLA como preferencia del agente

- Estado: Aceptada (2026-12-03)
- Implementación: Completa
- Decidida por: el dueño del producto, que el 2026-12-03 pidió elegir cómo se muestra el tiempo del SLA («DD-MM-YYYY
  HH:mm u otras que me recomiendas») y eligió los cuatro modos de §1. Lo aceptó ese mismo día.
- Fecha: 2026-12-03
- Modifica a: [ADR-0102](0102-perfil-del-agente.md) (§5.2: suma una preferencia a la tabla)
- Relacionada con: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§4 y §6: el badge del SLA de un ticket y
  de una derivación), [ADR-0074](0074-app-home-de-slack-como-bandeja-personal.md) (el App Home de Slack, que no cambia)

## Contexto

El badge del SLA (ADR-0058 §4 y §6) muestra el reloj más urgente con el tiempo que queda, o el que pasó, en a lo sumo
dos unidades: «Vence en 3 d 4 h», «En riesgo · vence en 40 min», «Vencido hace 1 h». El momento exacto solo aparece en
el título del badge (el texto que se ve al pasar el cursor), en la zona del agente: «Primera respuesta · vence el
15 oct 2026, 14:30».

Hay agentes que planifican por fecha y hora, no por tiempo restante, y para saber cuándo vence un ticket tienen que
pasar el cursor por cada badge. El dueño del producto pidió que cada agente pueda elegir el formato.

### Lo que hay hoy en el código

- `apps/admin/app/utils/sla-badge.ts`: `slaBadge` elige el reloj; `slaBadgeText` y `slaBadgeTitle` escriben el texto y
  el título. Todos los badges del panel pasan por ahí (`SlaBadge.vue`: filas y tarjetas de la bandeja y de las colas de
  derivaciones, cabecera del ticket, derivaciones del ticket).
- Las preferencias del agente viven en la API (`AgentPreferences`, ADR-0102 §5) y el panel las aplica en
  `followAgentPreferences`; la zona horaria ya se aplica así a todas las fechas (`setDisplayTimeZone`).
- El App Home de Slack ya muestra la fecha absoluta con el formato de fecha de Slack, en la zona de quien lo mira.

## Decisión

### 1. Una preferencia nueva: «Tiempo del SLA»

`AgentPreferences` suma `slaTimeFormat`, con cuatro valores. Por defecto `relative`, el formato de hoy: nadie ve un
cambio hasta que lo elige.

| Valor | Nombre | El badge muestra |
|---|---|---|
| `relative` | Tiempo restante | «Vence en 3 d 4 h», «En riesgo · vence en 40 min», «Vencido hace 1 h» |
| `dateTime` | Fecha y hora | «Vence el 15-10-2026 14:30», «En riesgo · vence el 15-10-2026 14:30», «Venció el 13-10-2026 09:00» |
| `auto` | Automático | el tiempo restante cuando faltan, o pasaron, menos de 24 h; la fecha y hora cuando no |
| `both` | Ambos | «Vence en 3 d 4 h · 15-10-2026 14:30», «Vencido hace 1 h · 13-10-2026 09:00» |

1. La fecha y hora se escribe siempre `DD-MM-YYYY HH:mm` (24 h), en los dos idiomas del panel, en la zona del agente
   (ADR-0102 §5.4). El vencimiento lo sigue calculando la API con el calendario del producto: el panel solo cambia cómo
   lo escribe.
2. En `auto` el corte es fijo: 24 h. Lo urgente se lee en horas, lo lejano en fecha.
3. «En pausa» y «Cumplido» no tienen momento que mostrar y no cambian.

### 2. El título del badge

Cuando el badge muestra la fecha y hora (`dateTime`, y `auto` con 24 h o más), el título muestra el tiempo restante:
«Primera respuesta · vence en 3 d 4 h», «Primera respuesta · venció hace 2 d». Así ningún dato se pierde. Con
`relative` y `both` el título es el de hoy.

### 3. Dónde se elige y dónde aplica

1. Se elige en el perfil, en la tarjeta de preferencias, con el resto de las preferencias (ADR-0102 §5). Se valida como
   las demás: un valor desconocido se rechaza con `INVALID_AGENT_PREFERENCES` y el campo `slaTimeFormat` (§5.5).
2. Aplica a todos los badges del SLA del panel (§1 de «Lo que hay hoy»).
3. **No aplica al App Home de Slack**, que ya muestra la fecha con el formato de Slack, ni al detalle del SLA de un
   ticket, que ya muestra la fecha y hora de cada reloj.

### 4. Persistencia y API

1. `slaTimeFormat` se guarda en `preferences` del agente. Un agente guardado antes de este ADR lee `relative`
   (`restorePreferences`): no hace falta migración.
2. `GET /v1/me` y `GET /v1/me/profile` la devuelven en `preferences`; `PATCH /v1/me/preferences` la acepta. El evento
   `identity.agent-preferences-updated` nombra la clave `slaTimeFormat` cuando cambia, nunca su valor. Es un cambio
   aditivo de la API `/v1`.

## Consecuencias

- Cada agente lee el SLA como planifica, sin pasar el cursor por cada badge.
- Con `dateTime`, `auto` y `both` el badge es más ancho. En la fila de la bandeja el badge no se corta (el asunto cede
  primero, ADR-0058 §4), así que con `both` queda menos espacio para el asunto.
- El formato `DD-MM-YYYY` no sigue el idioma: un agente en inglés también lo ve así. Es lo que se pidió.

## Fuera de alcance

- Otros formatos de fecha (`YYYY-MM-DD`, el mes en palabras) u otro corte para `auto`.
- Aplicar la preferencia al App Home de Slack o a los correos.

## Alternativas consideradas

- **Solo dos modos (tiempo restante y fecha y hora).** Descartada por el dueño del producto: quiso también `auto` y
  `both`.
- **Seguir el idioma del panel en la fecha (`15 oct 2026, 14:30`).** Descartada: se pidió `DD-MM-YYYY HH:mm`, más
  corto y fácil de comparar de un vistazo en una columna.
