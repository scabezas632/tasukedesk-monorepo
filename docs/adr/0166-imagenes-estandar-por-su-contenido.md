# ADR-0166: Imágenes estándar por su contenido, y las imágenes que pega Outlook

- Estado: Aceptada (2026-12-24)
- Implementación: Completa
- Fecha: 2026-12-24
- Decidido por el dueño del producto, 2026-12-24: pidió «permitir archivos .png (o cualquier tipo de imagenes estandar)» y
  aprobó aceptar la imagen por lo que es aunque su nombre diga otro formato, sumar BMP, TIFF y AVIF, y mostrar en su lugar
  las imágenes que Outlook pega. SVG sigue prohibido.
- Modifica: [ADR-0049](0049-adjuntos.md) (§3: qué imágenes se admiten y cuándo un nombre que no coincide rechaza el archivo;
  §4: qué imágenes se muestran en línea), [ADR-0073](0073-firma-y-limpieza-del-correo-entrante.md) (§1: las marcas
  `[cid:…]`), [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (§2: los tipos de la categoría `IMAGE`)
- Relacionada con: [ADR-0087](0087-formato-del-cuerpo-en-la-conversacion-del-ticket.md) (imágenes dentro de una respuesta),
  [ADR-0157](0157-adjuntos-en-los-clientes-mcp.md) (imágenes para un asistente)

**En resumen:** una imagen se acepta por sus bytes. Si se llama `image.png` y es un JPEG, se guarda como `image.jpg` en vez
de rechazarse, y la imagen que Outlook pega en el texto se ve en su lugar.

## Contexto

En el piloto llegó un correo de Outlook con dos imágenes pegadas. El ticket mostraba
`[cid:e8eef733-…][cid:05c2b502-…]` y «No se guardó image.png (253 KB): el tipo de archivo no está permitido». PNG ya estaba
permitido, así que el mensaje no se entendía. Son dos problemas distintos:

1. ADR-0049 §3 detecta el tipo por el contenido y rechaza el archivo cuando el nombre dice otro. Algunos programas de correo
   llaman `image.png` a toda imagen pegada, sea lo que sea. Reproducido con un correo sintético: con bytes de PNG se guarda;
   con bytes de JPEG se rechaza por no coincidir; con bytes de BMP, por no estar en la lista. No se sabe cuál de los dos
   casos fue el del piloto: el registro no lo decía.
2. ADR-0073 §1 solo conoce la marca de Gmail, `[image: X]`. Outlook escribe `[cid:<Content-ID>]`, que quedaba como texto.

La regla del nombre protege de un archivo que se hace pasar por otro. Entre dos imágenes no hay nada que proteger: ambas
están permitidas, ninguna ejecuta código, y el tipo que se guarda y se sirve es siempre el del contenido.

## Decisión

### 1. Entre imágenes decide el contenido

- Si el contenido es una imagen de la lista y el nombre dice **otra** imagen de la lista, el archivo se acepta con el tipo de
  su contenido.
- El nombre toma la extensión habitual de ese tipo: `image.png` con un JPEG se guarda como `image.jpg`. Así el nombre sigue
  diciendo la verdad y el archivo descargado se abre. Si el nombre nuevo no cabe, queda el original.
- Todo lo demás sigue igual: una imagen llamada `factura.pdf`, un PDF llamado `foto.jpg` o un texto llamado `image.png` se
  rechazan. También una imagen de un tipo que la instalación no admite.
- Vale para todos los canales, porque todos usan la misma comprobación: correo, panel, widget, página de campos, importación
  y respuestas rápidas.

### 2. BMP, TIFF y AVIF

- Entran en la lista por defecto y en la categoría `IMAGE`.
- BMP y AVIF se muestran en línea en el panel: los navegadores los dibujan. TIFF queda como archivo para descargar, igual que
  HEIC.
- Un mensaje que **escribe** el equipo, una firma o una respuesta rápida siguen mostrando solo PNG, JPEG, GIF y WebP: los
  programas de correo que los reciben no dibujan los demás. Tampoco cambia lo que recibe un asistente dentro de su respuesta
  (ADR-0157).
- BMP se reconoce por su firma y por el tamaño de su cabecera, porque un texto también puede empezar por `BM`.
- SVG sigue prohibido: puede ejecutar código en un navegador.

### 3. Las imágenes que Outlook pega

- Al recibir el correo, cada `[cid:X]` cuyo `Content-ID` es el de un archivo del mismo correo se escribe como
  `[image: <nombre del archivo>]` y se registra con ese archivo. Es la única marca que conocen el panel, la expiración de
  archivos, Slack, Linear y los asistentes, así que ninguno cambia.
- El archivo lo decide el `Content-ID`, no el nombre ni el orden: dos imágenes pegadas suelen llamarse las dos `image.png`.
- Un `[cid:X]` que no corresponde a ningún archivo del correo se deja como está.

### 4. El registro dice por qué se rechazó un archivo

`email_file_refused` lleva el motivo, lo que era el contenido y lo que decía el nombre, con códigos cerrados. Nunca el nombre
ni los bytes, que son datos personales.

## Consecuencias

- Solo afecta a lo que llega desde ahora. Un archivo rechazado no se guardó, así que los del piloto no se pueden recuperar:
  hay que pedirlos de nuevo.
- La copia de las extensiones que lleva el SDK, y la del widget, crecen con las mismas (la prueba que las compara lo exige).
- Un BMP pesa mucho más que un PNG. El límite por archivo no cambia.

## Alternativas descartadas

- **Aceptar cualquier archivo por su contenido, diga lo que diga el nombre.** Un PDF llamado `foto.jpg` es justo lo que la
  regla quiere parar.
- **Convertir las imágenes a PNG al recibirlas.** Cambia lo que mandó el cliente, cuesta CPU con archivos de terceros y no
  hace falta para verlas.
- **Enseñar la marca `[cid:…]` a cada lector.** Habría que tocar el panel, la expiración y las integraciones para lo mismo.
