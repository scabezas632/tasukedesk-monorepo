# ADR-0108: Enlaces de los mensajes en el panel, con una página de redirección

- Estado: Aceptada (2026-11-10)
- Implementación: Completa (las marcas de enlace se guardan en el mensaje, `links`, para el correo entrante y los
  comentarios importados `PLAIN`; un correo solo con HTML también las tiene, sobre el ` [url]` que escribe su texto)
- Decidida por: el dueño del producto, el 2026-11-10. Pidió que las URLs de los mensajes sean enlaces en el panel, y
  que más adelante lo sean en el widget. Decidió también:
  - que los enlaces puedan esconder la URL detrás de su texto;
  - que todos pasen por una página de redirección que avisa que se sale de Tasuke y muestra la URL completa (punto 1),
    con su ruta en inglés;
  - que los correos y los comentarios importados recuerden dónde estaba cada enlace (punto 4).
- Fecha: 2026-11-10
- Modifica a: [ADR-0048](0048-canal-de-correo.md) (§6: un enlace del correo se sigue guardando como texto visible con su
  URL, pero el panel puede mostrarlo con su texto, porque la página de redirección muestra la URL antes de salir),
  [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§1: el correo entrante registra dónde está cada enlace),
  [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (los enlaces del subconjunto markdown pasan por
  la página de redirección) y [ADR-0105](0105-cuerpo-e-imagenes-en-linea-de-los-comentarios-importados.md) (el
  importador registra los enlaces de `html_body`)
- Relacionada con: [ADR-0049](0049-adjuntos.md) (el HTML original como adjunto derivado), la regla de oro 7

## Contexto

En el panel, las URLs de los mensajes se ven como texto: no se pueden abrir con un clic.
- Un mensaje `PLAIN` (correo, widget, importado) se muestra tal cual. Una URL suelta es texto, y un enlace de un correo
  queda como `texto <url>`, porque ADR-0048 §6 prohíbe los enlaces ocultos.
- Un mensaje `MARKDOWN` solo tiene enlaces donde se escribió `[texto](url)`, y esos abren el destino directo.

La regla de ADR-0048 existe contra el phishing: un texto que dice una cosa y lleva a otra. Los correos, en cambio, están
llenos de enlaces largos de seguimiento que ensucian el texto del ticket, y el agente quiere leerlos como los leyó el
cliente.

## Decisión

### 1. Una página de redirección: `/redirect`
- Toda salida del panel desde el contenido de un ticket pasa por `/redirect?url=<url>`, que se abre en una pestaña
  nueva. La ruta va en inglés; los textos que ve el agente van por i18n, en español neutro.
- La página:
  - avisa que se está saliendo de Tasuke Desk;
  - muestra la **URL completa** y resalta el dominio. Un dominio internacionalizado se muestra también en su forma ASCII
    (`xn--…`), para que uno que imita a otro con caracteres parecidos no pase desapercibido;
  - tiene dos botones: «Cerrar», que cierra la pestaña, e «Ir a la página», que abre el destino sin enviar `Referer`.
- **Nunca redirige sola:** siempre hace falta el clic.
- **Solo funciona con sesión de agente.** Sin sesión, manda al ingreso y vuelve después a la misma página. Así nadie
  puede usar el dominio de Tasuke para dar confianza a un enlace en un correo de phishing.
- **Solo `http` y `https`.** Cualquier otro esquema, o una URL que no se puede leer, muestra un aviso y ningún botón para
  ir.
- La página no se guarda en caché, no envía `Referer` y no registra la URL en los logs: puede llevar datos personales.

### 2. Qué se vuelve enlace
- Las URLs `http` y `https` sueltas en el texto de un mensaje, tanto `PLAIN` como el texto de un `MARKDOWN`. El texto del
  enlace es la propia URL, sin la puntuación que la sigue (un punto o un paréntesis final).
- Los enlaces `[texto](url)` del subconjunto markdown, que hoy abren el destino directo.
- Los enlaces con texto de los correos y de los comentarios importados (puntos 4 y 5).
- Todos se abren en una pestaña nueva, con `rel="noopener noreferrer nofollow"`, a través de `/redirect`.
- Un enlace a otra página del propio panel no pasa por `/redirect`.

### 3. El texto guardado no cambia
- El cuerpo de un mensaje se sigue guardando como hoy. En un correo, un enlace sigue siendo `texto <url>` (ADR-0048 §6).
- Todo lo que no es el panel sigue viendo la URL: la búsqueda, los resúmenes de Slack, la copia al dividir un ticket y la
  cita al responder por correo. Ninguno pierde información.

### 4. Marcas de enlace en el correo entrante
- Al recibir un correo, el adaptador registra dónde está cada enlace del cuerpo: dónde está el texto, dónde está su
  `<url>` y a qué dirección lleva. La marca sale de cruzar los `texto <url>` de la parte `text/plain` con los
  `<a href>` de la parte HTML. Solo se registra cuando los dos coinciden, y solo para `http` y `https`.
- Las marcas se guardan con el mensaje, como las de las imágenes en línea (ADR-0073), y se miden sobre el cuerpo ya
  limpio.
- El panel muestra el texto como enlace y esconde ` <url>`.

### 5. Marcas de enlace en los comentarios importados
- El importador de Zendesk registra los enlaces de `html_body` (`<a href>`) igual que las imágenes (ADR-0105 §4):
  - en un comentario `PLAIN`, como marcas sobre el texto;
  - en uno `MARKDOWN`, como enlaces del subconjunto, con el texto escapado.

### 6. Sin marca, la URL queda visible
Un mensaje sin marcas, porque es anterior a este cambio, viene del widget o la marca no se pudo calcular, se muestra con
la URL visible y clickeable a través de `/redirect`. Nunca queda peor que hoy.

### 7. Datos personales
- La regla de oro 7 no cambia. Las marcas viven con el mensaje y nunca salen hacia una integración: Slack, Linear y las
  notificaciones siguen usando el texto guardado, con la URL.
- La dirección de un enlace es dato personal, como el cuerpo, y nunca va a un log ni a una métrica.

### 8. Lo que llega al cliente no pasa por la página de redirección (enmienda del 2026-12-09)
- La página de redirección es solo para el agente: pide sesión (punto 1). Cuando un agente copia un mensaje que ve en el
  panel y lo pega en el editor, el enlace copiado apunta a `/redirect?url=…`. El cliente que recibe ese correo cae en el
  ingreso de Tasuke Desk y no puede abrir el enlace, y además desconfía de un enlace que no lleva a donde dice.
- Por eso, lo que el cliente lee lleva la URL de destino, nunca la página de redirección:
  - **El editor** guarda un enlace a `<origen del panel>/redirect?url=<url>` con la `<url>` a la que lleva. Hace lo mismo
    con la dirección escrita como texto. Vale para todo lo que se escribe en el editor: respuestas, notas, respuestas
    rápidas y firmas.
  - **El correo de salida** hace lo mismo al armar una respuesta: el cuerpo, la firma y la conversación anterior. Usa el
    origen del panel de la organización: `PUBLIC_URL` en modo single, o el subdominio de la organización en modo hosted
    (F82). Así cubre también lo que se guardó antes de este cambio, como las respuestas programadas. Si no se conoce el
    origen del panel, el correo sale tal como se escribió.
  - **Los avisos al cliente** (el acuse de recibo, los avisos de las reglas de ADR-0085, la encuesta de ADR-0086 y los
    demás avisos de sistema) hacen lo mismo con su texto, con el mismo origen del panel. Sus plantillas se escriben en un
    campo de texto plano, así que la redirección solo llega ahí si el administrador pega la dirección de un enlace copiado
    del panel.
- Solo se reescribe la forma exacta que arma el panel: su origen, la ruta `/redirect` y un único parámetro `url` con una
  URL `http` o `https`. La página de redirección de otro sitio y las demás páginas del panel no cambian.
- Si la URL de destino no se puede enlazar en un mensaje (`http`, ADR-0087 §2), el enlace se reemplaza por su texto.
- El código, en línea o en bloque, no cambia: es literal.

## Consecuencias
- El agente lee los correos como el cliente y puede abrir cualquier enlace con un clic, viendo antes a dónde lleva.
- Cada salida cuesta un clic más: el de «Ir a la página».
- Los correos e importados anteriores a este cambio muestran la URL visible y clickeable, sin esconderla.
- El widget no cambia todavía.

## Fuera de alcance
- El widget: más adelante, con su propia decisión.
- Los enlaces de la interfaz del panel que arma Tasuke mismo (documentación, configuración): no vienen del contenido de
  un ticket.
- Recalcular las marcas de los correos ya recibidos.
