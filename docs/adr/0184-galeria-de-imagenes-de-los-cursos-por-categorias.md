# ADR-0184: Galería de imágenes de los cursos por categorías, con dos variantes de color

- Estado: Aceptada (2026-12-29)
- Implementación: Completa (2026-12-30)
- Fecha: 2026-12-29
- Decidido por el dueño del producto, 2026-12-29:
  - Imágenes para los cursos «añadiendo categorias, construccion, salud, educacion, transporte, etc. 12 imagenes de cada una con 2
    variantes de color».
  - Son ocho categorías nuevas: Construcción, Salud, Educación, Transporte, Comercio, Industria, Tecnología y Finanzas. Las doce que
    ya había quedan en «General», y ningún curso cambia de imagen.
- Modifica a: [ADR-0182](0182-color-de-destacado-e-imagen-de-los-cursos.md) (§3: la galería)

**En resumen:** la galería pasa de 12 dibujos a 108, en nueve categorías, y cada dibujo se puede elegir en dos juegos de colores.

## Contexto

Los doce dibujos de ADR-0182 sirven a cualquier empresa, y por eso no dicen mucho de ninguna. Una academia de una constructora no
tiene cómo mostrar una grúa sin subir una imagen propia. Con más de doce cursos, además, los dibujos se repiten.

## Decisión

### 1. Categorías

- Son nueve, con doce dibujos cada una: **General** (los de ADR-0182), Construcción, Salud, Educación, Transporte, Comercio,
  Industria, Tecnología y Finanzas.
- **La categoría solo ordena la galería.** El curso guarda el nombre del dibujo, no su categoría, y el cliente no la ve.
- El nombre de un dibujo lleva el de su categoría (`CONSTRUCTION_CRANE`) y no cambia nunca, porque queda guardado en los cursos.

### 2. Dos variantes de color

- Cada dibujo viene en dos juegos de colores: uno con fondo oscuro y otro con fondo claro. Es el mismo dibujo.
- Dentro de una categoría, dos dibujos nunca comparten el color de fondo en la misma variante, para que los cursos se distingan.
- **La primera variante de los doce originales es la que ya tenían.** La segunda es la que se agrega: clara si la original es
  oscura, y al revés.
- Como en ADR-0182, los colores son del dibujo, no de la marca, y son los mismos en el tema claro y el oscuro.

### 3. Cómo se elige

- En el curso, en Dojo, «Cambiar imagen» muestra una categoría a la vez. Abre en la del dibujo que el curso tiene, o en «General».
- Cada dibujo muestra sus dos variantes juntas, bajo un solo nombre. Se elige la que se ve, sin un paso aparte para el color.

### 4. Lo que no cambia

- **El dibujo automático sale de los mismos doce de antes,** en su primera variante. Ningún curso cambia de imagen con esta versión.
- La API agrega un campo opcional, `variant`. Quien no lo manda elige la primera, y un curso guardado sin él se lee igual que antes:
  no hay que migrar datos.
- Los dibujos son vectores propios, guardados en el repositorio. Viajan en el archivo de la academia, no en el del botón de ayuda.

## Consecuencias

- Una academia de un rubro puede vestir sus cursos sin buscar ni subir imágenes.
- El archivo de la academia pesa más, porque lleva los 108 dibujos: pasa de 200 a 213 KB comprimido.
- Agregar un dibujo o una categoría pide una versión nueva de Tasuke.
- En los dibujos de salud la cruz nunca es roja sobre blanco: ese emblema está protegido y su uso está reservado.

## Alternativas

- **Que el curso guarde la categoría.** No le sirve a nadie después de elegir, y habría que mantenerla de acuerdo con el dibujo.
- **Un botón para cambiar el color de toda la galería.** Muestra la mitad de las imágenes a la vez y obliga a ir y volver para comparar.
- **Repartir los dibujos nuevos entre los cursos sin imagen.** Cambiaría la imagen de cursos que ya están publicados.
- **Que cada producto diga su rubro y vea solo esa categoría.** Es una opción más que configurar, y un producto puede tener cursos de
  varios temas.
