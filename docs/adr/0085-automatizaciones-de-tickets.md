# ADR-0085: Automatizaciones de tickets por evento y por tiempo

- Estado: Aceptada (2026-10-24)
- Implementación: Completa
- Decidida por: el dueño del producto (aceptada el 2026-10-24)
- Modificada por: [ADR-0091](0091-etiquetas-de-tickets-y-empresas.md) (condiciones por etiqueta del ticket y de la
  empresa; agregar y quitar una etiqueta del ticket como acción),
  [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (§2: el alias como condición de las reglas),
  [ADR-0144](0144-estado-especifico-en-las-automatizaciones.md) (§3: cambiar a un estado específico como acción; avisos
  cuando una acción de estado no funciona),
  [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) (§2: los campos obligatorios del cliente como condición; §3:
  la lista de los que faltan y el enlace para completarlos en un aviso al cliente),
  [ADR-0154](0154-aviso-y-disparador-cuando-termina-el-ticket-de-origen.md) (§1: el disparador «Termina el ticket de
  origen»; §2: la condición «Estado del ticket de origen»; §4: una excepción a «sin encadenar»; §10: el estado del ticket
  de origen en «Probar con un ticket»)
- Fecha: 2026-10-24
- Decisiones de producto (2026-10-24): reglas por evento y por tiempo; eventos: ticket creado, el cliente respondió,
  cambió el estado, cambió el asignado, la prioridad o el tema, se venció el SLA y una derivación se creó; condiciones por
  categoría de estado y, opcionalmente, por el id de un estado; acciones sobre campos, nota interna, aviso a agentes y
  avisos del sistema al cliente con plantilla; las respuestas rápidas solo como nota interna; se aplican todas las
  reglas que coinciden, en orden, con «no seguir»; lo que hace una regla no dispara otras; las reglas por tiempo se
  revisan cada hora; el sistema recuerda a qué tickets ya se aplicó una regla por tiempo; las reglas son de cada
  producto y las administran sus administradores; un actor propio de automatización; sin tope de reglas y con tope de
  cambios automáticos por ticket; el cierre automático como regla de ejemplo apagada; el acuse de recibo y el aviso al
  derivar pasan a ser reglas precreadas.
- Modifica: la regla de oro 1 de `CLAUDE.md` (§6), [ADR-0050](0050-acuse-de-recibo-configurable.md) y
  [ADR-0053](0053-aviso-al-cliente-al-derivar.md) (§9)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0027](0027-estados-flujo-y-temas-del-producto.md)
  (estados y flujo), [ADR-0035](0035-mensajes-en-tickets-resueltos-cerrados-y-descartados.md) (avisos del sistema),
  [ADR-0058](0058-relojes-de-sla-y-calendario-laboral.md) (SLA), [ADR-0080](0080-respuestas-rapidas-por-producto.md)
  (respuestas rápidas), [ADR-0084](0084-edicion-masiva-de-tickets.md) (acciones sobre tickets),
  [05](../05-flujos.md) (estado automático de la conversación), [08](../08-roadmap.md) (Fase 4),
  [11](../11-oportunidades-y-paridad.md) (triggers y automatizaciones)

## Contexto
El roadmap pone las automatizaciones por evento y por tiempo, y el cierre automático, en la Fase 4
([08](../08-roadmap.md)). Hoy el producto tiene comportamientos automáticos fijos, cada uno con su ADR: el acuse de
recibo (ADR-0050), el aviso al derivar (ADR-0053), el aviso de un ticket descartado (ADR-0035), los avisos de la
derivación (ADR-0056), los avisos de SLA (ADR-0058) y el estado automático de la conversación ([05](../05-flujos.md)).
Ninguno se puede ajustar más allá de encenderlo o cambiar su texto, y no hay forma de que un administrador agregue los
suyos (asignar por tema, subir la prioridad de una empresa, cerrar los resueltos).

