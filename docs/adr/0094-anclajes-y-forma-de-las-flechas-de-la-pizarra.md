# ADR-0094: Anclajes y forma de las flechas de la pizarra del flujo

- Estado: Aceptada
- Implementación: Completa
- Fecha: 2026-10-29
- Aceptada: 2026-10-29 (dueño del producto, tras probar la pizarra en modal)
- Modifica: [ADR-0093](0093-pizarra-del-flujo-en-modal-con-posiciones-guardadas.md) (§3 y §6: el layout del producto guarda también el estilo de cada flecha)

## Contexto
Con los nodos libres de la ADR-0093, las flechas salen y llegan siempre por el punto que calcula la pizarra. Con varias
transiciones entre estados cercanos se superponen y el mapa cuesta de ordenar. El dueño del producto pidió elegir por
qué punto de un estado sale o llega cada flecha, elegir si cada flecha es curva o recta, y que una flecha nueva se vea
en el lienzo mientras se completa el panel lateral.

## Decisión

1. **Anclajes:** cada estado tiene **12 puntos de anclaje**, tres por lado (arriba, derecha, abajo, izquierda; al inicio,
   centro y final del lado). Cada extremo de una flecha (origen y destino) puede fijarse a un anclaje **arrastrando ese
   extremo** hasta otro punto del mismo estado. Un extremo sin anclaje fijado usa el automático: el lado que mira hacia
   el otro estado, repartiendo las flechas que comparten un lado.
2. **Forma:** cada flecha es **curva** (por defecto) o **recta**; se elige en el panel lateral de la transición.
   - *Nota 2026-10-29:* tras probar la pizarra, el dueño del producto pidió que «recta» sea un **conector ortogonal**:
     solo tramos horizontales y verticales, con quiebres de 90° donde hagan falta (como los conectores en codo de Jira o
     draw.io), no un único segmento en diagonal. Sale perpendicular al lado de su anclaje con un tramo corto, entra
     perpendicular al lado del destino (la punta de la flecha apunta hacia el estado) y usa la menor cantidad de quiebres:
     un solo tramo si los extremos se enfrentan en línea, una L, o una Z o una U en los demás casos; nunca atraviesa sus dos
     estados y rodea a otro estado cuando una de esas formas simples lo permite. El valor guardado sigue siendo `straight`,
     sin cambios en la API.
3. **Guardado:** anclajes y forma son presentación, igual que las posiciones (ADR-0093 §3): se guardan en el layout del
   producto, separados de las versiones del flujo, al soltar el extremo o al cambiar la forma, sin publicar; los
   comparten todos los administradores y gana la última escritura. Se identifican por el par **estado de origen →
   estado de destino** (un borrador no admite dos transiciones con el mismo par). El estilo de un par que ya no existe en
   el flujo se ignora al leer; si la transición vuelve a existir, recupera su estilo. Se escribe **de a una flecha**.
   Mismos permisos que las posiciones: escribe un PRODUCT_ADMIN del producto (ADR-0017), lee quien puede leer el flujo
   (ADR-0038). Solo se aceptan ids de estados del catálogo del producto y valores de la lista cerrada de anclajes y
   formas; sin eventos de dominio ni auditoría.
4. **Flecha nueva visible:** mientras el panel lateral crea una transición, la pizarra dibuja esa flecha provisoria
   (con estilo de borrador) entre el origen y el destino elegidos, y la actualiza si cambian; desaparece si se cancela.
   Recién al guardar el panel entra al borrador del flujo, como hoy.

## Alternativas consideradas

| Alternativa | Comentario |
|-------------|------------|
| Anclajes solo automáticos | No se guarda nada, pero el dueño del producto quiere ordenar las flechas a mano |
| Un interruptor curva/recta para toda la pizarra | Más simple, pero no permite mezclar formas |
| Estilo dentro de la versión del flujo | Obligaría a publicar para ordenar flechas, igual que con las posiciones (ADR-0093) |

## Consecuencias
- `products`: el layout suma un mapa de estilos por par de estados, con su caso de uso y su ruta; OpenAPI y SDK
  regenerados; documento existente ampliado, sin migración de datos.
- Panel: anclajes visibles al seleccionar una flecha, arrastre de extremos, selector de forma en el panel lateral y
  flecha provisoria durante la creación.
