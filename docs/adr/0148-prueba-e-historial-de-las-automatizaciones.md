# ADR-0148: Probar una regla con un ticket y ver qué cambió cada ejecución

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto, que el 2026-12-14 aprobó la propuesta de rediseño de las automatizaciones y pidió
  construir su tercera etapa: «Probar con un ticket» en el editor, y un historial con el número y el asunto del ticket, el
  valor que cambió y la última vez que se aplicó cada regla. Cómo se guarda el cambio, quién ve el ticket, el plazo de la
  última vez y la forma de probar sin escribir (§1 a §5) son decisiones técnicas de la implementación.
- Fecha: 2026-12-14
- Modifica: [ADR-0085](0085-automatizaciones-de-tickets.md) §7 (el historial) y §10 (API y panel)
- Relacionada con: [ADR-0144](0144-estado-especifico-en-las-automatizaciones.md) §4 (comprobar la acción de estado),
  [ADR-0017](0017-roles-y-permisos.md) (quién administra las reglas)

## Contexto
Un administrador enciende una regla sin saber si funciona. Para comprobarlo tiene que encenderla y esperar un ticket
real, al que la regla ya le cambió la prioridad o le envió un aviso al cliente. Si no pasa nada, tampoco sabe qué
condición falló.

El historial tampoco lo aclara: dice «Cambiar prioridad: Hecho», sin el ticket ni los valores, y la lista no distingue una
regla que se aplica cada hora de una que no se aplicó nunca.

## Decisión

### 1. Cada ejecución guarda el valor anterior y el nuevo
- Una acción que cambia un campo (prioridad, responsable, tema o estado) guarda el valor que tenía y el que quedó. La
  acción por categoría de estado guarda los estados, que es lo que cambió.
- Si el ticket ya tenía ese valor, la acción queda sin cambios y guarda el mismo valor dos veces.
- Se guardan ids y códigos, nunca nombres ni texto del ticket. El panel muestra los nombres actuales.
- Las ejecuciones anteriores a este cambio no tienen los valores y se siguen mostrando solo con la acción. No hay
  migración.

### 2. El historial nombra el ticket solo a quien puede leerlo
El historial muestra el número y el asunto del ticket, que se leen al consultarlo y no se guardan en la ejecución. Se
aplica el mismo permiso que en la bandeja: si el administrador no puede leer el ticket, o ya no existe, la ejecución
aparece con «Ticket no disponible».

### 3. La última vez que se aplicó cada regla
La lista de reglas muestra cuándo se aplicó cada una por última vez. Se calcula del historial, que guarda 90 días, así que
no hay un dato nuevo que mantener. Una regla sin ejecuciones en ese plazo dice «Sin aplicarse en 90 días», y «Nunca se
aplicó» solo si tiene menos de 90 días.

### 4. «Probar con un ticket»
El administrador escribe el número de un ticket del producto y la regla se evalúa tal como está en el editor, guardada o
no. La respuesta dice:

- si la regla se aplicaría;
- cada condición, si se cumple y qué valor tiene el ticket; en una regla por tiempo, también el estado y desde cuándo;
- qué haría cada acción: el cambio, «Sin cambios» o el motivo por el que no podría. En un aviso al cliente, el motivo es
  el que impediría que el correo salga, por ejemplo que el ticket no entró por correo.

Lo que la prueba supone y lo que no mira, que el panel dice junto al resultado:

- el ticket se evalúa como está ahora, y una regla por evento, como si su evento acabara de ocurrir;
- se prueba solo esa regla, no las demás de la lista, ni si está encendida o si ya se aplicó a ese ticket.

Solo la usa un administrador del producto, y solo con tickets de ese producto que pueda leer. Un ticket que no existe, de
otro producto, descartado o que no puede leer recibe la misma respuesta: no se encontró.

### 5. Una prueba no escribe nada ni le avisa a nadie
La prueba ejecuta el mismo código que aplica las reglas, con los mismos casos de uso de ticketing, sobre puertos que leen
los datos reales y guardan en memoria lo que se escribe. Así responde lo mismo que haría la regla, sin una segunda versión
de las reglas del dominio que se pueda desactualizar.

- No cambia el ticket ni deja notas, ejecuciones, eventos, tareas ni avisos, y no suma al tope de 100 cambios.
- Un puerto de prueba solo responde las operaciones que se le declaran. Cualquier otra falla, en lugar de llegar a la base
  de datos o al cliente.
- El aviso al cliente no se programa. Se consultan las mismas condiciones que revisa al salir (regla de oro 1), leídas en
  un solo lugar para los dos casos. El límite de avisos por dirección queda afuera, porque cuenta envíos reales.

### 6. API y panel
- `POST /v1/products/:productId/automation-rules/trial` recibe `{ ticketNumber, rule: { trigger, conditions, actions } }`.
- La lista de reglas suma `lastRanAt`, y cada ejecución suma `ticket` y el `change` de cada acción. Son campos nuevos: un
  cliente anterior sigue funcionando.
- En el panel, la prueba es un detalle más del editor, y el historial pasa de un diálogo a una vista con su propia
  dirección.

## Consecuencias
- Una regla se puede comprobar antes de encenderla, y una que no se aplica dice por qué.
- Un puerto nuevo que use una acción de regla también tiene que declararse para la prueba. Si falta, la prueba falla y sus
  tests lo muestran.
- El historial dice «Hecho» en un aviso al cliente cuando la regla lo pidió. Si después el correo no sale, por ejemplo
  porque el ticket no entró por correo, el historial no lo muestra; la prueba sí. Corregirlo requiere que el envío informe
  su resultado a la ejecución, y queda fuera de este cambio.

## Alternativas descartadas
- **Ejecutar la regla en una transacción y deshacerla:** una sola escritura fuera de la transacción, como una tarea de
  envío, llegaría a un cliente.
- **Predecir el resultado con código aparte:** repite las reglas del flujo, de las derivaciones y de los avisos, y se
  desactualiza sin que nadie lo note.
- **Guardar el número y el asunto en la ejecución:** el asunto es un dato personal que quedaría copiado en el historial, y
  se mostraría a quien no puede leer el ticket.
- **Guardar la última vez en la regla:** cada ejecución escribiría en el documento que edita el administrador.