Antes de decidir se verificó en la documentación de cada producto cómo funcionan las automatizaciones de Jira
(Automation y las post functions del flujo), Zendesk (triggers y automations), Freshdesk, Front y Help Scout
(investigación del 2026-10-24). Tres cosas se repiten en todos: los cambios automáticos quedan a nombre de un actor
sintético con nombre; todos acotan las reglas que disparan otras reglas; y las reglas por tiempo son revisiones por
lotes, en general cada hora, con topes.

## Decisión

### 1. Reglas por evento y por tiempo
Una regla tiene un **disparador**, **condiciones** y **acciones**, y pertenece a un producto.

- **Por evento:** se evalúa cuando le pasa algo al ticket:
  - ticket creado;
  - el cliente respondió;
  - cambió el estado: cualquier cambio, también entre dos estados de la misma categoría, y también cuando el
    cliente reabre el ticket (aclaración del 2026-10-24); las condiciones filtran por categoría o por estado concreto;
  - cambió el asignado, la prioridad o el tema;
  - se venció el SLA (ADR-0058);
  - una derivación se creó (lo necesita el aviso al derivar como regla precreada, §9);
  - el ticket llegó a un equipo: corre en cada derivación, vinculación o redirección, y no solo en la primera
    ([ADR-0149](0149-disparador-derivacion-a-un-equipo.md));
  - se abrió una solicitud interna desde un ticket a otro producto: corre en el producto del ticket de origen y actúa sobre
    ese ticket ([ADR-0151](0151-disparador-solicitud-interna-abierta.md));
  - el ticket de origen de una solicitud interna se resolvió, se cerró o se descartó: corre en el producto que recibió la
    solicitud y actúa sobre el ticket de la solicitud, solo si sigue abierta, también cuando el ticket de origen lo
    terminó una automatización ([ADR-0154](0154-aviso-y-disparador-cuando-termina-el-ticket-de-origen.md)).
- **Por tiempo:** se evalúa sobre los tickets del producto que no están cerrados, descartados ni en triage (los
  resueltos sí entran), con condiciones de tiempo («resuelto hace más de 4 días», «esperando al cliente hace más de 48
  horas»). El tiempo se cuenta desde que el ticket entró en su estado actual (aclaración del 2026-10-24).

Las reglas reaccionan también a los cambios de los comportamientos fijos que siguen existiendo (§9): el paso
automático a «Esperando al cliente» cuenta como «cambió el estado».

### 2. Condiciones
Sobre los campos del ticket (canal, tema, prioridad, asignado, equipo dueño, empresa, SLA) y sobre el estado. Con el
disparador «el ticket llegó a un equipo», también sobre el equipo de esa derivación
([ADR-0149](0149-disparador-derivacion-a-un-equipo.md)); con el disparador «se abrió una solicitud interna», sobre el
producto al que se abrió ([ADR-0151](0151-disparador-solicitud-interna-abierta.md)); con el disparador «termina el ticket
de origen», sobre el estado en que quedó el ticket de origen: resuelto, cerrado o descartado
([ADR-0154](0154-aviso-y-disparador-cuando-termina-el-ticket-de-origen.md)):

- por **categoría** de estado (regla de oro 5);
- opcionalmente por un **estado concreto**, identificado por su id y nunca por su nombre.

Las condiciones se combinan con «todas» y «alguna», como en Zendesk.

> Modificado por [ADR-0116](0116-grupos-de-productos-en-el-widget.md) §14: el alias por el que entró el ticket es una
> condición más, por su id; la regla ofrece solo los alias que apuntan a su producto.

### 3. Acciones
- Cambiar campos: asignado, prioridad, tema y estado por categoría, con las reglas de cada ticket de ADR-0084 §3
  (una sola arista de su versión del flujo; las condiciones y los validadores los evalúa el caso de uso, regla de oro 9).
  Desde [ADR-0144](0144-estado-especifico-en-las-automatizaciones.md), también un **estado específico** del producto, por
  su id; una regla lleva una sola acción de estado.
