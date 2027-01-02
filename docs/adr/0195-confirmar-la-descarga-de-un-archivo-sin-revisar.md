# ADR-0195: Confirmar la descarga de un archivo que el antivirus no pudo revisar

- Estado: Aceptada (2027-01-02)
- Implementación: Completa (en main, sin publicar)
- Fecha: 2027-01-02
- Decidido por el dueño del producto, 2027-01-02: la descarga de un archivo que no se pudo analizar pide confirmación, **al agente y al
  cliente**, para que sepan qué están bajando. El resto son detalles técnicos de esa decisión.
- Modifica a: [ADR-0193](0193-antivirus-para-los-adjuntos.md) (§4: el aviso pasa a ser una pregunta al descargar, y el widget también la hace)
- Relacionada con: [ADR-0049](0049-adjuntos.md) (adjuntos), [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (campos de archivo),
  [ADR-0194](0194-cuarentena-para-los-archivos-de-los-clientes.md) (archivos retenidos)

**En resumen:** un archivo con contraseña sigue pasando, pero nadie lo descarga sin leer antes que no se pudo revisar y decir que sí.

## Contexto

ADR-0193 §4 deja pasar los archivos que el antivirus no puede abrir (`UNSCANNABLE`), porque bloquearlos frenaría documentos legítimos.
El agente lee un aviso junto al nombre, pero un clic descarga el archivo igual. El cliente no lee nada: en el widget ese archivo se ve
como cualquier otro. Un `zip` con contraseña es una forma conocida de hacer llegar malware, así que la última barrera es quien lo abre.

## Decisión

### 1. El panel pregunta antes de descargar
- Al descargar un archivo `UNSCANNABLE` se abre un diálogo que lo nombra: «El antivirus no pudo revisar “planos.zip”: puede tener
  contraseña o ser demasiado grande. Descárgalo solo si confías en quien lo envió.» Las salidas son «Cancelar» y «Descargar de todos modos».
- Vale en todos los lugares del panel que descargan un adjunto: los archivos de un mensaje, los que van dentro de su texto, los campos de
  archivo, las solicitudes internas y las respuestas rápidas. El aviso junto al nombre se mantiene.
- Ese archivo es un botón y no un enlace. Un enlace se puede abrir en otra pestaña, y eso saltaría la pregunta.

### 2. El widget pregunta lo mismo, con otras palabras
- El cliente lee: «No pudimos comprobar si “planos.zip” es seguro, por ejemplo porque tiene contraseña. Descárgalo solo si confías en quien
  lo envió.» Como en ADR-0194, no se le habla de antivirus ni de virus.
- Vale para los archivos de los mensajes, los que van dentro del texto y los de los campos. También para los que subió el propio cliente.
- Se pregunta cada vez. Recordar la respuesta convertiría el aviso en algo que se acepta una sola vez sin leer.

### 3. El contrato
- Los archivos de un mensaje ya llevan `scanStatus` en las dos vistas. Los de un campo de archivo no, así que `CustomFieldFile` suma
  `unscannable: true`, opcional y presente solo en ese caso.
- La API no exige la confirmación: la pregunta es para la persona, y quien integra por API ya lee el estado.

### 4. Qué no pregunta
- `NOT_SCANNED`: nadie lo analizó porque la instalación no tiene antivirus o el archivo es anterior a él. Preguntar por todos los
  archivos de una instalación sin antivirus enseñaría a aceptar sin leer.
- «Reproducir video»: se ve en la página y no queda un archivo en el equipo.

## Consecuencias
- Un archivo con contraseña cuesta un clic más, siempre.
- Un widget con una versión fija anterior descarga sin preguntar hasta que se actualice.
- **El correo queda afuera:** una respuesta con un archivo así le llega adjunta al cliente, y ahí Tasuke no puede preguntar. El agente ya
  lee el aviso antes de enviarla.

## Alternativas consideradas
- **Bloquearlos:** descartado en ADR-0193 §4. Muchos PDF comunes llevan cifrado solo para impedir que se editen.
- **Solo mostrar el aviso también en el widget:** informa, pero no obliga a leer antes del clic.
