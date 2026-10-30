# ADR-0019: Metas de SLA por nivel de derivación

- Estado: Aceptada
- Implementación: Parcial (existen las metas por nivel y sus relojes, pero faltan los reportes de cumplimiento por
  nivel, previstos para la Fase 4)
- Modificada por: [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (calendario y relojes en el piloto, no en la Fase 4; pausa en `ON_HOLD`
  desactivada por defecto)
- Fecha: 2026-10-03

## Contexto
ADR-0003 y ADR-0004 mencionan un "SLA interno del equipo" sin definir cómo se configura ni cuándo
corre su reloj. Modelarlo por equipo obliga a configurar cada equipo por separado y no distingue
la cadena de soporte (mesa de ayuda → especialistas → desarrollo). Este ADR lo refina sin
modificar ADR-0003 ni ADR-0004: el tiempo total y el historial de la derivación se conservan.

## Decisión

### Equipo y nivel
Un **equipo** es un grupo concreto de personas. Un **nivel** es el escalón de la cadena de soporte
al que pertenece el equipo; varios equipos pueden compartir nivel.
- `Team.level` es un entero que define `PRODUCT_ADMIN`.
- Nivel 1: mesa de ayuda, dueña del cliente (regla de oro 1). Cada producto tiene un solo equipo
  de nivel 1 (ADR-0025); el compartir nivel aplica a los niveles 2 o superior.
- Nivel 2, 3, ...: equipos especialistas (ej. Onboarding, Facturación y Soporte técnico en N2;
  Desarrollo en N3).
- Una derivación solo puede dirigirse a equipos de nivel 2 o superior.

### Metas
- **N1:** el SLA del cliente sobre el ticket (primera respuesta y resolución), contado desde la
  creación del ticket (ADR-0018) y pausado según la categoría de estado (`WAITING_CUSTOMER`;
  `ON_HOLD` configurable).
- **N2 o superior:** por producto × nivel × prioridad, dos metas internas sobre la derivación
  (`LevelTarget`): tiempo para tomarla (`PENDING → IN_PROGRESS`) y para resolverla (→ `RESOLVED`).
  Corren desde que la derivación llega a ese nivel y se pausan en `AWAITING_INFORMATION`.

### Redirección
- A otro equipo **del mismo nivel**: el reloj de ese nivel se reinicia; el tiempo total se conserva
  (ADR-0004).
- A un equipo **de otro nivel** (ej. N2 → N3): rigen las metas del nuevo nivel desde ese momento.
- El tiempo total de la derivación se conserva siempre para reportes.

### Calendario y reportes
Todos los relojes usan el horario laboral y los feriados del producto (Fase 4). Los reportes
muestran el cumplimiento por nivel además del SLA del cliente.
> Modificado por [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md): el calendario y los relojes entran en el piloto; los reportes de
> cumplimiento siguen en la Fase 4.

### Implementación
Se implementa en la Fase 4. Se documenta ahora para que `Team` nazca con `level` (Fase 1) y para que
cada derivación guarde una instantánea del nivel en que está (Fase 3).
> Modificado por [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md): las metas del cliente y las metas por nivel se implementan en el piloto.

## Consecuencias
- Un ajuste por producto, nivel y prioridad en lugar de uno por equipo; un equipo nuevo hereda las
  metas de su nivel.
- `Team.isHelpDesk` deja de ser un dato independiente: equivale a `level === 1`.
- Cambiar el nivel de un equipo no altera las derivaciones en curso, que conservan su instantánea;
  solo afecta a las futuras.
- Reportar por nivel exige guardar el nivel en cada tramo de la derivación (alta y redirecciones).
- Equipos con ritmos distintos dentro de un mismo nivel comparten meta.

## Alternativas consideradas
- **Meta por equipo:** máxima flexibilidad, pero configuración repetida y sin lectura por escalón de
  la cadena. Futuro: un ajuste opcional por equipo que sobrescriba la meta del nivel, solo cuando
  un equipo lo necesite de verdad (ej. Desarrollo atado a releases). No se modela ahora.
- **Un único SLA de punta a punta:** no permite ver en qué escalón se pierde el tiempo.
- **Reiniciar siempre el reloj al redirigir:** oculta las demoras acumuladas entre niveles; por eso
  se conserva el tiempo total.
