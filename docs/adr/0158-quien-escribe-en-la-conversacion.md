# ADR-0158: Quién escribe en la conversación, a simple vista

- Estado: Aceptada (2026-12-17)
- Implementación: Completa
- Decidida por: el dueño del producto, el 2026-12-17. Pidió que en el detalle del ticket, en la conversación entre el
  cliente y la mesa «y además en la conversación de las solicitudes internas», se note «el emisor de los mensajes a
  simple vista (sin tener que leer)». Revisó una maqueta con el estado actual, la propuesta en claro y en oscuro, y
  aceptó implementarla. Sobre el estado de entrega decidió que «Enviada» «está bien para cuando se envía pero no es
  necesario que se mantenga por siempre, se asume que se envío», y que «Enviada desde su correo» y el aviso de entrega
  demorada «se mantienen siempre a la vista». El resto son decisiones de diseño de este ADR.
- Fecha: 2026-12-17
- Modifica a: `apps/admin/DESIGN.md` (la nota interna y la conversación)
- Relacionada con: [ADR-0067](0067-actividad-del-ticket-conversacion-e-historial.md) (la vista «Todo»),
  [ADR-0102](0102-perfil-del-agente.md) (§2.6: el tono de la marca de un agente),
  [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) y [ADR-0125](0125-contexto-y-estado-en-las-solicitudes-internas.md)
  (la pestaña de una solicitud interna), [ADR-0008](0008-envio-diferido.md), [ADR-0061](0061-rebotes-del-correo-saliente.md),
  [ADR-0076](0076-respuesta-comun-a-tickets-relacionados.md), [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) y
  [ADR-0150](0150-correo-de-un-agente-en-el-hilo-de-un-ticket.md) (los estados y marcas de una respuesta),
  [ADR-0097](0097-tema-oscuro-del-panel-y-del-widget.md) y [ADR-0100](0100-paleta-oscura-sumi-y-anil-del-panel.md) (el tema oscuro)

## Contexto
El mensaje del cliente y la respuesta de la mesa eran la misma tarjeta blanca, con el mismo borde y el mismo radio. Solo
los separaban una etiqueta escrita («Mensaje del cliente» o «Respuesta al cliente») y una sangría de 24 px. El nombre de
quien escribió estaba al pie de la tarjeta, y el sello «Público» se repetía en cada mensaje público. En la pestaña de una
solicitud interna los dos lados eran idénticos: solo el nombre y el producto, en texto, decían de qué lado venía cada
mensaje. La nota interna sí se distinguía, por su tarjeta ámbar con la cinta.

## Decisión
1. **Dos carriles.** En la conversación del ticket, lo que escribe el lado del cliente (autor `CONTACT`) va en el carril
   de inicio (a la izquierda) y todo lo demás, respuestas, avisos de automatizaciones y notas internas, en el carril final
   (a la derecha). Cada carril deja libre una franja del otro lado, para que la posición diga el lado antes que el texto.
   Los hechos de la vista «Todo» van al centro, entre dos líneas, porque no son de ningún lado.
2. **La marca de quien escribe.** Fuera de la tarjeta, en el borde exterior de su carril, va una marca redonda:
   - un agente, con su `UiAgentMark` (su imagen, o sus iniciales en el tono de su id, ADR-0102 §2.6);
   - el cliente, con sus iniciales en el tono neutro (los tonos son solo de agentes);
   - un agente que escribe como solicitante en un ticket `INTERNAL` (ADR-0110 §5), con su marca de agente, en el carril
     del cliente;
   - una automatización o una integración, con un disco neutro sin letras, y también un agente que el directorio no
     conoce (su nombre se muestra como «—»): un tono sin nombre señalaría a alguien que nadie puede reconocer.
3. **Quién, de qué lado y cuándo, arriba.** La cabecera de cada tarjeta dice primero el nombre, después el lado
   («Cliente», «Solicitante» o «Mesa de ayuda»), después el asistente de IA que la escribió cuando lo hubo («vía …») y
   al final la hora. El nombre, el asistente y la hora dejan el pie, que queda solo para «Dividir». La esquina de la
   tarjeta que mira a su marca es recta, como una burbuja.
4. **Sin el sello «Público».** Lo privado se distingue por la tarjeta ámbar de la nota, que no cambia. El nombre
   accesible de cada mensaje sigue diciendo si es del cliente o una respuesta.
5. **La nota interna** conserva su tarjeta ámbar y su cinta, va en el carril final con la marca de su autor, y su
   cabecera dice el autor, «Nota interna · no sale al cliente» y la hora.
6. **«Enviada», solo al enviarse.** Cuando una respuesta pasa a `SENT` mientras la conversación está abierta, dice
   «Enviada» cinco segundos y después no muestra estado: una respuesta enviada se da por enviada. Al abrir un ticket, sus
   respuestas ya enviadas no muestran estado. Siguen siempre a la vista los estados que piden atención («Se envía en…»,
   «Enviando…», «No se pudo enviar», «No entregado»), «Enviada desde su correo» (ADR-0150), el aviso de entrega demorada
   (ADR-0061) y las marcas que dicen algo más que «se envió»: la de una respuesta común (ADR-0076) y la del enlace para
   completar los campos (ADR-0145).
7. **La pestaña de una solicitud interna** usa los mismos carriles: el producto de este ticket (`REQUESTER`) en el carril
   final y el otro producto (`PRODUCT`) en el de inicio. La marca toma el tono del `agentId` del autor, y es neutra cuando
   no lo hay. El producto va como un chip en la cabecera, después del nombre.
8. **Los dos temas.** Todo sale de los tokens de `tokens.css`. En oscuro, la tarjeta es una superficie más clara que el
   fondo con un borde tenue (ADR-0097 §8), y las marcas usan los tonos oscuros de ADR-0100.

## Consecuencias
- Cada tarjeta pierde el ancho de la franja libre y de la marca. Las tablas de un correo siguen con su propio
  desplazamiento (`EmailTable`). En pantallas angostas la franja se reduce y la marca se queda.
- Las marcas de la pestaña de solicitud usan iniciales: esa pestaña no conoce la imagen de los agentes del otro producto.
- `DESIGN.md` describe la conversación (carriles, marca, cabecera) y la cabecera nueva de la nota interna.

## Alternativas descartadas
- **Un fondo de color para las respuestas de la mesa.** El índigo es solo para lo que se presiona, el ámbar es de las
  notas y los tonos son de las marcas de agentes. Un fondo apenas distinto (el hundido) se probó en la maqueta y no hizo
  falta: la posición y la marca bastan.
- **Todo alineado a la izquierda con una línea de color al costado.** Obliga a leer el color, que nunca va solo, y no
  cambia la forma de la conversación.
