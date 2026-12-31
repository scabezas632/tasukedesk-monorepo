# ADR-0175: Tamaño del texto del widget y de la academia

- Estado: Aceptada (2026-12-28)
- Implementación: Completa
- Fecha: 2026-12-28
- Decisiones del dueño del producto, 2026-12-28: pidió botones para agrandar y achicar la letra, y aceptó la propuesta:
  en todo el widget y en la academia, con cuatro tamaños que el navegador recuerda (§1, §3) y donde solo crece el texto
  (§2). El lugar de los botones (§4) se resolvió al implementarlo.
- Modifica a: [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (punto 13, accesibilidad, y punto 21,
  la marca de la cabecera)
- Relacionada con: [ADR-0117](0117-tamano-del-panel-del-widget.md) (la otra preferencia de lectura del cliente),
  [ADR-0170](0170-academia-para-clientes.md) (§8, la academia y su archivo aparte)

## Contexto

El widget y la academia escriben su texto entre 12 y 28 px. Quien lo necesita más grande solo tiene el zoom del
navegador, que agranda también la página del producto, o el tamaño de letra del navegador, que casi nadie conoce.

- Todos los tamaños de letra del widget están en `rem`. Dentro de un shadow root, `rem` se mide contra la raíz de la
  página del producto, que el widget no puede cambiar.
- ADR-0107 (punto 13) ya exige que las vistas aguanten el texto al 200 % en 320 px de ancho.
- El botón «Ayuda» y la academia son dos archivos (ADR-0170 §8). En una página que usa los dos, cada uno tiene su propia
  copia del código común.

## Decisión

### 1. Dos botones y cuatro tamaños

- «A−» y «A+» pasan por 100 %, 115 %, 130 % y 150 %, con el valor entre los dos.
- Cada botón mide al menos 44 px, tiene su nombre («Texto más pequeño», «Texto más grande») y se usa con el teclado. El
  valor es una región `role="status"`: un lector de pantalla dice «Tamaño del texto: 115 %» con cada cambio.
- En el primer y en el último tamaño, el botón que ya no sirve queda con `aria-disabled`, no con `disabled`: así no pierde
  el foco quien llegó hasta ahí con el teclado.
- El producto no puede quitarlos: no hay atributo para eso, como con la manija de ADR-0117.

### 2. Solo crece el texto

- El tema define `--_text` (1 por defecto) y cada tamaño de letra se multiplica por ese valor. Los espacios, los íconos y
  los botones conservan su medida, así que entra más texto que con el zoom.
- La multiplicación se hace sobre la hoja de estilos completa de cada elemento, al definirlo (`scaledText`, en
  `TasukeElement.finalizeStyles`). Un estilo nuevo crece sin que nadie lo recuerde, y una prueba falla si alguno se escapa.
- Se suma al tamaño de letra del navegador y al zoom, no los reemplaza. Nunca baja del 100 %, así que los campos siguen en
  16 px o más (ADR-0107, punto 13).

### 3. El navegador lo recuerda

- Se guarda en `localStorage` como `tasuke.widget.text-size`. Es un solo valor para todos los productos de un mismo sitio,
  a diferencia del tamaño del panel: depende de quien lee, no de lo que lee.
- Un valor que no es uno de los cuatro se ignora. Si el navegador niega el almacenamiento, el tamaño dura lo que dure la
  página.
- El widget y la academia de una misma página cambian juntos. Se avisan con un evento interno en `window`
  (`tasuke-internal-text-size`), que no es parte del contrato con el producto.
- No viaja a la API y no sigue al cliente entre dispositivos.

### 4. Dónde están

- **En el panel**, un botón «Aa» en la cabecera, junto a «Cerrar», abre y cierra los dos botones debajo. Está en el mismo
  lugar en todas las vistas. Los dos botones a la vista no caben junto a «Volver», el logotipo, el título y «Cerrar» en
  380 px.
- **En la academia** están siempre a la vista, arriba a la derecha de cada página, también en un artículo y en un examen,
  donde no se ve el menú. En el portal van en el menú de los tres puntos ([ADR-0186](0186-portal-sin-columna-lateral.md)).
- Los elementos sueltos (`<tasuke-new-ticket>`, `<tasuke-my-tickets>`, `<tasuke-ticket-thread>`) usan el tamaño elegido y
  no muestran los botones.
- **La marca cede el lugar al texto.** El logotipo se achica entero junto a un título largo. Cuando el panel es angosto
  para su letra, deja de verse en las vistas internas y queda en el inicio. Con la letra más grande en el teléfono más
  angosto, «Volver» queda en la flecha y conserva su nombre para quien escucha.
- Los umbrales que dependen de la letra se miden en `em` en las container queries: ahí `em` es la letra del contenedor,
  que ya incluye el tamaño elegido.

## Alternativas consideradas

- **`zoom` de CSS sobre el widget.** Es una línea, pero agranda también los espacios y los íconos: en 380 px deja menos
  texto a la vista, que es lo contrario de lo que se busca.
- **Escribir el factor en cada tamaño de letra.** Son más de 150, y el próximo que se agregue sin él no crecería.
- **Un control deslizante.** Más difícil de usar con poca precisión en la mano, y obliga a probar cada valor intermedio.
- **Los botones solo al leer un artículo.** Quien necesita la letra más grande también la necesita para escribir su
  consulta y leer la respuesta.

## Consecuencias

- Parts nuevos: `text-size-button` en `<tasuke-launcher>`, y `text-size`, `text-size-smaller`, `text-size-value` y
  `text-size-larger` en `<tasuke-launcher>` y `<tasuke-academy>`.
- La academia empieza una fila más abajo.
- La API y los productos no cambian: el widget se sirve siempre en su última versión.
- Las páginas públicas (encuesta, formulario de datos, certificado y estado del servicio) quedan afuera: las dibuja la
  API. Cuando existan las páginas públicas de artículos (ADR-0170, etapa 4), se evaluará llevar ahí el mismo control.
- Las fotos de revisión se pueden sacar todas con otro tamaño (`WIDGET_SHOTS_TEXT=150`).
