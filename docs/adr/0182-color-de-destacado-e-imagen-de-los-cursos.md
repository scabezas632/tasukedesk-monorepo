# ADR-0182: Color de destacado e imagen de los cursos en el portal de la academia

- Estado: Aceptada (2026-12-29)
- Implementación: Completa (2026-12-29, etapas 1 y 2)
- Fecha: 2026-12-29
- Decidido por el dueño del producto, 2026-12-29:
  - El color de destacado es opcional y va en «Marca».
  - La imagen de un curso se elige de una galería o se sube.
  - Un curso sin imagen elegida usa un «dibujo automático, lo generas tu (claude)». Se leyó así: Claude dibuja la galería
    dentro del proyecto, y Tasuke le asigna a cada curso uno de esos dibujos. No se genera una imagen con IA por cada curso.
  - Aceptó el ADR completo ese mismo día, con esa lectura.
- Modifica a: [ADR-0163](0163-marca-y-paginas-publicas.md) (§1: un color más en la marca),
  [ADR-0170](0170-academia-para-clientes.md) (§5: lo que tiene un curso) y
  [ADR-0176](0176-portal-de-la-academia.md) (§3: cómo se ve el portal)
- Modificada por: [ADR-0184](0184-galeria-de-imagenes-de-los-cursos-por-categorias.md) (§3: más dibujos, por categorías y en dos variantes)
- Relacionada con: [ADR-0119](0119-contraste-del-widget-como-recomendacion.md) (avisos de contraste) y
  [ADR-0177](0177-cursos-secciones-y-rutas-de-cursos.md) (rutas)

**En resumen:** la marca puede tener un color más, que en el portal señala dónde seguir, y cada curso tiene una imagen sin que
nadie esté obligado a buscarla.

## Contexto

El portal usa el color del encabezado, la tinta y el blanco. Ya separa sus secciones, pero quedan dos cosas sin resolver:

- **Nada distingue lo que sigue.** El botón de continuar, el avance y el paso actual son blancos sobre el color de la marca.
- **Las tarjetas de los cursos son solo texto,** y con siete u ocho cuesta reconocer uno de un vistazo.

## Decisión

### 1. Color de destacado

- Es una opción más de «Marca», para el tema claro y el oscuro, en la organización y en cada producto. Se hereda como los
  demás colores (ADR-0163 §3).
- **Es opcional.** Sin él, el portal se ve como hoy.
- Se usa en el botón que continúa el curso, la barra de avance de la portada, la marca del paso actual y el dibujo de la
  bienvenida. **Nunca es el color de un texto.**
- Lo que se escribe encima no se elige: es la tinta o el blanco, el que mejor se lea.
- «Marca» avisa si se distingue poco del fondo del encabezado (menos de 3:1) o si el texto de encima se lee mal (menos de
  4,5:1). Es una recomendación, como en los demás colores.
- Por ahora lo usa solo el portal. El widget, la academia dentro de un producto y las demás páginas públicas lo ignoran.

### 2. Imagen de un curso

| Origen | Cómo es |
|---|---|
| Dibujo automático | Lo que tiene un curso si nadie elige otra cosa. Depende solo del curso: no cambia al editarlo ni al crear otros |
| Galería | Se elige uno de los dibujos de Tasuke |
| Subida | JPG, PNG o WebP de hasta 5 MB, con los controles y el almacén de las imágenes de un artículo. Se recorta a 16:9 |

- **Es una por curso,** la misma en todos los idiomas, así que conviene que no tenga texto. Es decorativa: el título está al
  lado, y un lector de pantalla no la anuncia.
- Se elige en el curso, en Dojo, con una vista previa de la tarjeta. «Volver al dibujo automático» quita la elegida.
- Se cambia con el mismo permiso que el resto del curso y se ve al guardar, como su título.
- Una imagen subida que ya nadie usa se borra a los siete días.
- **Se ve en el portal:** en «Cursos», en los cursos que se ofrecen en el inicio y al terminar otro, y en las paradas de una
  ruta. Si una imagen subida no carga, queda el dibujo automático.

### 3. La galería

- Empieza con **doce dibujos** de temas que sirven a cualquier empresa: equipo, documento, cálculo, calendario, teléfono,
  gráfico, compra, factura, entrega, seguridad, configuración y conversación.
- Son vectores propios, dibujados por Claude y guardados en el repositorio: sin licencias de terceros ni pedidos a otro sitio.
- **Cada uno trae sus colores,** los mismos en el tema claro y el oscuro. No toman los de la marca, porque el portal volvería
  a verse de un solo color.
- El dibujo automático sale siempre de estos doce. Los que se agreguen después solo se eligen a mano: así ningún curso cambia
  de dibujo con una versión nueva.
- Viajan en el archivo de la academia, no en el del botón de ayuda.

## Etapas

1. Color de destacado: marca, avisos, vista previa y portal.
2. Imagen de los cursos: galería y dibujo automático, y después la subida.

## Consecuencias

- Los cursos que ya existen tienen imagen desde el primer día, sin migrar datos ni pedirle nada a nadie.
- La API agrega campos opcionales a la marca y a los cursos. Nada de lo que existe cambia.
- Con más de doce cursos los dibujos se repiten, y antes también puede pasar. Se resuelve eligiendo otro.
- Un producto que hereda un destacado y no lo quiere tiene que elegir otro color; no hay un «ninguno».

## Alternativas

- **Usar el color de acento.** En muchas marcas es el mismo del encabezado, y no se vería sobre él.
- **Generar cada imagen con IA.** Agrega un servicio externo, un costo por curso y resultados que alguien tendría que revisar.
- **Usar la portada del primer video.** No todos los cursos tienen uno, y cambiaría al reordenar los artículos.
- **Dejar sin imagen los cursos sin elegir.** Las tarjetas quedarían disparejas.

## Fuera de alcance

Imágenes propias para las rutas o los temas, imágenes distintas por idioma, y usar el destacado en el widget o en las demás
páginas públicas.
