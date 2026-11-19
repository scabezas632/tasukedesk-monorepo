# ADR-0117: Tamaño del panel del widget

- Estado: Aceptada (2026-11-19)
- Implementación: Completa
- Decisiones del dueño del producto: 2026-11-19. Decidió que el cliente cambie el tamaño del panel arrastrándolo
  libremente, no con dos tamaños fijos, y que el producto no pueda ocultar la manija (§2).
- Fecha: 2026-11-18
- Modifica: [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (el panel del launcher deja de
  tener un único tamaño fijo)
- Relacionada con: [ADR-0097](0097-tema-oscuro-del-panel-y-del-widget.md) (§5: preferencias de cada navegador en
  `localStorage`), [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (el widget se monta con `product-key` o con
  `group-key`)

## Contexto

`<tasuke-launcher>` abre «Soporte» como un panel modal de tamaño fijo: unos 380 px de ancho (`--_panel-width:
23.75rem`) y hasta 40rem de alto, recortado al espacio de la ventana. Por debajo de 480 px ocupa toda la pantalla.

- El tamaño vive en variables privadas (`--_`). El producto que embebe el widget no puede cambiarlo con una
  `--tasuke-*`, como sí hace con los colores.
- Un hilo largo, un adjunto o una respuesta extensa se leen en una columna angosta. El cliente no tiene forma de ver
  más contenido a la vez.
- El widget no usa un iframe: corre en el origen del producto, y su `localStorage` es el de ese sitio. Ya guarda ahí
  la última apariencia de cada producto (`tasuke.widget.appearance:`, ADR-0107 punto 22), protegida con `try/catch`.

## Decisión

### 1. El producto fija el tamaño inicial

- Dos variables públicas: `--tasuke-panel-width` (por defecto `23.75rem`) y `--tasuke-panel-height` (por defecto
  `40rem`). Son el tamaño con que abre el panel mientras el cliente no lo cambió.
- Se siguen recortando al espacio de la ventana, igual que hoy. Por debajo de 480 px se ignoran: el panel sigue a
  pantalla completa.

### 2. El cliente arrastra el panel a su tamaño

- El panel está anclado abajo a la derecha, sobre el botón «Ayuda». Por eso crece hacia arriba y hacia la izquierda,
  y la manija va en su **esquina superior izquierda**. Expone el part `resize-handle`.
- Arrastrar la manija cambia el ancho y el alto a la vez. El arrastre usa Pointer Events con captura del puntero, así
  funciona con mouse, lápiz y pantalla táctil, y no se corta si el puntero sale del panel.
- Un clic en la manija, sin mover el puntero, no cambia nada ni guarda nada. Si el navegador cancela el gesto
  (`pointercancel`: un desplazamiento, un gesto del sistema, un puntero perdido), el panel vuelve al tamaño que tenía
  antes del arrastre y no se guarda nada.
- **Límites.** El tamaño mínimo es 20rem × 24rem, para que el header, el formulario y la caja de respuesta sigan
  cabiendo. El máximo es el espacio de la ventana: el ancho hasta `100vw - 2 × borde` y el alto hasta el espacio sobre
  el botón «Ayuda». Un arrastre fuera de esos límites se detiene en ellos.
- **Teclado.** La manija es un `<button>` con nombre accesible por i18n («Cambiar el tamaño del panel»). No usa el
  patrón de separador (`role="separator"`): ese patrón cambia un solo eje y anuncia un solo valor, y la manija cambia
  dos. Las flechas cambian un eje cada una, de a 1rem: arriba y abajo cambian el alto, izquierda y derecha el ancho
  (arriba e izquierda lo agrandan, abajo y derecha lo achican); con Mayús, de a 4rem. Inicio lo devuelve al tamaño
  inicial.
- **Volver al tamaño inicial.** Un doble clic en la manija, o Inicio con el teclado, borra el tamaño guardado y
  vuelve al de §1.
- Por debajo de 480 px la manija no se muestra: el panel ya ocupa toda la pantalla.
- El producto no puede ocultar la manija: no hay atributo para eso. Siempre que el panel no ocupa toda la pantalla,
  el cliente puede cambiar su tamaño.

### 3. El navegador recuerda el tamaño

- Al soltar la manija, o tras cada cambio por teclado, el tamaño se guarda en `localStorage`. La clave es
  `tasuke.widget.panel-size:<product-key>` para un producto y `tasuke.widget.panel-size:group:<group-key>` para un
  grupo, así un grupo y un producto con el mismo texto no comparten el valor. Un widget montado con las dos claves (un
  error de configuración) no guarda nada. El valor es `{ "width": <px>, "height": <px> }`.
- Al abrir el panel, y cuando cambia el tamaño de la ventana, el tamaño guardado se recorta a los límites de §2. Un
  tamaño guardado en un monitor grande abre recortado en una notebook, sin perder el valor guardado.
- Un valor ausente, que no es JSON o que no tiene dos números positivos se ignora: el panel abre en su tamaño inicial.
- Toda lectura y escritura va en `try/catch`. Si el navegador niega el almacenamiento (modo privado, datos bloqueados),
  el arrastre sigue funcionando durante la visita y el panel vuelve a su tamaño inicial en la siguiente.
- Es una preferencia de ese navegador en ese sitio, como el tema del panel (ADR-0097 §5). No viaja a la API, no se
  asocia al contacto y no sigue al cliente entre dispositivos.

## Alternativas consideradas

- **Dos tamaños con un botón «Ampliar».** Más simple de construir y de probar, pero el cliente no elige cuánto
  espacio ocupa el panel. El dueño del producto prefirió el arrastre libre (2026-11-19).
- **Guardar el tamaño en la API, por contacto.** Seguiría al cliente entre dispositivos, pero suma una ruta, un campo
  del contacto y una escritura por arrastre para una preferencia visual. No compensa.
- **Solo las variables públicas.** Resuelve al producto, no al cliente que quiere leer más a la vez.

## Consecuencias

- Nueva clave i18n del widget para el nombre de la manija, y un part nuevo (`resize-handle`).
- Las variables `--tasuke-panel-width` y `--tasuke-panel-height` pasan a ser parte de la superficie pública del
  widget, con su documentación de personalización.
- El arrastre no puede probarse en un DOM sin diseño. Pruebas unitarias: el valor guardado (ausente, inválido,
  almacenamiento que lanza un error), el recorte a los límites y el teclado de la manija. Prueba de Playwright: arrastra
  la manija, recarga la página, encuentra el mismo tamaño, y lo recorta al achicar la ventana.