- Agregar una nota interna, escrita en la regla o tomada de una **respuesta rápida** del producto (ADR-0080). Una
  respuesta rápida en una regla nunca llega al cliente.
- Avisar a agentes (la campana y sus canales de notificación).
- Enviar al cliente un **aviso del sistema**: una plantilla que escribe el administrador, limitada a las variables
  permitidas, sin contenido de mensajes del ticket ni datos internos (equipo, motivo, notas), por el puerto de avisos
  del sistema, nunca por `ReplyToCustomer` (§6).

Cada acción usa el mismo caso de uso que el cambio de a uno, con el actor de la automatización (§5).

### 4. Ejecución
- **Orden:** se aplican todas las reglas que coinciden, en el orden de la lista del producto. Una regla puede marcar
  «no seguir con las demás».
- **Sin encadenar:** lo que hace una regla no dispara otras reglas. Un cambio hecho por una automatización no vuelve a
  evaluar reglas por evento.

  > Modificado por [ADR-0154](0154-aviso-y-disparador-cuando-termina-el-ticket-de-origen.md) §3: «Termina el ticket de
  > origen» corre aunque el ticket de origen lo haya terminado una automatización, como «Cerrar los resueltos tras N
  > días». La regla actúa sobre un ticket de otro producto, y un ticket de origen que terminó no se mueve cuando cambia la
  > solicitud, así que no se forma un ciclo.
- **Por tiempo:** se revisan una vez por hora, con el programador de tareas en MongoDB, con un tope de tickets por
  regla en cada pasada. Los que no entran se toman en la pasada siguiente.
- **Sin repetirse:** el sistema recuerda a qué tickets ya se aplicó cada regla por tiempo. No vuelve a aplicarla a ese
  ticket hasta que su condición deje de cumplirse y se vuelva a cumplir. Que deje de cumplirse se registra cuando el
  ticket cambia, no en la revisión por hora, así un cambio entre dos revisiones no se pierde. Quien escribe la regla
  no tiene que anular su propia condición.
- **Tope por ticket:** después de 100 cambios automáticos en un ticket, las reglas dejan de cambiar sus campos y de
  agregarle notas, y el panel lo señala para revisar las reglas. Los avisos al cliente no cuentan para el tope y siguen
  saliendo, así el acuse de recibo nunca se corta por culpa de otra regla.
- **Lo que una acción no puede hacer** (un estado sin camino, un ticket cerrado) se registra en el historial de la
  regla y no detiene a las demás acciones ni a las demás reglas.

### 5. El actor de la automatización
Cada regla actúa con un actor propio de tipo automatización, que identifica la regla (regla de oro 3). El historial del
ticket, las notificaciones y Slack lo muestran como «Automatización: <nombre de la regla>». Sus permisos son los de la
acción en el producto de la regla; nunca tiene más alcance que el producto.

### 6. Avisos del sistema y la regla de oro 1
Al aceptarse este ADR, la regla de oro 1 cambia: en lugar de nombrar tres avisos sueltos, permite los avisos del
sistema de las automatizaciones, con estas condiciones, que son las que hoy cumplen el acuse y el aviso al derivar:

- salen por el puerto de avisos del sistema, nunca por el de `ReplyToCustomer`;
- su plantilla la escribe un administrador del producto y solo usa las variables permitidas;
- nunca llevan contenido de mensajes del ticket ni datos internos (equipo, motivo de una derivación, notas);
- el aviso del ADR-0035 sigue siendo fijo y no es una regla.

### 7. Quién administra las reglas
Los administradores de cada producto (ADR-0017) crean, editan, ordenan, encienden y apagan sus reglas. No hay tope de
reglas por producto ([11](../11-oportunidades-y-paridad.md)). Cada regla tiene un historial de ejecuciones: cuándo
corrió, sobre qué tickets, qué cambió y qué no pudo hacer ([ADR-0148](0148-prueba-e-historial-de-las-automatizaciones.md)).

