# ADR-0152: Una página «Formulario» más clara: campos en una línea, temas en árbol y el correo en el tema elegido

- Estado: Aceptada (2026-12-15)
- Implementación: Completa
- Decidida por: el dueño del producto. El 2026-12-15 pidió revisar la página para que «sea más clara para el usuario y no
  se sienta tan abrumado». Revisó una maqueta con la página de hoy al lado de la propuesta y la aceptó. Sobre el correo:
  objetó un ícono que marcara los temas cuyos campos «no se piden» por correo («¿por qué mostrar un ícono de correo cuando
  no se piden?») y también un ⚠, porque «quizás ese tema no es necesario pedirlo por correo». Eligió que el correo se
  muestre solo en el tema elegido (§7). También pidió que nada quede entre el encabezado de las columnas y la lista (§8).
- Fecha: 2026-12-15
- Modifica: [ADR-0118](0118-campos-personalizados-del-ticket.md) §9 (cómo se muestran los temas, los campos, las reglas,
  el contexto y los avisos) y [ADR-0145](0145-pedir-por-correo-los-campos-que-faltan.md) §4 (dónde se muestra la sugerencia)
- Relacionada con: [ADR-0042](0042-temas-jerarquicos.md) (temas jerárquicos), [ADR-0120](0120-catalogo-de-campos-de-la-organizacion.md)
  (campos de la organización), [ADR-0143](0143-campo-de-archivo-en-el-formulario.md) (campo de archivo)

## Contexto

La página «Formulario» (ADR-0118 §9) reúne en una sola pantalla los temas, los campos, sus reglas por tema, el contexto,
los archivados, los avisos y la vista previa del widget. Cada una de esas partes se sumó con un ADR distinto, y la página
se volvió difícil de leer:

- Cada campo ocupa unas seis líneas: el nombre, la clave, hasta cinco frases (tipo, condición, qué campos controla, si se
  pide por correo, si se está unificando) y, con un tema elegido, tres opciones de regla con su frase, de dónde viene la
  regla y «Volver a heredar». Con doce campos son unas setenta líneas antes de llegar a «Contexto».
- Hay frases que se repiten en todas las filas: «Se pide por correo si es obligatorio y falta» en cada campo, y la frase
  de la regla repite lo que ya dice la ayuda.
- Encima de la tabla se apilan el aviso de límite, un aviso por cada subtema sugerido, el de la cuota de archivos y la
  sugerencia de correo. Empujan la lista hacia abajo y quedan lejos del campo que los causa.
- Campos, contexto, archivados y vista previa tienen el mismo peso, aunque el contexto ni siquiera lo ve el cliente.
- Cada tema ocupa dos o tres líneas («Visibles: 3 · Obligatorios: 1» y, a veces, «Sin automatización que los pida por
  correo»). El árbol está siempre abierto, «Sin tema» parece un tema más y no se ve en qué temas se fijó una regla propia
  sin abrir cada uno. Con el teclado, cada tema es una parada de Tab.

## Decisión

La página sigue reuniendo lo mismo, con la misma vista previa, pero muestra primero lo que se decide y deja el detalle a
un clic. Las reglas de cada campo, la herencia entre temas, las condiciones y la API no cambian.

### 1. Cada campo en una línea, con el detalle desplegable

- La fila muestra el nombre y etiquetas cortas: el tipo («Lista», «Lista del producto», «Lista sugerida», «Texto»,
  «Número», «Archivo»...), «Organización» si viene del catálogo de la organización (ADR-0120), «Controla N campos» o
  «Condicional» si participa de una condición (ADR-0118 §5) y «1 aviso» si tiene un aviso de subtema (§3).
- Un botón al principio de la fila despliega el detalle, que conserva todo lo que ADR-0118 §9 pide decir con palabras: la
  frase de qué hace el cliente con el campo, la condición que lo cambia, qué campos controla, si se pide por correo
  (ADR-0145 §4), si se está unificando con un campo de la organización, el aviso de subtema y la clave para el código.
- «Editar» queda en la fila. El menú «⋯» conserva «Subir», «Bajar», «Pasar a la organización» y «Archivar» (o «Dejar
  de usar» para un campo de la organización).

### 2. La regla como un control de tres opciones, con su origen debajo

- Con un tema elegido, la regla se elige con un control segmentado: «Oculto», «Opcional», «Obligatorio».
- Debajo, una línea dice de dónde viene la regla, con una marca que no depende solo del color: «Propia de este tema» con
  «Volver a heredar», «Heredada de «tema»» o «Por defecto».
- La frase de la regla elegida («Aparece; el cliente no puede enviar sin completarlo») ya no se muestra en cada fila: queda
  enlazada al control para los lectores de pantalla y en la ayuda «¿Qué significa cada regla?», que explica las tres
  reglas y la herencia.
- En «Formulario base» (§6) el control muestra la regla por defecto y no se puede cambiar: se cambia al editar el campo,
  como hasta ahora.

### 3. Una sola franja de avisos

