# ADR-0088: Editor visual del flujo (pizarra estilo Jira)

- Estado: Aceptada (modificada por [ADR-0093](0093-pizarra-del-flujo-en-modal-con-posiciones-guardadas.md): modal, nodos libres y posiciones guardadas; y por [ADR-0099](0099-borrador-sellos-y-etiquetas-de-la-pizarra.md): las etiquetas de las flechas)
- Implementación: Completa
- Fecha: 2026-10-27
- Aceptada: 2026-10-29 (dueño del producto; preguntas abiertas resueltas en «Decisión»)
- Origen: deseo de editar flujos con una **pizarra** (nodos y aristas) como en Jira Service Management, en lugar de — o además de — el editor actual por listas
- Relacionada con: [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (grafo versionado e inmutable), [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (kanban operativo ≠ editor de flujo),
  [ADR-0081](0081-menu-contextual-del-ticket-en-la-bandeja.md) (transiciones desde la bandeja), [11](../11-oportunidades-y-paridad.md) (paridad JSM),
  [05](../05-flujos.md) (flujo del producto)

## Resumen
El panel **ya** publica versiones del flujo con el mismo contrato (`PublishWorkflowVersion`: aristas con condiciones y validadores, [ADR-0027](0027-estados-flujo-y-temas-del-producto.md)). Hoy el administrador lo edita con **lista y formularios** (`WorkflowEditor`: explícitamente *not a canvas*). Este ADR decide que Tasuke Desk ofrece, junto a la lista, un **editor en pizarra** (estados como nodos, transiciones como enlaces, pan/zoom, estilo diseñador de flujo de Jira) que siga guardando el mismo borrador y las mismas validaciones del cliente.

## Contexto

### Comportamiento actual
- **Modelo:** grafo dirigido por producto; cada publicación es una versión nueva; los tickets conservan su `workflowVersion`.
- **Panel:** por cada estado activo (agrupado por categoría fija), se listan las transiciones que salen de él; cada arista se crea o edita en un diálogo (rol mínimo, solo asignado, equipos, validadores como `NO_OPEN_ESCALATIONS`).
- **Comparación:** `WorkflowGrid` alinea dos versiones en tabla; no hay vista gráfica del grafo.
- **Operación:** el kanban de la bandeja ([ADR-0064](0064-vista-kanban-de-la-bandeja.md)) mueve **tickets** entre columnas de estado; no configura el flujo.

### Por qué podría importar
- Administradores que vienen de JSM/Zendesk esperan **ver el mapa completo** del flujo al diseñarlo.
- Flujos con muchos estados y ramas son más fáciles de revisar en un grafo que en listas anidadas.
- La paridad con JSM en «configuración por producto» ([11](../11-oportunidades-y-paridad.md)) suele incluir un diseñador visual.

### Lo que no debe romper
- **Regla de oro 6:** toda arista hacia categoría `SOLVED` sigue llevando `NO_OPEN_ESCALATIONS`; el editor visual no puede publicar sin él.
- **Versionado:** publicar sigue siendo «grafo completo + `basedOnVersion`»; la pizarra es solo otra UI sobre el mismo `WorkflowStore` / borrador.
- **Accesibilidad:** una pizarra no puede ser la única vía si deja fuera teclado y lectores de pantalla; el editor en lista puede seguir existiendo.

## Decisión

1. **Alcance UX:** vista «Pizarra» en la página de flujo del producto (`/product/workflow`), alternable con la vista «Lista» actual. La pizarra es **opcional** y nunca obligatoria para publicar; la página abre en «Lista», que sigue siendo la vía accesible con teclado y lector de pantalla.
2. **Representación:** **un solo lienzo** con todos los estados **activos** del catálogo, en **una columna por `StatusCategory`** en su orden fijo y con el color de la categoría; aristas etiquetadas con el nombre del estado destino o un resumen de condiciones (desde [ADR-0099](0099-borrador-sellos-y-etiquetas-de-la-pizarra.md) §2, solo con las condiciones: una flecha sin condición no lleva etiqueta); estados archivados solo si el borrador aún tiene una arista que sale de ellos (igual que hoy).
3. **Layout:** **automático y determinista** (columna por categoría, fila por el orden del estado en el catálogo); los nodos no se arrastran y la posición no se guarda en ninguna parte. Pan y zoom para moverse. Sin mini-mapa en v1.
4. **Interacción:** crear una arista arrastrando de un nodo a otro; al seleccionar una arista (o al crearla) se abre un **panel lateral** junto al lienzo con el mismo formulario de condiciones y validadores que `WorkflowStepDialog` (un único formulario compartido por el diálogo de la lista y el panel, con las mismas validaciones del borrador); borrar la arista desde ese panel. Sin edición del catálogo desde la pizarra (los estados se siguen administrando en su pantalla).
5. **Fuera de alcance inicial:** post-acciones en aristas, swimlanes por equipo, simulación «recorrido de ticket», importar/exportar BPMN, edición colaborativa en tiempo real, mini-mapa, posición manual de nodos.
6. **Implementación:** SVG propio en `apps/admin`, sin librería de grafos: con el layout fijo, una librería solo aportaría pan/zoom y el arrastre para conectar, y no compensa una dependencia nueva. Sin cambios en `products`, en OpenAPI ni en el SDK: la pizarra edita el mismo borrador que la lista.

## Alternativas consideradas

| Alternativa | Comentario |
|-------------|------------|
| Solo mejorar la lista actual | Menor costo; no cierra la expectativa «Jira» |
| Reemplazar la lista por la pizarra | Riesgo de accesibilidad y de flujos largos en pantallas pequeñas |
| Generar la pizarra solo en lectura (publicado) y editar en lista | Menor riesgo; mitad de la paridad visual |
| Kanban de configuración = columnas por categoría | Confunde con el kanban operativo de tickets |

## Preguntas resueltas al aceptar (2026-10-29)
1. ¿Obligatoria u opcional? — Opcional junto a la lista; la página abre en «Lista» (Decisión §1).
2. ¿Un lienzo o pestañas por categoría? — Un solo lienzo, una columna por categoría (§2).
3. ¿Mini-mapa y auto-layout, o posición manual? — Auto-layout sin mini-mapa ni posición manual (§3).
4. ¿Diálogo o panel lateral? — Panel lateral en la pizarra, con el formulario compartido con el diálogo (§4).

## Consecuencias
- Nuevo componente en `apps/admin` (solo SDK); pruebas de componente para crear/editar/borrar aristas vía pizarra y para paridad de validación con `validateDraft`.
- Documentación de operación: cuándo usar lista vs. pizarra.
- Sin impacto en `ticketing` si el borrador publicado es el mismo JSON de transiciones.

## Verificación pendiente
- Sesión con un administrador que configure flujos en JSM (sigue pendiente; no bloquea v1): qué gestos y vistas considera imprescindibles frente a «nice to have».
