# ADR-0151: Disparador «Solicitud interna abierta», condición «Producto de la solicitud» y descripción de cada disparador

- Estado: Aceptada
- Implementación: Completa
- Decidida por: el dueño del producto. El 2026-12-15 pidió un disparador para cuando, desde un ticket, se abre una
  solicitud interna a otro producto, para poder etiquetar el ticket de origen (por ejemplo, «Tecnología» cuando se le pide
  algo al producto TI). También pidió que cada opción de «¿Cuándo se ejecuta?» explique qué significa, y dejó el formato a
  criterio de diseño. La condición (§2), que el disparador no admita el aviso al cliente (§3), la prueba (§4) y el formato
  de las descripciones (§6) son decisiones técnicas de la implementación, con el modelo de
  [ADR-0149](0149-disparador-derivacion-a-un-equipo.md).
- Fecha: 2026-12-15
- Modifica: [ADR-0085](0085-automatizaciones-de-tickets.md) §1 (disparadores), §2 (condiciones) y §10 (API y panel)
- Relacionada con: [ADR-0110](0110-solicitudes-internas-a-otro-producto.md) (solicitudes internas),
  [ADR-0148](0148-prueba-e-historial-de-las-automatizaciones.md) §4 (probar con un ticket),
  [ADR-0149](0149-disparador-derivacion-a-un-equipo.md) (el mismo modelo para las derivaciones)

## Contexto
Una solicitud interna (ADR-0110) abre un ticket nuevo en otro producto, por ejemplo TI, y deja el ticket de origen en su
producto. En el producto TI la regla «Se crea un ticket» con la condición «Canal» es «Solicitud interna» ya puede actuar
sobre el ticket nuevo. Pero en el producto de origen no corre ninguna regla: abrir una solicitud no cambia el estado, ni el
asignado, ni nada que un disparador mire. Por eso no se puede etiquetar el ticket de origen cuando se le pide algo a TI.

Además, el editor nombra cada disparador con pocas palabras («Se crea una derivación», «Se deriva a un equipo») y no dice
cuándo corre cada uno. La diferencia entre disparadores parecidos solo está en la documentación.

## Decisión

### 1. Disparador por evento «Solicitud interna abierta»
Corre en el producto del ticket de origen cada vez que, desde ese ticket, se abre una solicitud interna a otro producto
(`ticketing.internal-request-opened`). La regla actúa sobre el **ticket de origen**, no sobre el ticket nuevo del otro
producto: ese ya tiene «Se crea un ticket» en su producto.

Corre una vez por solicitud: si desde el mismo ticket se abren dos solicitudes, corre dos veces. Una acción que agrega una
etiqueta que el ticket ya tiene no cambia nada.

### 2. Condición «Producto de la solicitud»
- Compara el producto al que se abrió la solicitud que disparó la regla: «es» o «no es» un producto de la organización.
- Solo se puede usar con el disparador «Solicitud interna abierta». En otra regla, guardarla da 422
  `INVALID_AUTOMATION_RULE` con `field: conditions`.
- El producto se valida al guardar: uno que no existe en la organización, o que es el producto de la regla (una solicitud
  siempre va a otro producto, ADR-0110), da 422 `INVALID_AUTOMATION_RULE` con `field: conditions`.

### 3. Sin aviso al cliente
Una regla con «Solicitud interna abierta» no puede enviar un aviso al cliente: guardarla da 422
`INVALID_AUTOMATION_RULE` con `field: actions`. Que se abrió una solicitud interna, y a qué producto, es un dato interno
(regla de oro 1): un aviso que sale solo en ese momento se lo diría al cliente. Las notas internas, los avisos a agentes y
el resto de las acciones se pueden usar.

### 4. Probar la regla
«Probar con un ticket» supone que el evento acaba de ocurrir (ADR-0148 §4). Para este disparador también hay que saber a
qué producto se abrió la solicitud: la prueba acepta `internalRequestProductId` y el panel muestra «Solicitud a» con los
productos de la organización. Sin un producto, la condición «Producto de la solicitud» no se cumple, ni con «es» ni con
«no es».

### 5. API y panel
- El disparador es `{ "type": "EVENT", "event": "INTERNAL_REQUEST_OPENED" }` y la condición es
  `{ "field": "INTERNAL_REQUEST_PRODUCT", "operator": "IS" | "IS_NOT", "value": "<productId>" }`.
- La prueba acepta `internalRequestProductId` (opcional).
- En el panel el disparador se llama «Se abre una solicitud interna», en el grupo «Otro producto», y la condición
  «Producto de la solicitud». La condición aparece en la lista solo con ese disparador, y la acción «Enviar aviso al
  cliente» no aparece con él.

### 6. Cada disparador explica qué significa
En las dos listas de «¿Cuándo se ejecuta?» (al crear una regla y en el paso «Cuando» del editor), cada opción muestra
debajo de su nombre una línea que dice cuándo corre. Es un subtítulo siempre visible, no un tooltip: un tooltip depende del
mouse, no se ve en pantallas táctiles y hay que abrirlo opción por opción para comparar. El subtítulo va en el color de texto
secundario, queda asociado a su opción para los lectores de pantalla (`aria-describedby`) y sale de claves i18n en español y
en inglés.

## Consecuencias
- Hay que agregar campos al contrato público. Los clientes que no los usan no cambian; los que validan las reglas contra
  la versión anterior tienen que aceptar el disparador y la condición nuevos.
- No hay migración: las reglas guardadas no cambian.
- La lista de disparadores es más alta. A cambio, la diferencia entre disparadores parecidos se ve al elegir.
