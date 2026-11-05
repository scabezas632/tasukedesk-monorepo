# ADR-0098: Derivaciones en el ticket como filas, y el selector sobre la actividad

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-11-05
- Aceptada: 2026-11-05 (dueño del producto, propuesta 9 de la revisión de diseño del panel)
- Modifica: [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) («Actualización (2026-10-18): lo
  construido», el lugar del selector)
- Relacionada con: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) (el panel de derivaciones del ticket y sus capacidades),
  [ADR-0056](0056-notas-y-avisos-de-la-derivacion.md) (§1: el compositor de notas sigue en la derivación del ticket; los
  enlaces a `#escalations`), [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (§6: la insignia de SLA de la
  derivación), [ADR-0068](0068-vista-ampliada-del-ticket.md) (§2: las columnas de la vista ampliada)

## Contexto
ADR-0067 dejó el selector «Conversación / Historial / Todo» al pie de la cabecera del ticket, para que el primer mensaje
quedara justo debajo de ella. Eso se cumple en un ticket sin derivaciones. Con derivaciones, la sección queda entre el
selector y los mensajes que controla, y cada derivación se muestra entera, con su línea de tiempo y su compositor.

A 1440×900, en un ticket con dos derivaciones, la sección medía 1923 px: 653 px la resuelta y 1199 px la abierta. El
primer mensaje empezaba en y=2585, y una derivación cerrada podía aparecer antes que una abierta. Además, quien veía
«Responder al cliente» en el pie y «Tomar» o «Resolver» en la derivación tenía dos botones principales a la vez.

## Decisión

### 1. El selector va directamente sobre la actividad
El selector de «Actividad» sale de la cabecera y queda justo encima del área que controla, tanto en el panel lateral y
el teléfono como en la vista ampliada, donde ya estaba así. Nada se interpone entre el selector y la actividad. Esta
decisión reemplaza lo que ADR-0067 dice sobre el lugar del selector.

### 2. La sección de derivaciones va antes del selector
El orden del ticket es: cabecera, avisos, «Derivaciones», tickets relacionados, selector y actividad. La sección lleva su
título y un recuento («1 abierta de 2»), y solo aparece si el ticket tiene derivaciones. En la vista ampliada sigue en la
columna de la cabecera y el selector en la de la actividad, como dice ADR-0068 §2.

### 3. Cada derivación es una fila que se abre
Las abiertas van primero y las cerradas al final. Cada fila es un botón con `aria-expanded`, de al menos 44 px, que muestra
el equipo, el estado, la insignia de SLA y quién la tomó.

Una fila empieza abierta solo cuando quien mira debe actuar: puede tomarla o resolverla, o la derivación espera a la mesa
de ayuda y esa persona es de ella. Se usan las capacidades que el panel ya calcula; esta decisión no cambia ninguna
capacidad, caso de uso ni API. Un clic manda sobre ese inicio y se mantiene al volver a leer el ticket y al recargar la
página, durante la sesión de esa pestaña. Una fila que se abrió sola sigue abierta después de que la persona actúe, para
que no se cierre mientras la usa. Un enlace a `#escalations` no nombra una derivación, así que abre y enfoca aquella en la
que hay que actuar, o si no la primera abierta.

### 4. Qué muestra la fila abierta y qué queda en la página de la derivación
Abierta, la fila dice quién la tomó, el nivel y cómo se abrió; las redirecciones, solo si hay; el motivo; la última
actividad; las acciones; el compositor; y el enlace «Abrir la derivación».

El **resumen**, la línea de tiempo completa y la política de SLA quedan en la página de la derivación, que conserva su
tarjeta entera. La propuesta dejó abierto dónde iba el resumen; esta decisión lo deja en la página completa.

### 5. La pregunta que espera a la mesa de ayuda
Para la mesa de ayuda, la pregunta y el compositor van primero. La pregunta usa el material de la nota interna y dice
«interna, no sale al cliente», no el fondo de advertencia (reglas de oro 1 y 2). Quién puede responder no cambia. En la
línea de tiempo de la página de la derivación, la pregunta que espera respuesta usa el mismo material y las mismas
palabras desde 0.7.0; las preguntas ya respondidas siguen como mensajes.

### 6. Un solo botón principal en el panel del ticket
Hay como máximo un botón `action`. Es el de responder al cliente mientras el pie o su redactor lo muestran. Si no, es el
de la primera fila abierta en la que hay que actuar («Tomar», «Resolver» o la respuesta). Los demás son `secondary`.

## Relación con otras decisiones
- **ADR-0067:** se modifica solo el lugar del selector. Sus vistas, su contrato y la vista guardada por agente no cambian.
  Sigue valiendo que nada de más separe el selector del primer mensaje, pero el primer mensaje ya no queda pegado a la
  cabecera: entre ambos está el selector, y antes de él la sección si hay derivaciones.
- **ADR-0056:** no se modifica. El compositor de notas sigue en la derivación del ticket, por eso continúa en la fila
  abierta aunque la maqueta de la propuesta no lo mostraba. Lo que cambia es que hace falta un clic para llegar a él si la
  fila empieza cerrada. Los enlaces a `#escalations` siguen abriendo el ticket en sus derivaciones.

## Consecuencias
- Con dos derivaciones y nada que hacer en ellas, a 1440×900 el primer mensaje vuelve a verse encima del pie, con su autor
  y la marca de público.
- Quien sigue una derivación en curso sin tener que actuar suma un clic para leer el motivo y el diálogo. Por eso la fila
  muestra estado, SLA y responsable.
- La mesa de ayuda ve solo la última actividad en el ticket, y el resumen y el historial piden abrir la página.
- La elección de abrir o cerrar una fila vive en la sesión de la pestaña; no se comparte entre navegadores ni pestañas.

## Alternativas descartadas
- **Mantener el selector en la cabecera y mover solo la sección:** los avisos y los tickets relacionados seguirían entre
  el selector y los mensajes.
- **Quitar el compositor de la fila, salvo para responder:** obligaría a salir del ticket para escribir una nota o una
  pregunta, y cambiaría esos flujos.
