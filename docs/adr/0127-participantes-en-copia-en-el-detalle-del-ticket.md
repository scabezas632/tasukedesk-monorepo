# ADR-0127: Participantes en copia en el detalle del ticket

- Estado: Aceptada (2026-11-30)
- Implementación: Completa
- Fecha: 2026-11-30
- Modifica a: [ADR-0048](0048-canal-de-correo.md) (§8: los participantes se muestran en el panel; el agente
  sigue sin agregar ni quitar destinatarios)
- Modificada por: [ADR-0141](0141-agregar-y-quitar-personas-en-copia.md) (§2 y §5: el agente agrega y quita
  direcciones en copia)
- Relacionada con: [ADR-0057](0057-lectura-de-contactos-en-el-panel.md) (quién ve el correo de una persona),
  [ADR-0121](0121-rol-lector.md) (el lector nunca ve correos), [ADR-0032](0032-contactos-resolucion-y-administracion.md)
  y [ADR-0034](0034-nucleo-de-tickets.md) (datos bajo `pii` y anonimizador), [ADR-0068](0068-vista-ampliada-del-ticket.md)
  (detalle del ticket), [ADR-0095](0095-mover-un-ticket-a-otro-producto.md) (los participantes viajan con el caso)

## Contexto

Un ticket abierto por correo guarda en su `EmailConversation` los participantes: las direcciones que venían en `To` y
`Cc` de los correos aceptados del cliente, sin el remitente ni las casillas de la organización (ADR-0048 §4). Cada
correo nuevo del hilo puede sumar direcciones, hasta 50. Cuando un agente responde, el correo sale con copia a todos
los participantes salvo el contacto (ADR-0048 §8, `deliver-reply.ts`).

Los participantes no salen de la API: no están en `AgentTicketView`, ni en el SDK, ni en el panel. El agente responde
con copia a personas que no puede ver. Eso genera dos problemas:

- No sabe que su respuesta le llega a un tercero (un jefe del cliente, un proveedor, otra área), y escribe como si
  hablara solo con el contacto.
- Cuando el cliente pregunta «¿le llegó a mi compañero?», el agente no tiene cómo comprobarlo.

Hay una restricción fuerte: el detalle del ticket nunca lleva la dirección de correo de una persona. Solo los miembros
de la mesa de ayuda del producto ven el correo de un contacto, y solo en el directorio de contactos (ADR-0057). El
lector nunca ve correos (ADR-0121). Los participantes son direcciones de personas, a veces sin contacto propio, así que
la misma regla aplica a ellos.

## Decisión

### 1. Qué se muestra

En el encabezado del ticket, debajo de «Contacto», aparece una fila «En copia» con los participantes del ticket, en
el orden en que llegaron. Es una lista vertical, una persona por línea: cuando la dirección pertenece a un contacto de
la organización, su nombre enlazado a la ficha y la dirección al lado en texto secundario; si no, solo la dirección.
Las direcciones largas se parten en lugar de recortarse, porque el panel mide 460 px. Se muestran las 3 primeras; un
botón «Ver N más» despliega el resto en la misma lista (`aria-expanded`) y pasa a «Ver menos». No es un modal: la
lista completa tiene a lo sumo 50 líneas.

Un ticket sin participantes (por ejemplo, uno abierto desde el widget, la API o un importado sin `Cc`) no muestra la
fila.

### 2. Dónde se avisa al responder

El compositor de respuestas al cliente muestra, entre su título y el editor, los destinatarios como en un cliente de
correo: «Para» con el contacto y, cuando el ticket tiene participantes, «Cc» con los 3 primeros y «y N más». Es el lugar
donde el agente decide qué escribe; es el aviso que más importa. El editor lo referencia con `aria-describedby`, para
que un lector de pantalla lo lea al entrar al campo; no es una región viva, porque no cambia mientras se escribe. Solo
informa: no permite quitar ni agregar direcciones (ver §5).

> Modificado por [ADR-0141](0141-agregar-y-quitar-personas-en-copia.md): para la mesa de ayuda, la línea «Cc» y la
> fila «En copia» permiten agregar y quitar direcciones.

Las notas internas no muestran esta línea, porque no salen por correo.

### 3. Quién ve las direcciones

La misma política de ADR-0057, decidida en el caso de uso y nunca en la interfaz:

- **Miembros de la mesa de ayuda dueña del producto del ticket:** ven las direcciones y los nombres. Son quienes
  responden al cliente y, por lo tanto, quienes envían la copia.
- **Cualquier otro lector del ticket** (especialistas de una derivación, agentes con rol en el producto, lectores): ven
  en la fila «En copia» solo la cantidad, «3 personas», sin direcciones ni nombres, con la aclaración «Solo la mesa de
  ayuda del producto ve quiénes son.», para que no parezca un dato que falta.

### 4. Cómo viaja

`AgentTicketView` no cambia: sigue sin llevar direcciones de personas. Se agrega una lectura aparte,
`GET /tickets/{ticketId}/participants`, con su caso de uso `GetTicketParticipants`:

- Para la mesa de ayuda devuelve `{ count, participants: [{ address, contactId?, displayName? }] }`.
- Para el resto devuelve `{ count }` y nada más. Las direcciones no viajan en la respuesta (ADR-0057).
- Un ticket que no es de correo devuelve `{ count: 0, participants: [] }`.

El panel pide esta lectura junto con el detalle y no la guarda en caché compartida. Su respuesta lleva
`Cache-Control: no-store`, como toda lectura con datos personales.

### 5. Fuera de alcance

- Agregar o quitar participantes desde el panel. ADR-0048 §8 se mantiene: el agente no cambia destinatarios. Si se
  pide más adelante, irá en otro ADR (quitar a alguien de la copia tiene consecuencias sobre quién puede escribir en el
  ticket por correo).

  > Modificado por [ADR-0141](0141-agregar-y-quitar-personas-en-copia.md), que decide agregar y quitar participantes.
- Enviar los participantes a Slack, Linear o un cliente MCP. Las reglas de oro 2 y 7 no cambian.
- El anonimizador: los participantes ya están bajo `pii` y él los vaciará cuando exista (ADR-0032).

## Consecuencias

- El agente sabe a quién le llega su respuesta antes de enviarla.
- Se agrega un endpoint, su esquema en `packages/contracts` y la regeneración del SDK; `AgentTicketView` queda intacto.
- La política de lectura de contactos (ADR-0057) se reutiliza tal cual; ningún rol nuevo ve correos.
- Cruzar cada dirección con los contactos cuesta una consulta por lectura, acotada a 50 direcciones.
- Textos nuevos en `es.json` y `en.json`: «En copia», «Ver {count} más», «Ver menos», «{count} personas», «Solo la mesa
  de ayuda del producto ve quiénes son.», «Para», «Cc» y «y {count} más».
