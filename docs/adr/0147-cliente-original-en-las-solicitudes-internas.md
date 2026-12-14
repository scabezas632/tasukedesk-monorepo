# ADR-0147: El cliente original en las solicitudes internas

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto, que el 2026-12-14 pidió que una solicitud interna muestre el contacto y la empresa
  del ticket original, en la cabecera del ticket y en la bandeja, en lugar de los del agente que la abrió. El orden para
  encontrar al cliente, cuándo lleva enlace y lo que se oculta junto a él (§2 a §4) son decisiones técnicas de la
  implementación.
- Fecha: 2026-12-14
- Modifica: [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) §4 (el otro producto no veía nada del ticket de
  origen) y [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md) §1 («Datos de contacto del cliente»)
- Relacionada con: [ADR-0055](0055-reglas-de-las-derivaciones-del-piloto.md) §6 (lo que ve un especialista),
  [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (quién lee la ficha de un contacto),
  [ADR-0041](0041-vinculo-de-empresa-desde-el-ticket.md) (vincular la empresa desde el ticket),
  [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (mover un ticket)

## Contexto
Una solicitud interna (ADR-0110) guarda como contacto al agente que la abrió. El panel muestra ese contacto, con su
empresa, donde cualquier otro ticket muestra al cliente: en «Contacto» de la cabecera y en la fila de la bandeja. Para
quien la atiende no es información útil: es un compañero de la organización, y el aviso del ticket ya dice de qué ticket
viene y quién responde por él. Lo que necesita saber es de qué cliente es el caso.

ADR-0125 §1 ya copia la conversación pública con el nombre del cliente en sus mensajes. Lo que falta es verlo sin leer la
conversación, y su empresa.

## Decisión

### 1. Se muestra el cliente original y no cambia el contacto guardado
Un ticket `INTERNAL` muestra el nombre y la empresa del cliente del ticket original:

- **En la cabecera**, «Contacto» es el cliente original. Quien abrió la solicitud pasa a una línea propia, «Solicitada
  por».
- **En la bandeja**, en la lista y en el tablero, la fila y la tarjeta muestran al cliente original y su empresa.

El contacto guardado sigue siendo el del agente que la abrió (ADR-0110 §2): es el autor de los mensajes del solicitante, y
la empresa del contacto decide la política de SLA (ADR-0060), las etiquetas de empresa (ADR-0091) y las condiciones de
las automatizaciones (ADR-0085). Nada de eso cambia, y los filtros por contacto y por empresa siguen leyendo el contacto
guardado.

### 2. Cómo se encuentra
Se calcula en cada lectura y no se guarda, así que vale para las solicitudes que ya existen, sin migración, y sigue a la
empresa del ticket original si cambia.

- Desde la solicitud se va al ticket de origen de su dependencia. Si no tiene dependencia porque el ticket salió de otro
  (se movió o se dividió, ADR-0095), se va a ese otro ticket.
- Si el ticket encontrado también es una solicitud interna, se sigue hasta el primero que no lo es, con un máximo de diez
  pasos.
- Si no se encuentra ninguno, se muestra el contacto guardado, como hasta ahora.

### 3. Qué se ve del cliente
- El nombre y la empresa los ve quien lee la solicitud, igual que un especialista en una derivación (ADR-0055 §6).
- **Nunca el correo ni el teléfono.** La lectura no los trae de la base de datos.
- El enlace a la ficha del cliente aparece solo para quien tiene un rol en el producto del ticket original, que es quien ya
  puede leer esa ficha (ADR-0057). Para los demás, la API responde `contactId: null`.
- Sigue sin mostrarse nada más del ticket de origen a quien no lo lee (ADR-0110 §4).

### 4. Lo que no se muestra junto al cliente original
Estas partes hablan del contacto guardado o del producto actual, y confundirían junto a otra persona:

- «Asociar empresa» y «Cambiar empresa» (ADR-0041), que cambiarían la empresa del agente;
- «Otros tickets de este cliente», que abre la bandeja del producto actual, donde ese cliente no suele tener tickets; su
  historial está en su ficha;
- las etiquetas de la empresa en la fila y en la tarjeta, que son las de la empresa del agente.

### 5. API
`GET /v1/tickets`, `POST /v1/tickets/search` y la vista del agente de `GET /v1/tickets/:ticketId` suman el campo opcional
`originCustomer: { displayName, companyId, contactId }`, solo en los tickets `INTERNAL`. `contact` no cambia. El cliente
no lo recibe nunca, y tampoco Slack, Linear ni los clientes MCP (regla de oro 7).

## Consecuencias
- Quien atiende una solicitud reconoce al cliente desde la bandeja.
- El otro producto ve la empresa del cliente, que antes no veía.
- Una página con solicitudes internas hace dos o tres consultas más, por índice; una sin ellas, ninguna.
- Filtrar la bandeja por la empresa del cliente original, o buscar su nombre como contacto, no encuentra sus solicitudes
  internas: la fila muestra a una persona y los filtros y la búsqueda leen el contacto guardado, que es el agente. Si hace
  falta, requiere guardar el dato en el ticket y una migración.

## Alternativas descartadas
- **Guardar al cliente original como contacto de la solicitud:** los mensajes que escribe un agente quedarían firmados por
  el cliente, y el ticket tomaría la política de SLA de la empresa del cliente en el otro producto.
- **Copiar el nombre y la empresa al abrir la solicitud:** evita las consultas, pero obliga a migrar las que ya existen y
  deja un dato viejo cuando el ticket original cambia de empresa.
- **Mostrarlo solo en el aviso de origen:** no llega a la bandeja, y la cabecera seguiría presentando al agente como el
  cliente.
