# ADR-0093: Pizarra del flujo en un modal, con nodos libres y posiciones guardadas en el producto

- Estado: Aceptada (ampliada por [ADR-0094](0094-anclajes-y-forma-de-las-flechas-de-la-pizarra.md): anclajes y forma de las flechas)
- Implementación: Completa
- Fecha: 2026-10-29
- Aceptada: 2026-10-29 (dueño del producto, tras probar la primera versión de la pizarra)
- Modifica: [ADR-0088](0088-editor-visual-del-flujo-estilo-pizarra.md) (§1 alcance UX, §2 representación, §3 layout, §4 interacción, §6 implementación)
- Relacionada con: [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (la categoría de un estado no cambia nunca),
  [ADR-0017](0017-roles-y-permisos.md) (PRODUCT_ADMIN edita el flujo), [ADR-0038](0038-lectura-de-la-configuracion-para-los-miembros-de-un-producto.md) (lectura de la configuración)

## Contexto
La primera versión de la pizarra (ADR-0088) quedó como una vista alternable con la lista, con una columna fija por
`StatusCategory` y posiciones calculadas. Al probarla, el dueño del producto pidió:

- abrir la pizarra en un **modal** desde el listado, en lugar de un selector de vista;
- que los estados **no dependan de columnas por categoría**, sino que se ubiquen libremente;
- configurar desde el **panel lateral** tanto la categoría de un estado como el origen y destino de una transición.

La ADR-0027 fija que **la categoría de un estado no cambia nunca** (regla de oro 5: tickets, SLA, analytics y
automatizaciones trabajan por categoría; la regla de oro 6 depende de ella). Esta ADR no la debilita.

## Decisión

1. **Modal:** el editor en lista sigue siendo la página `/product/workflow` y la vía accesible. Un botón «Abrir pizarra»
   en esa página abre la pizarra en un modal a pantalla completa; se cierra y se vuelve a la lista con el mismo borrador.
   Desaparece el selector Lista/Pizarra de la ADR-0088 §1.
2. **Nodos libres:** un nodo por estado activo (más los archivados de los que aún sale una arista en el borrador,
   igual que hoy), con el color de su categoría, **sin columnas**. Cada administrador puede arrastrar los nodos.
3. **Posiciones guardadas en el producto:** la posición de cada nodo es un dato de presentación del producto, **separado
   de las versiones del flujo**. Se guarda al soltar el nodo, sin publicar y sin crear versión; la comparten todos los
   administradores y dispositivos. Si dos administradores mueven el mismo nodo, gana el último (sin control de
   concurrencia: es presentación). Un estado sin posición guardada (nuevo, o anterior a esta ADR) se ubica con un
   auto-layout determinista que sigue las transiciones; las posiciones de estados que ya no existen se ignoran al leer.
   Tickets, SLA, analytics y automatizaciones no leen este dato.
4. **Panel lateral, modo estado:** al seleccionar un nodo, el panel muestra su categoría **sin permitir editarla**
   (ADR-0027) y permite renombrarlo o archivarlo con las mismas reglas y errores que el catálogo. La pizarra permite
   **crear un estado nuevo**; solo al crearlo se elige su categoría. Estas acciones son del catálogo: se aplican al
   momento, como en su pantalla, no esperan a publicar el flujo.
5. **Panel lateral, modo transición:** al seleccionar o crear una flecha, el panel permite elegir **el estado de origen y
   el de destino**, además de las condiciones y validadores (mismo formulario compartido con el diálogo de la lista).
   Arrastrar de un nodo a otro sigue siendo un atajo que precarga ambos. Las validaciones son las del borrador:
   toda arista hacia `SOLVED` lleva `NO_OPEN_ESCALATIONS` (regla de oro 6).
6. **API:** las posiciones se leen con el flujo del producto y se escriben **de a un nodo** (así dos administradores
   que mueven nodos distintos no se pisan). Escribe solo un PRODUCT_ADMIN del producto (ADR-0017); lee quien puede
   leer el flujo (ADR-0038). Solo se aceptan ids de estados del catálogo del producto y coordenadas finitas dentro de un
   rango acotado. No emite eventos de dominio ni entra en la auditoría del ticket: no cambia el comportamiento.
   Persistencia en una colección propia del contexto `products`, un documento por producto; colección nueva, sin
   migración de datos existentes.

## Alternativas consideradas

| Alternativa | Comentario |
|-------------|------------|
| Cambiar la categoría de un estado existente desde el panel | Viola ADR-0027 y la regla de oro 5; descartada |
| «Cambiar categoría» = archivar y crear otro estado | Respeta la invariante pero confunde; descartada por el dueño del producto |
| Posiciones solo en el navegador | Cada administrador ve un mapa distinto |
| Posiciones dentro de la versión del flujo | Mover un nodo obligaría a publicar una versión nueva y ensuciaría el historial |
| Auto-layout por transiciones sin arrastre | Más simple, pero el dueño del producto prefirió acomodar el mapa a mano |

## Consecuencias
- Cambio en `products` (dominio, aplicación, persistencia, HTTP), OpenAPI, SDK regenerado y BFF del panel.
- El componente de la pizarra pasa a un modal, sin columnas, con nodos arrastrables y un panel lateral con dos modos.
- La documentación del flujo ([05](../05-flujos.md)) explica la lista, la pizarra en modal y que las acciones del
  catálogo desde la pizarra se aplican al momento.
