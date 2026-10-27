# ADR-0088: Editor visual del flujo (pizarra estilo Jira)

- Estado: Propuesta (revisión de producto **pendiente**; no implementar hasta aceptar)
- Fecha: 2026-10-27
- Seguimiento: idea anotada para revisar en otra sesión (2026-10-27)
- Origen: deseo de editar flujos con una **pizarra** (nodos y aristas) como en Jira Service Management, en lugar de — o además de — el editor actual por listas
- Relacionada con: [ADR-0027](0027-estados-flujo-y-temas-del-producto.md) (grafo versionado e inmutable), [ADR-0064](0064-vista-kanban-de-la-bandeja.md) (kanban operativo ≠ editor de flujo),
  [ADR-0081](0081-menu-contextual-del-ticket-en-la-bandeja.md) (transiciones desde la bandeja), [11](../11-oportunidades-y-paridad.md) (paridad JSM),
  [05](../05-flujos.md) (flujo del producto)

## Resumen
El panel **ya** publica versiones del flujo con el mismo contrato (`PublishWorkflowVersion`: aristas con condiciones y validadores, [ADR-0027](0027-estados-flujo-y-temas-del-producto.md)). Hoy el administrador lo edita con **lista y formularios** (`WorkflowEditor`: explícitamente *not a canvas*). Este ADR deja pendiente si Tasuke Desk ofrece un **editor en pizarra** (estados como nodos, transiciones como enlaces, pan/zoom, estilo diseñador de flujo de Jira) que siga guardando el mismo borrador y las mismas validaciones del cliente.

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

## Decisión propuesta (pendiente de aceptación)

1. **Alcance UX *(propuesto)*:** vista «Pizarra» en la página de flujo del producto (`/product/workflow`), alternable con la vista «Lista» actual (por defecto: mantener lista hasta validar la pizarra con usuarios).
2. **Representación:** un nodo por estado **activo** del catálogo (color o borde por `StatusCategory`); aristas etiquetadas con el nombre del estado destino o un resumen de condiciones; estados archivados solo si el borrador aún tiene una arista que sale de ellos (igual que hoy).
3. **Interacción mínima *(propuesto)*:** crear arista arrastrando de un nodo a otro abre el mismo `WorkflowStepDialog`; editar o borrar arista desde el enlace; pan y zoom; sin edición libre del catálogo desde la pizarra (los estados se siguen administrando en su pantalla).
4. **Fuera de alcance inicial:** post-acciones en aristas, swimlanes por equipo, simulación «recorrido de ticket», importar/exportar BPMN, edición colaborativa en tiempo real.
5. **Implementación *(nota técnica, no compromiso)*:** librería de grafo en el panel (evaluar dependencia vs. SVG propio); sin cambios en `products` ni en OpenAPI salvo que se añadan metadatos de layout *(opcional, no recomendado en v1: el layout no debería persistirse en el dominio)*.

## Alternativas consideradas

| Alternativa | Comentario |
|-------------|------------|
| Solo mejorar la lista actual | Menor costo; no cierra la expectativa «Jira» |
| Reemplazar la lista por la pizarra | Riesgo de accesibilidad y de flujos largos en pantallas pequeñas |
| Generar la pizarra solo en lectura (publicado) y editar en lista | Menor riesgo; mitad de la paridad visual |
| Kanban de configuración = columnas por categoría | Confunde con el kanban operativo de tickets |

## Preguntas abiertas
1. ¿La pizarra es **obligatoria** para publicar o siempre opcional junto a la lista?
2. ¿Se muestran **todas** las categorías en un solo lienzo o pestañas por categoría?
3. ¿Hace falta **mini-mapa** y auto-layout, o basta posición manual en v1?
4. ¿Los validadores y condiciones se editan solo en el diálogo (como hoy) o también en panel lateral al seleccionar una arista?

## Consecuencias si se acepta
- Nuevo componente en `apps/admin` (solo SDK); pruebas de componente para crear/editar/borrar aristas vía pizarra y para paridad de validación con `validateDraft`.
- Documentación de operación: cuándo usar lista vs. pizarra.
- Sin impacto en `ticketing` si el borrador publicado es el mismo JSON de transiciones.

## Verificación pendiente
- Sesión con un administrador que configure flujos en JSM: qué gestos y vistas considera imprescindibles frente a «nice to have».
