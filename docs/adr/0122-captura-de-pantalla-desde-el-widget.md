# ADR-0122: Captura de pantalla desde el widget

- Estado: Aceptada (2026-11-26)
- Implementación: Completa
- Decisiones del dueño del producto: 2026-11-26. Aprobó usar solo la API de captura del navegador
  (`getDisplayMedia`), sin librerías que dibujan el DOM, y dejar la grabación de pantalla para otro ADR.
- Fecha: 2026-11-26
- Modifica: [ADR-0111](0111-adjuntos-del-cliente-desde-el-widget.md) (el selector de adjuntos suma un botón
  «Capturar pantalla»)
- Relacionada con: [ADR-0049](0049-adjuntos.md) (tipos y límites de los adjuntos),
  [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (panel del launcher)

## Contexto

Los clientes pidieron poder mandar una captura de pantalla desde el widget. Un problema visual (un botón que no
aparece, un mensaje de error, un dato mal mostrado) se explica más rápido con una imagen que con texto.

- Hoy el cliente puede adjuntar archivos desde «Nueva consulta» y desde la respuesta de una consulta
  (`renderAttachmentPicker`, ADR-0111 §6). Para mandar una captura tiene que sacarla con su sistema operativo,
  guardarla y elegirla con «Adjuntar archivos».
- El widget corre en la página del producto, dentro del panel del launcher, que tapa parte de esa página.
- Los navegadores de escritorio ofrecen `navigator.mediaDevices.getDisplayMedia`: piden permiso y el cliente elige
  qué compartir (esta pestaña, una ventana o la pantalla). Los navegadores de iOS y Android no la ofrecen.

## Decisión

### 1. Un botón «Capturar pantalla» junto a «Adjuntar archivos»

- El selector de adjuntos compartido (`renderAttachmentPicker`) suma un botón «Capturar pantalla» (en inglés,
  «Take screenshot»), con el part `capture`. Aparece en «Nueva consulta» y en la respuesta de una consulta.
- El botón se dibuja solo si `navigator.mediaDevices.getDisplayMedia` es una función. En los navegadores móviles no
  aparece.
- Queda deshabilitado (`aria-disabled`) mientras el mensaje se envía (`locked`, como «Adjuntar archivos») y mientras
  una captura está en curso.
- Los controles del selector son botones de ícono en una sola fila (part `attachment-toolbar`): un clip para
  «Adjuntar archivos» y una cámara para «Capturar pantalla». Cada uno conserva su nombre accesible y lo muestra como
  tooltip al pasar el mouse y al recibir el foco del teclado.

### 2. Una sola imagen con la API del navegador

- La captura usa `getDisplayMedia` con `video: true`, sin audio, y con las pistas que el navegador entienda:
  `preferCurrentTab` y `selfBrowserSurface: 'include'`, para que la pestaña actual aparezca primero.
- El widget toma un solo cuadro (con `ImageCapture` cuando existe, si no con un `<video>`), lo dibuja en un
  `<canvas>` y lo convierte en PNG. Todas las pistas del stream se detienen apenas se toma el cuadro, también si
  falla.
- La imagen entra al borrador como un `File` PNG por `AttachmentDraft.add`, igual que un archivo elegido: los mismos
  límites, la misma validación, la misma subida y el mismo «Quitar».
- El nombre del archivo sale de i18n con la hora local: `captura-2026-11-26-1305.png` en español,
  `screenshot-2026-11-26-1305.png` en inglés.
- No hay cambios en la API: la imagen es un adjunto más (`image/png` ya está permitido, ADR-0049).

### 3. El panel se oculta mientras se toma la imagen

- Después de que el cliente elige qué compartir, el selector emite un evento interno con `{ phase: 'start' }`
  (burbujea y cruza shadow roots hasta el launcher). No es un evento `tasuke:*` ni parte del contrato con la página
  del producto: el launcher lo detiene (`stopPropagation`) y la página no lo recibe.
- El launcher oculta el botón «Ayuda» y el panel (con opacidad cero, así el foco sigue donde estaba) y el widget
  espera dos cuadros de animación antes de tomar la imagen, para que la página se vea sin el panel.
- Al terminar, con éxito o no, emite `{ phase: 'end' }` y el launcher los vuelve a mostrar. El inicio también trae
  una promesa que se resuelve al terminar, por si el selector salió de la página antes de emitir el fin, y el
  launcher nunca queda oculto más de 10 segundos.
- Fuera del launcher (un `<tasuke-new-ticket>` embebido en la página) nadie oculta nada: la captura se toma igual.
  El evento sigue subiendo, pero no está documentado ni es un contrato público.

### 4. Errores

- Si el cliente cancela el permiso o la elección (`NotAllowedError`, `AbortError`), no se muestra nada.
- Cualquier otro fallo muestra un aviso por i18n en el selector («No pudimos capturar la pantalla.»), con
  `role="status"`, que se borra en el siguiente intento.

### 5. Código

- La lógica vive en un módulo chico, `packages/widget/src/elements/screen-capture.ts`, con las APIs del navegador
  inyectables para las pruebas.

## Consecuencias

- **Sin móviles.** En iOS y Android no hay botón; el cliente sigue adjuntando capturas con «Adjuntar archivos».
- **Permiso del navegador.** Cada captura muestra el diálogo del navegador para elegir qué compartir. Es un paso más,
  pero deja al cliente en control.
- **Privacidad.** El cliente elige qué comparte y ve la imagen en el borrador, con su nombre y tamaño, antes de
  enviar; puede quitarla. El widget no captura nada sin ese permiso explícito. La regla de oro 7 no cambia: la
  imagen es un adjunto del ticket y nunca se sube a una integración.
- **Página del producto.** Mientras dura la captura, el indicador de «compartiendo» del navegador aparece un
  instante; se cierra al detener las pistas.

## Alternativas consideradas

- **Dibujar el DOM con una librería (html2canvas, modern-screenshot).** No pide permiso: capturaría la página del
  producto sin que el cliente lo decida. Además falla con imágenes y fuentes de otro origen (CORS), no reproduce
  todo el CSS y suma peso al bundle. Descartada.
- **Grabar la pantalla.** Útil para problemas que se ven en movimiento, pero necesita video en la lista de tipos de
  ADR-0049, un límite de tamaño distinto de los 10 MB actuales y reproducción en el panel. Queda para un ADR propio.