- Los avisos que piden revisar algo (el de subtema de ADR-0118 §1, el de límite de campos y el de cuota de archivos de
  ADR-0143) van en una franja plegada, «N avisos sobre este formulario», que se abre con «Ver».
- El aviso de subtema dice «Ver el campo», que abre el detalle del campo que lo causa.
- La sugerencia de correo no es un aviso y no va en esta franja (§7).

### 4. Formulario, Contexto y Archivados en pestañas

Los campos del formulario, los de contexto (ADR-0118 §8) y los archivados van en tres pestañas con su cantidad. Cada
pestaña conserva lo que hoy muestra su sección. La vista previa queda fuera de las pestañas y «Agregar campo» sigue siendo
la acción de la página, disponible en las tres.

### 5. «Agregar campo» con sus dos formas

El botón «Agregar campo» crea un campo nuevo, y su flecha ofrece «Campo nuevo» y «De la organización» (ADR-0120), en lugar
de dos botones.

### 6. Los temas en un árbol plegable

- Cada tema ocupa una línea: el nombre y el resumen «visibles / obligatorios» que pide ADR-0118 §9, alineado a la derecha
  con su leyenda una sola vez arriba de la lista.
- Un punto marca los temas que fijan alguna regla propia, con su texto para los lectores de pantalla y la leyenda «Tiene
  reglas propias».
- Los temas con subtemas se pliegan y muestran cuántos tienen. Al abrir la página queda abierta la rama del tema elegido;
  elegir un tema abre su rama.
- La búsqueda filtra por nombre sin distinguir tildes ni mayúsculas, conserva los temas superiores de cada resultado y
  abre sus ramas.
- «Sin tema» pasa a llamarse «Formulario base», fijo arriba y separado: es el formulario antes de elegir un tema y lo que
  heredan todos los temas.
- El árbol se recorre con el teclado como un árbol (`role="tree"`): una sola parada de Tab, flechas para moverse y para
  abrir o cerrar una rama, Inicio y Fin.
- La ruta del tema elegido («Errores de la app › Inicio de sesión») encabeza la columna de la regla y la vista previa.

### 7. El correo, solo en el tema elegido (modifica ADR-0145 §4)

ADR-0145 §4 define la sugerencia como «una línea informativa, no una alerta», que un producto puede ignorar. Por eso no se
marca en el árbol ni en la franja de avisos: si un tema no necesita pedir datos por correo, no queda nada señalado.

Cuando el producto recibe correo y el tema elegido tiene campos obligatorios que se pueden pedir por correo, arriba de la
lista aparece una línea en tono neutro:

| Situación | Qué dice | Qué ofrece |
|---|---|---|
| Una regla encendida que alcanza al tema ya pide los campos que faltan | «Si falta un campo obligatorio, se pide por correo con «nombre de la regla».» | «Ver regla» |
| Ninguna regla los pide | La sugerencia de ADR-0145 §4, con su texto de hoy para cada caso | La acción de la tabla de ADR-0145 §4: «Crear automatización» o «Editar «nombre de la regla»» |

Sin campos obligatorios para pedir, en «Formulario base» o si el producto no recibe correo, no aparece ninguna línea. Lo
demás de ADR-0145 §4 sigue igual: la regla se abre armada y sin guardar, y la ve quien administra los dos.

### 8. El orden de la pestaña «Formulario»

1. La cantidad de campos activos, «¿Qué significa cada regla?» y «Agregar campo».
2. La franja de avisos (§3).
3. Las líneas del tema elegido: la del correo (§7) o la nota de «Formulario base».
4. El encabezado de las columnas, pegado a la lista.
5. La lista de campos.

## Consecuencias

- La lista de doce campos pasa de unas setenta líneas a unas veinticinco, y el árbol de temas de dos o tres líneas por
  tema a una.
- Lo que ADR-0118 §9 pide decir con palabras sigue en la página, pero en el detalle de cada campo y en la ayuda, no en
  cada fila. Quien lee el detalle de un campo hace un clic más.
- Los temas que no piden datos por correo dejan de estar señalados. Para verlos hay que recorrer los temas, lo que
  corresponde a una sugerencia que se puede ignorar.
- La pantalla «Temas» sigue mostrando las reglas solo lectura, con su enlace a esta página.

## Alternativas consideradas

- **Elegir el tema con un desplegable arriba de la lista.** Da más ancho a los campos, pero se pierde la vista general de
  los temas y cambiar de tema cuesta dos clics. ADR-0118 §9 pide el árbol con el resumen de cada tema.
- **Marcar en el árbol los temas cuyos campos no se piden por correo**, con un sobre o con ⚠. El sobre se lee al revés
  («se pide») y ⚠ presenta como problema algo que ADR-0145 §4 define como informativo.
- **Marcar en el árbol los temas cuyos campos se piden por correo.** La regla sugerida por ADR-0145 §4 es una sola para
  todos los temas: una vez creada, la marca estaría en casi todos y dejaría de informar.
