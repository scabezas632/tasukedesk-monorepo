# ADR-0194: Cuarentena para los archivos que sube un cliente

- Estado: Aceptada (2027-01-02)
- Implementación: Completa (sin publicar todavía)
- Fecha: 2027-01-02
- Decidido por el dueño del producto, 2027-01-02:
  - Si el antivirus no responde, el archivo de un **cliente** se sube igual y queda retenido. El de un agente sigue pidiendo que
    reintente (§1).
  - Si el archivo resulta infectado después de enviado, **se le avisa al cliente** en su conversación, sin decir que es un virus (§3).
  - El resto son detalles técnicos de esas dos decisiones.
- Modifica a:
  - [ADR-0193](0193-antivirus-para-los-adjuntos.md) (§2: la subida del cliente; §3: cada cuánto se miran los retenidos)
  - [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (§3: un antivirus que no responde ya no rechaza la subida)
  - [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) (los archivos de la página pública siguen la misma regla)
- Relacionada con: [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (campos de archivo)

**En resumen:** si el antivirus no responde, el cliente puede enviar igual su mensaje con el archivo. Nadie puede descargarlo hasta que
se analice. El cliente lee que lo estamos revisando y, si no lo aceptamos, también lo lee.

## Contexto

ADR-0193 §2 rechaza con 503 cualquier subida mientras ClamAV no responde, porque quien sube está mirando la pantalla y puede
reintentar. En la práctica, un cliente que solo quería mandar una foto se encuentra con un error que no es suyo, y puede irse sin
escribir.

ClamAV no responde cada vez que se reinicia: cuando cambia su imagen o su configuración, o cuando Kubernetes mueve su pod a otro nodo.
En producción el 2027-01-02 fueron unos 21 segundos. También puede caerse por más tiempo.

Los correos ya lo resuelven: el mensaje entra, el archivo queda `PENDING` y una tarea lo analiza después (ADR-0193 §3).

## Decisión

### 1. Quién puede subir mientras el antivirus no responde

| Entrada | Hasta 0.52.1 | Ahora |
|---|---|---|
| Cliente, desde el widget o la API | 503 `ATTACHMENT_SCAN_UNAVAILABLE` | El archivo se guarda `PENDING` |
| Cliente, desde la página pública (ADR-0145) | «No pudimos guardar los archivos» | El archivo se guarda `PENDING` |
| Agente (ticket, respuesta rápida, firma) | 503, puede reintentar | Igual |
| Correo e importación | El archivo queda `PENDING` | Igual |

- **Por qué no los agentes:** su archivo sale hacia el cliente. Retenido, la respuesta por correo esperaría hasta una hora y después
  fallaría; en el widget llegaría la respuesta sin su archivo. Es mejor que lo sepan en el momento.
- Un archivo que el antivirus **sí** pudo analizar y encontró infectado se rechaza en la subida, como hoy, sin guardar nada.
- Los límites contra abusos no cambian: tamaño, tipos, ritmo por contacto y 20 archivos sin enviar.

### 2. El mensaje nunca espera al archivo
- Un archivo retenido se puede vincular a un mensaje o a un campo de archivo. También cumple con un campo obligatorio.
- Si el antivirus lo encuentra infectado **entre la subida y el envío**, el mensaje sale igual, con el archivo bloqueado. Rechazar todo
  el mensaje le haría perder al cliente lo que escribió por un archivo que no sabe cuál es.
- Nadie puede descargarlo ni enviarlo mientras está retenido o si está infectado: ni el cliente, ni el agente, ni un asistente de IA.

### 3. Qué ve cada uno

| | Mientras se analiza | Si pasa | Si está infectado |
|---|---|---|---|
| **Cliente** | El nombre y «Estamos revisando este archivo» | El archivo, para descargar | El nombre y «No pudimos aceptar este archivo» |
| **Agente** (sin cambios) | «En análisis», bloqueado | El archivo | Bloqueado: el antivirus encontró un problema |

- El cliente lo ve al adjuntar, en su conversación y en los campos de archivo. No se le dice que es un virus: el texto es el mismo que
  ya lee cuando se rechaza una subida. Al adjuntar, el aviso agrega «Puedes continuar», para que no se quede esperando.
- La página pública de ADR-0145 no muestra nada del ticket (regla de oro 1), así que ahí no hay aviso.
- Vale para los archivos de los mensajes que escribió el cliente, también los que llegaron por correo. De un archivo de un agente o de
  uno que Tasuke generó no se le dice nada, como hasta ahora.

### 4. El contrato: listas aparte
- En la vista del cliente, `attachments` y `files` siguen siendo solo lo que puede descargar. Lo retenido va en dos listas nuevas y
  opcionales: `heldAttachments` en cada mensaje y `heldFiles` en cada valor de un campo de archivo.
- Cada elemento lleva `id`, nombre, tamaño, tipo y `state`: `CHECKING` o `NOT_ACCEPTED`. No lleva el resultado del antivirus.
- **Por qué no marcar los de siempre:** los widgets ya instalados fijan su versión. Mostrarían un enlace que siempre falla. Con listas
  aparte, un widget anterior envía el mensaje sin error y muestra el archivo cuando se libera, sin el aviso intermedio. En un campo de
  archivo muestra mientras tanto el identificador en lugar del nombre.

### 5. Se analiza poco después de que el antivirus vuelve
- La tarea de ADR-0193 §3 miraba cada 15 minutos cuando no tenía nada retenido, y un archivo nuevo esperaba ese turno. Ahora mira cada
  minuto: es una consulta chica, sobre un índice.
- Mientras el antivirus sigue caído, las esperas siguen creciendo de 1 a 15 minutos. Después de una caída corta, el archivo se libera
  en uno o dos minutos.
- En la página pública, si un archivo del envío se queda sin respuesta, los demás quedan retenidos sin preguntar, para que el cliente no
  espere una vez por cada uno.

## Consecuencias
- Un cliente puede escribir y adjuntar aunque el antivirus esté caído.
- Un archivo infectado puede quedar guardado, bloqueado, hasta que la retención de ADR-0072 lo borre. Ya pasaba con los correos.
- Un archivo que el antivirus no logra terminar en 5 intentos pasa como «No se pudo analizar» (ADR-0193 §3). Antes, desde el widget, no
  entraba nunca. Ya pasaba con los correos.
- El cliente que se fue de la página no se entera de que su archivo no fue aceptado. El agente lo ve y puede pedirle otro.

## Alternativas consideradas
- **Dos ClamAV a la vez:** evita el corte de un reinicio, pero ocupa otros 3 o 4 GiB siempre, y no ayuda si los dos fallan.
- **Dejar pasar sin analizar:** descartado en ADR-0193: bastaría con tirar el antivirus para saltarse el control.
- **Reintentar desde el widget:** obliga al cliente a quedarse en la página, y depende de que actualice el widget.
- **Avisarle al cliente por correo:** sería un aviso nuevo del sistema (regla de oro 1) para un caso raro que el agente ya ve.
