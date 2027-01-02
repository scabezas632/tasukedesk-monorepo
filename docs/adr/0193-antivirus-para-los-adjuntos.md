# ADR-0193: Antivirus para los adjuntos, con ClamAV

- Estado: Aceptada (2027-01-01)
- Implementación: Completa (desde 0.52.0; encendido y medido en producción el 2027-01-02)
- Fecha: 2027-01-01
- Decidido por el dueño del producto, 2027-01-01: un archivo que el antivirus no puede analizar, por ejemplo uno con
  contraseña, pasa con un aviso que dice que no se pudo analizar (§4). El mismo día aceptó el resto.
- Modificada por: [ADR-0194](0194-cuarentena-para-los-archivos-de-los-clientes.md) (§2: la subida de un cliente ya no se rechaza cuando el antivirus no
  responde, queda retenida como un correo; §3: sin nada retenido se mira cada minuto),
  [ADR-0195](0195-confirmar-la-descarga-de-un-archivo-sin-revisar.md) (§4: descargar un archivo que no se pudo analizar pide confirmación, también en el widget)
- Modifica a:
  - [ADR-0049](0049-adjuntos.md) (§5: el primer adaptador real, quién analiza lo que quedó retenido y un
    estado nuevo, `UNSCANNABLE`)
  - [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (§3: un archivo que el antivirus no puede abrir no es lo mismo
    que un antivirus que no responde)
  - [03](../03-modelo-de-dominio.md), [07](../07-requisitos-no-funcionales.md), [08](../08-roadmap.md) y [14](../14-operacion.md)
- Relacionada con: [ADR-0031](0031-perfiles-de-instalacion.md) (perfiles de instalación),
  [ADR-0048](0048-canal-de-correo.md) (correo entrante),
  [ADR-0072](0072-almacenamiento-s3-y-retencion-de-adjuntos.md) (almacén y retención),
  [ADR-0162](0162-archivos-grandes-de-los-clientes-y-archivos-de-project.md) (archivos de hasta 35 MB, `mpp`),
  [ADR-0180](0180-excel-antiguo-sin-macros.md) (`xls` sin macros)

**En resumen:** la instalación que quiera puede conectar un ClamAV propio. Cada adjunto se analiza antes de que alguien lo
pueda descargar o enviar. Si ClamAV se cae, los correos siguen entrando y sus archivos esperan bloqueados hasta que vuelva.
Sin configurarlo, nada cambia.

| Tema | Decisión |
|---|---|
| Motor | ClamAV, en un contenedor aparte, apagado por defecto (§1) |
| Antivirus caído | Una subida pide reintentar; un correo entra con el archivo retenido (§2) |
| Archivos retenidos | Una tarea los analiza cuando el antivirus vuelve (§3) |
| Archivo con contraseña | Pasa, con el aviso «No se pudo analizar» (§4) |
| Archivo infectado | Bloqueado, sin botón para liberarlo (§5) |
| Costo | De 3 a 4 GiB de memoria, siempre ocupados (§6) |

## Contexto

ADR-0049 §5 dejó el antivirus detrás del puerto `MalwareScanner` y para más adelante. El único adaptador es
`NoOpMalwareScanner`, que no analiza nada y marca todo `NOT_SCANNED`.

Desde entonces creció lo que puede entrar: los clientes suben archivos desde el widget (ADR-0111) y desde una página pública
(ADR-0145), y una instalación puede aceptar `zip`, `mpp` y `xls`, de hasta 50 MB. La lista de permitidos y la detección por
contenido frenan un ejecutable suelto, pero no miran qué hay dentro de un `zip` o de un PDF permitido.

El puerto ya lo usan todas las entradas de adjuntos: el correo, el cliente, el agente, las respuestas rápidas, las firmas y la
importación. El panel ya muestra los cuatro estados. Pero conectar un antivirus hoy tendría tres fallas:

1. **Un antivirus caído detiene los correos.** El error corta la recepción del mensaje entero. Después de 5 intentos en al
   menos 15 minutos, el correo va a cuarentena (`Tasuke/Error`) y nunca se convierte en ticket.
2. **Un archivo `PENDING` lo sería para siempre.** Ningún proceso vuelve a analizarlo.
3. **La subida de un agente respondería 500** en lugar de pedir que reintente, como sí hace la del cliente.

## Decisión

### 1. Un adaptador ClamAV, opcional
- `MALWARE_SCANNER=none|clamav` elige el adaptador; `none` es el valor por defecto. Con `clamav` se exige `CLAMAV_HOST`;
  `CLAMAV_PORT` (3310) y `CLAMAV_TIMEOUT_MS` (30 segundos) son opcionales. Una configuración inválida no deja arrancar la API
  y nombra la variable.
- Es una decisión de la instalación, no de una organización ni de un producto, como los límites y los tipos.
- El adaptador envía los bytes a `clamd` por TCP con su comando `INSTREAM`. Es un protocolo de un solo comando: se escribe un
  cliente propio y corto, sin agregar una dependencia.
- El archivo no sale de la instalación. ClamAV solo descarga sus firmas.

### 2. Si el antivirus no responde, se retiene el archivo, nunca el mensaje

| Entrada | Hoy, si el antivirus falla | Decisión |
|---|---|---|
| Cliente (widget y página pública) | 503, se puede reintentar | Igual |
| Agente (ticket, respuesta rápida, firma) | 500 | 503 `ATTACHMENT_SCAN_UNAVAILABLE`, se puede reintentar |
| Correo entrante | El correo entero falla y termina en cuarentena | El ticket se abre y el archivo queda `PENDING` |
| Importación | La importación de ese ticket falla | El ticket se importa y el archivo queda `PENDING` |

La diferencia es quién puede reintentar. Una persona que sube un archivo está mirando la pantalla; quien mandó un correo ya se
fue. Se mantiene la regla de ADR-0111 §3: si el antivirus no respondió, el archivo nunca se guarda como `NOT_SCANNED`.

La API sigue `ready` con ClamAV caído: una pieza opcional no apaga la mesa de ayuda.

### 3. Una tarea analiza lo retenido
- `ticketing.scan-held-attachments`, en el scheduler de Mongo (ADR-0006), una por organización. Se programa cuando un archivo
  queda `PENDING`, lo lee del almacén, lo analiza y guarda el resultado que dé el puerto.
- Mientras el antivirus no responde, vuelve a intentar con esperas crecientes, de hasta 15 minutos y sin límite de intentos.
- Si el antivirus funciona pero no termina con un archivo en 5 intentos, ese archivo se trata como uno que no puede ver (§4).
  «Funciona» significa que analiza otro archivo: uno que responde pero da error con todos, por ejemplo con el disco lleno, cuenta
  como caído y no deja pasar nada.
- El archivo que se quedó sin respuesta va al final de la fila. Uno que hace caer al antivirus no demora a los demás.
- Si la instalación apaga el antivirus, los retenidos pasan a `NOT_SCANNED`. Nadie queda con un archivo bloqueado por un
  antivirus que ya no existe.
- El cambio de estado es condicional: no revive un archivo que la retención de ADR-0072 ya borró.

### 4. Un archivo que el antivirus no puede ver pasa, con un aviso
ClamAV, tal como viene, **no avisa** cuando un archivo tiene contraseña o supera sus límites internos. El panel diría
«Analizado» de un `zip` que nadie pudo abrir, y eso es peor que no tener antivirus.

- Se configura `clamd` con `AlertEncrypted` y `AlertExceedsMax`, y el adaptador traduce esos dos avisos a un estado nuevo,
  `UNSCANNABLE`. El archivo se puede descargar y enviar.
- `MaxFileSize` va siempre por encima de `MaxScanSize`. ClamAV no avisa cuando saltea, dentro de un `zip` o de un Word, un
  archivo que supera el primero: con 100 MB de relleno delante, un virus salía como limpio. Del segundo sí avisa.
- **Es distinto de `NOT_SCANNED`,** que significa que nadie lo intentó: la instalación no tiene antivirus o el archivo es
  anterior a él. Con un solo estado, el agente no sabría cuál de los dos casos tiene delante.

| Estado | Qué lee el agente | Se descarga |
|---|---|---|
| `NOT_SCANNED` | Sin analizar | Sí |
| `UNSCANNABLE` | **No se pudo analizar** | Sí |
| `PENDING` | En análisis, bloqueado | No |
| `CLEAN` | Analizado | Sí |
| `INFECTED` | Bloqueado: el antivirus encontró un problema | No |

- El aviso va junto al nombre del archivo, **antes de descargarlo**, con una explicación: «El antivirus no pudo revisar este
  archivo. Ábrelo solo si confías en quien lo envió».
- Aparece en todos los lugares del panel que muestran adjuntos: la conversación, los campos de archivo, las respuestas rápidas
  y las firmas. También al adjuntar, para que el agente sepa qué le está enviando al cliente: «El antivirus no pudo revisar
  plano.zip. Envía solo archivos en los que confíes».
- Una imagen que no se pudo analizar no muestra su vista previa: abrirla es decisión de quien la lee.
- El widget no cambia: hoy no muestra el estado del análisis al cliente.
- `UNSCANNABLE` es un valor nuevo en las respuestas de la API. Las notas de versión lo anuncian a quien use el SDK.
- Si dentro del mismo archivo hay algo infectado que sí se puede leer, manda `INFECTED`.
- **Por qué no bloquearlo:** muchos PDF comunes llevan cifrado solo para impedir que se editen. Bloquearlos dejaría al agente
  sin documentos legítimos.

### 5. Un archivo infectado queda bloqueado
- **El cliente:** la subida se rechaza sin guardar nada y sin detalles (ADR-0111 §3, sin cambios).
- **El correo y la importación:** el mensaje entra completo y el archivo se ve bloqueado, como ya lo muestra el panel.
- **El agente:** el archivo queda bloqueado y no se puede enviar (sin cambios).
- Los bytes bloqueados quedan en el almacén, sin forma de descargarlos, hasta que la retención de ADR-0072 los borra.
- **No hay un botón para liberarlo.** Ante un falso positivo, el original sigue en la casilla de correo, y quien opera la
  instalación puede agregar una excepción en ClamAV y pedir que se vuelva a enviar.

### 6. Despliegue
- **Memoria:** ClamAV pide 3 GiB como mínimo y recomienda 4. Ocupa unos 1,2 GiB en reposo y llega a unos 2,4 GiB mientras
  recarga sus firmas. Es más que toda la API: por eso va en **un contenedor aparte y compartido**, no uno por réplica.
- **Helm:** `clamav.enabled`, apagado. Agrega el contenedor oficial, un volumen para las firmas y una `NetworkPolicy`.
- **Compose:** un archivo opcional, `compose.clamav.yaml`, como el de Mongo externo.
- **Red:** el puerto de `clamd` no tiene autenticación ni cifrado. Solo la API puede alcanzarlo y nunca se publica.
- **Firmas:** el contenedor las actualiza solo, una vez al día, y necesita salida a internet para hacerlo. La primera descarga
  espera a que `clamd` escuche, porque solo le avisa una vez: sin esa espera, un contenedor nuevo podía seguir hasta 10 minutos
  con las firmas de la imagen (corregido después de 0.52.0).
- **Límites:** los de `clamd` se fijan por encima del máximo de Tasuke (50 MB), para que un archivo permitido nunca quede sin
  analizar por su tamaño.

### 7. Cómo se sabe que funciona
- `doctor` comprueba que `clamd` responde, que detecta el archivo de prueba estándar (EICAR) y que sus firmas tienen menos de
  7 días. Unas firmas viejas dan una falsa tranquilidad.
- Métricas: archivos por resultado, duración del análisis y cantidad de retenidos.
- Los registros llevan el id del adjunto y el nombre de la firma encontrada, nunca el nombre del archivo ni su contenido.

### 8. Fuera de alcance
- **Los adjuntos que ya existen** siguen `NOT_SCANNED`. La retención de ADR-0072 (90 días por defecto) los va borrando.
- **Logos, fotos de perfil e imágenes de artículos:** se vuelven a codificar al subirlos, así que no conservan el original.
- **Videos de la academia:** los sube el equipo de la empresa y van directo del navegador al almacén (ADR-0170).
- **Enlaces** dentro de un mensaje o de un documento.

## Orden de trabajo
1. **Resistir la falla (§2 y §3).** Va primero: sin esto, encender un antivirus pone en riesgo los correos.
2. **El adaptador y los archivos que no puede ver (§1 y §4),** con pruebas contra un ClamAV real en el CI: uno limpio, EICAR,
   EICAR dentro de un `zip`, un `zip` con contraseña y un `zip` con las dos cosas.
3. **Despliegue y operación (§6 y §7):** Helm, Compose, `doctor`, métricas y la guía.
4. **Staging y después producción.** En staging se mide cuánto tarda un archivo de 35 MB: ese tiempo alarga la reserva de
   memoria de las subidas del cliente (ADR-0162 §4) y define si 30 segundos alcanzan.

## Consecuencias
- Un archivo con malware conocido ya no llega a un agente ni a un cliente.
- **No es una garantía:** ClamAV encuentra sobre todo lo que ya tiene firma. La lista de permitidos, la detección por contenido
  y el rechazo de macros siguen siendo la primera defensa.
- Subir un archivo tarda más, porque se analiza antes de responder.
- Con ClamAV caído, los agentes ven tickets con archivos «En análisis, bloqueado» y los clientes no pueden adjuntar.
- La instalación que lo enciende suma una pieza que vigilar y de 3 a 4 GiB de memoria. El perfil liviano no cambia.

- Un `zip` con contraseña sigue siendo una forma de hacer llegar malware: el aviso informa, pero decide quien lo abre.

## Encendido en producción
**Decidido por el dueño del producto, 2027-01-02:** se enciende en producción, sin pasar antes por staging. Ese día se midió ahí,
con archivos inventados y dentro del contenedor de ClamAV:

| Archivo | Tiempo |
|---|---|
| 35 MB de fotos o de datos al azar | 0,3 s |
| Comprimido de 17 MB, con 38 MB de texto | 3,6 s |
| Comprimido de 61 MB, con más de 300 MB de texto | 15 s |
| Dos como el anterior a la vez | 21 s |

- **Alcanzan los 30 segundos.** El de 61 MB es más grande que lo que Tasuke recibe, y llegó a `MaxScanSize`: ahí ClamAV se detiene y
  el archivo pasa como «No se pudo analizar». Ese límite es el que acota el tiempo.
- **Memoria:** entre 1 y 1,6 GiB en uso.
- **Sin probar todavía:** cuatro archivos pesados a la vez, y un archivo infectado subido desde el panel o el widget.

## Alternativas consideradas
- **GuardDuty Malware Protection para S3:** no ocupa memoria y cuesta centavos (0,09 USD por GB en us-east-1). Pero solo sirve
  con S3 y analiza **después** de guardar, a los pocos minutos: cada archivo quedaría bloqueado ese rato y el cliente no
  sabría que fue rechazado. Con la tarea de §3 podría ser un segundo adaptador más adelante.
- **Un servicio externo que analiza archivos (por ejemplo, VirusTotal):** envía los archivos de los clientes a un tercero.
- **ClamAV dentro del contenedor de la API o junto a cada réplica:** repite los 3 o 4 GiB en cada una.
- **Encendido por defecto:** contradice el perfil liviano (ADR-0031), como ya decidió ADR-0049.
- **Bloquear los archivos con contraseña:** cierra una vía conocida para esconder malware, pero frena documentos legítimos.
  Lo descartó el dueño del producto (§4).
- **Dejar pasar sin analizar cuando ClamAV se cae:** bastaría con tirarlo para saltarse el control.
- **Seguir sin antivirus:** es gratis, pero un `zip` de un cliente llega al computador de un agente sin que nadie lo mire.

## Fuentes
Consultadas el 2027-01-01:
- ClamAV: [memoria, contenedor y puerto](https://docs.clamav.net/manual/Installing/Docker.html),
  [`clamd` sin autenticación](https://docs.clamav.net/manual/Usage/Scanning.html) y
  [valores por defecto de `clamd`](https://raw.githubusercontent.com/Cisco-Talos/clamav/main/etc/clamd.conf.sample).
- AWS: [cómo analiza GuardDuty un objeto de S3](https://docs.aws.amazon.com/guardduty/latest/ug/how-malware-protection-for-s3-gdu-works.html)
  y [sus precios](https://aws.amazon.com/guardduty/pricing/).
