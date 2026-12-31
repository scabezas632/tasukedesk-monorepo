# ADR-0185: Tasu por categoría de empresa

- Estado: Aceptada (2026-12-30)
- Implementación: Completa (2026-12-30), con dos categorías: General y Construcción
- Fecha: 2026-12-30
- Decidido por el dueño del producto, 2026-12-30:
  - Cada versión de Tasu tiene una versión para cada categoría, «de acuerdo a la categoría, por ejemplo, la de at-work, en vez de un
    pc tenga un plano en construcción o algo así».
  - Se empieza con Construcción, y las imágenes que ya había quedan en «General».
  - Se elige en «Marca»: «Cada organización o producto elige su Tasu, General si no elige nada. Se ve en el widget y la academia de
    sus clientes, y el panel usa el de la organización.»
- Modifica a: [ADR-0163](0163-marca-y-paginas-publicas.md) (§1: la marca tiene una opción más)
- Relacionada con: [ADR-0107](0107-rediseno-del-widget-marca-propia-con-ritmo-de-caso.md) (la capa de marca del widget),
  [ADR-0113](0113-distribuir-el-widget-desde-la-api.md) (los archivos que sirve la API) y
  [ADR-0184](0184-galeria-de-imagenes-de-los-cursos-por-categorias.md) (las mismas categorías, en las imágenes de los cursos)

**En resumen:** en «Marca» se elige cómo va vestido Tasu, la mascota. Hoy hay dos opciones, General y Construcción; las demás se
agregan cuando estén sus imágenes.

## Contexto

Tasu aparece cuando no hay nada que mostrar o algo falla: en el widget, en la academia y en el panel. Es igual para todas las
empresas. Una versión con casco y herramientas de obra le habla mejor al cliente de una constructora.

Cada categoría son siete imágenes, una por pose. El widget lleva las suyas dentro de su archivo, que cada página del producto
descarga: sumar ahí las de una categoría agrega unos 60 KB para todos, también para quien no la usa.

## Decisión

### 1. Una opción de la marca

- La marca de la organización y la de un producto tienen una opción más, **la categoría de Tasu** (`tasuCategory`): `general` o
  `construction`.
- **Se hereda como el resto de la marca:** la del producto, si no la de la organización, si no General. Un producto puede elegir
  General aunque su organización use otra. Un grupo de productos no tiene marca, así que usa la de la organización.
- **Ninguna superficie la reemplaza.** La página «Widget» sigue decidiendo si Tasu se muestra, no cuál.
- Los datos que ya existen no cambian: quien no elige nada ve al Tasu de siempre.

### 2. Dónde se ve

- En el widget y en la academia, también en su portal, donde ya aparecía Tasu.
- Las páginas públicas que dibuja la API (la encuesta, el formulario, el certificado y la de estado) no muestran a Tasu. Por eso no
  reciben esta opción.

### 3. El panel usa el de la organización

- El equipo ve al Tasu de la organización en todo el panel, sin importar el producto abierto. Llega con `GET /v1/me`, y cambia en
  el momento en que se guarda «Marca».
- Antes de iniciar sesión el panel no sabe de qué organización es la persona. Muestra el último que vio ese navegador, y General si
  es la primera vez.

### 4. Las imágenes las sirve la API

- El widget lleva dentro solo las de General. Las de otra categoría las pide a la API, en
  `GET /v1/widget/tasu/:category/:file`, que es pública como el archivo del widget.
- **Si una imagen no llega, se ve la de General.** Pasa, por ejemplo, cuando la política de seguridad de la página no permite
  imágenes de la API, o cuando el widget es de una versión que no conoce la categoría.
- Las categorías son de Tasuke. No se suben imágenes propias.

## Cómo se agrega una categoría

1. Guardar las siete imágenes en `docs/brand/`, como `tasu-<pose>-<categoría>.png`.
2. Correr `python3 tools/brand/tasu-copies.py <categoría>`, que escribe las copias del panel y del widget y dice sus tamaños.
3. Sumar su nombre al contrato (`tasuCategorySchema`) y a la API (`TasuCategory`), y regenerar el SDK.
4. En el panel, sumar sus tamaños en `utils/tasu.ts` y su nombre en los dos idiomas. Las pruebas avisan si falta un archivo.
5. Escribir lo que dice en el panel, en los dos idiomas ([ADR-0190](0190-frases-de-tasu-por-categoria.md)).

## Consecuencias

- El contrato de `/v1` solo agrega: el campo en la marca y en la apariencia que lee el widget, la categoría en `GET /v1/me` y la
  ruta de las imágenes.
- Una página que ya permite los logos de la API en su `img-src` no cambia nada.
- La imagen de Docker de la API trae las imágenes de cada categoría junto a los archivos del widget.

## Alternativas

- **Llevar todas las categorías dentro del widget.** El botón de ayuda pesaría más en cada página, para mostrar siempre una sola.
- **Que la organización suba su propia mascota.** Son siete poses que tienen que verse bien juntas, y habría que revisarlas. Quien no
  quiera a Tasu ya puede ocultarlo.
- **Deducir la categoría del rubro de la empresa.** Tasuke no lo sabe, y equivocarse se nota.

## Fuera de alcance

Las otras siete categorías de ADR-0184, que esperan sus imágenes, y ofrecer a Tasu en la galería de imágenes de los cursos.
