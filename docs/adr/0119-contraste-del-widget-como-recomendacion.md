# ADR-0119: Contraste del widget como recomendación

- Estado: Aceptada (2026-11-20)
- Implementación: Completa
- Decisiones del dueño del producto: 2026-11-20. Decidió que el contraste de los colores del widget sea una recomendación y
  no una regla que impida guardar: una empresa puede mantener los colores de su marca aunque no lleguen al umbral. Decidió
  también que el panel guarde y avise, sin un paso de confirmación.
- Fecha: 2026-11-20
- Modifica: [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (§20: el contraste se valida al guardar
  pero no se rechaza; §22: un cambio en la organización ya no se rechaza por los productos que heredan)
- Modificada por: [ADR-0163](0163-marca-y-paginas-publicas.md) (§4: los avisos salen también al guardar la marca)
- Relacionada con: [ADR-0116](0116-grupos-de-productos-en-el-widget.md) (§5: un grupo hereda la apariencia de la
  organización como un producto), [ADR-0014](0014-result-y-problem-details.md) (los errores de la API
  como Problem Details)

## Contexto

ADR-0107 §20 hace que la API rechace la apariencia del widget cuando algún par de colores resuelto no llega a 4.5:1 (texto)
o a 3:1 (borde), en cualquiera de los dos temas. La respuesta es un 422 `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` que lista
cada par con su razón, la razón exigida y el color más cercano que cumple. ADR-0107 §22 extiende la regla a la organización:
si un cambio suyo deja sin contraste a un producto (o, por ADR-0116 §5, a un grupo) que hereda, la API rechaza el cambio con
un 422 `WIDGET_APPEARANCE_BREAKS_PRODUCTS` que lista esos productos.

En la práctica, algunas empresas tienen colores de marca que no llegan al umbral y no aceptan cambiarlos. Con la regla de
hoy no pueden usar su marca en el widget: el panel no guarda nada hasta que el color cumple.

Además, desde el commit que tiñe las cartas del cliente, el widget dibuja la tinta sobre un tinte nuevo: el acento mezclado
al 30 % con la superficie (`--_customer-tint` en `packages/widget/src/theme/theme.ts`). Ese par no está entre los que se
comprueban.

## Decisión

1. **El contraste es una recomendación.** La API comprueba los mismos pares de ADR-0107 §20, con los mismos umbrales
   (4.5:1 para el texto, 3:1 para el borde) y en los dos temas, pero nunca rechaza un guardado por contraste. Lo que se
   envía se guarda.
2. **Avisos en la respuesta.** La lectura y el guardado de la apariencia del producto, del grupo y de la organización
   devuelven los pares que no llegan al umbral como avisos (`contrastWarnings`), con la misma forma que tenían en el error: tema, par, razón
   (redondeada hacia abajo a dos decimales), razón exigida, color editable del par y color sugerido, el más cercano que
   cumple. Las respuestas de subir y quitar un logotipo devuelven los mismos avisos, porque responden la misma vista. La
   lista está vacía cuando todo cumple.
3. **El panel guarda y avisa.** El panel muestra cada aviso junto a su color, en tono de advertencia y no de error, con la
   acción «Usar {value}» que aplica la sugerencia. No hay un paso de confirmación: el guardado ya ocurrió. Como la lectura
   también trae los avisos, el panel los muestra al abrir la página.
4. **La organización avisa por lo que heredan.** Un cambio en la apariencia de la organización se guarda siempre. La
   respuesta lista, además de sus propios avisos, los productos y grupos que heredan y quedan por debajo del umbral, cada
   uno con su identificador, su nombre y sus avisos (`productContrastWarnings`). La lectura de la organización trae la misma lista. Esto modifica el
   punto «Contraste sobre el resultado» de ADR-0107 §22: la comprobación sigue siendo sobre los pares resueltos, pero ya no
   rechaza el cambio.
5. **Un par más: la tinta sobre el tinte del cliente.** Se comprueba también la tinta sobre el tinte de las cartas del
   cliente (el acento al 30 % sobre la superficie), con 4.5:1 y en los dos temas, igual que la tinta sobre el tinte de
   estado (el acento al 10 %). El color editable del par es la tinta.
6. **Los dos errores dejan de existir.** La API deja de producir `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` y
   `WIDGET_APPEARANCE_BREAKS_PRODUCTS`, y el SDK deja de leerlos. Es un cambio aceptado de `/v1`: un cliente que esperaba el
   422 ahora recibe un 200 con los avisos.
7. **No cambia lo guardado.** La apariencia guardada tiene la misma forma; los avisos se calculan en cada lectura y en cada
   guardado. No hay migración.

## Alternativas consideradas

- **Mantener el rechazo con una opción para forzarlo.** Un parámetro o una confirmación «guardar de todos modos». Se
  descarta: el dueño del producto prefiere que el panel guarde y avise, sin un paso más, y una opción así es la misma
  recomendación con más fricción.
- **Avisar solo al guardar.** Se descarta: al volver a abrir la página, el administrador no vería por qué un color está
  marcado. La lectura calcula los mismos avisos.
- **Rechazar solo los casos más graves** (por ejemplo, por debajo de 3:1 en el texto). Se descarta: vuelve a imponer un
  umbral que la empresa puede no aceptar, y complica la regla.

## Consecuencias

- Una empresa puede usar los colores de su marca aunque no cumplan WCAG AA. La accesibilidad del widget en ese caso queda
  bajo su responsabilidad, igual que las propiedades que el anfitrión fija por CSS (ADR-0107 §20).
- El panel tiene que dejar de leer los dos problemas 422 y pasar a leer los avisos de la respuesta.
- La lectura de la organización pide las opciones de cada producto y grupo para calcular sus avisos, como ya hacía el
  guardado.
- El documento OpenAPI cambia: las respuestas de apariencia tienen campos nuevos y desaparecen los dos esquemas de problema.