### 8. Cierre automático
Cada producto recibe una regla de ejemplo **apagada**: «Cerrar los resueltos tras N días». Los días se cuentan desde
que el ticket quedó resuelto; si el cliente escribe, el ticket se reabre y la cuenta empieza de nuevo. El
administrador la enciende y ajusta los días. Cierra sin escribirle al cliente; el aviso previo al cierre queda fuera
(conflicto C13 de [11](../11-oportunidades-y-paridad.md)).

### 9. Comportamientos fijos: cuáles pasan a ser reglas
- **Pasan a ser reglas precreadas**, con migración de lo que cada producto tiene configurado:
  - el acuse de recibo (ADR-0050): «Ticket creado, canal correo → aviso al cliente»;
  - el aviso al derivar (ADR-0053): «Derivación creada → aviso al cliente», que sigue sin revelar el equipo, el motivo
    ni datos internos.
  Encendidas o apagadas y con el texto que tenían. La migración es hacia adelante: el piloto ya tiene datos.
- **Siguen fijos:** el estado automático de la conversación ([05](../05-flujos.md)), atado a los relojes de SLA y a la
  regla de oro 4; el aviso de un ticket descartado (ADR-0035); los avisos de la derivación (ADR-0056); los avisos de SLA
  (ADR-0058).

### 10. API y panel
- Las reglas se administran por la API pública (ADR-0016), como todo lo que hace el panel.
- El panel tiene una pantalla de automatizaciones por producto: la lista ordenable, el editor de disparador,
  condiciones y acciones, y el historial de cada regla.
- «Probar con un ticket» acepta, según el disparador, el equipo al que llegó el ticket
  ([ADR-0149](0149-disparador-derivacion-a-un-equipo.md)), el producto al que se abrió la solicitud
  ([ADR-0151](0151-disparador-solicitud-interna-abierta.md)) o el estado en que quedó el ticket de origen
  ([ADR-0154](0154-aviso-y-disparador-cuando-termina-el-ticket-de-origen.md)).

## Consecuencias
- Los administradores resuelven sin código lo que hoy pide un cambio en el producto: asignar por tema, subir
  prioridades, cerrar los resueltos.
- El acuse de recibo y el aviso al derivar ganan condiciones (por ejemplo, solo para ciertos temas) sin una regla
  especial para cada uno.
- La regla de oro 1 pasa de una lista de tres avisos a una regla general para los avisos del sistema. El límite que
  protege al cliente (plantilla, variables permitidas, sin contenido ni datos internos) no cambia.
- Cada regla multiplica las actualizaciones de Slack y las notificaciones; el tope por ticket y la falta de
  encadenamiento lo acotan.
- Hay que migrar la configuración del acuse y del aviso al derivar en el piloto.

## Fuera de alcance
- Escribirle al cliente con una respuesta rápida o como si fuera un agente (macros, con su propio ADR).
- El evento «un agente respondió al cliente».
- Que un «gracias» del cliente no reabra el ticket.
- El aviso al cliente antes del cierre automático (conflicto C13).
- Webhooks hacia sistemas externos y reglas con IA.

## Alternativas consideradas
- **Un solo tipo de regla con disparadores de todo tipo (Jira).** Se descartó: más flexible, pero menos predecible y
  más difícil de explicar a un administrador.
- **Reglas que disparan otras reglas, una vez por ciclo (Zendesk).** Se descartó para empezar: más difícil de entender
  por qué cambió un ticket.
- **Que la regla anule su propia condición (Zendesk).** Se descartó: el sistema recuerda a qué tickets ya se aplicó.
- **Respuestas rápidas al cliente desde una regla.** Se descartó en esta versión: un texto que los agentes editan para
  usarlo a mano cambiaría sin aviso lo que reciben todos los clientes.
- **Convertir todos los comportamientos fijos en reglas.** Se descartó: el estado automático, el aviso de descarte y
  los avisos de la derivación son reglas del producto, no preferencias.
- **Webhooks en lugar de un motor propio.** Se descartó: un administrador común no los configura y es fácil sacar
  datos personales (regla de oro 7).
