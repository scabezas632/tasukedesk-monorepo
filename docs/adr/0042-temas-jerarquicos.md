# ADR-0042: Temas jerárquicos (hasta tres niveles)

- Estado: Aceptada (modifica la sección «Temas» de ADR-0027)
- Implementación: Completa
- Modificada por: [ADR-0063](0063-tema-prioridad-y-asignado-para-los-agentes-del-producto.md) (`ChangeTicketTopic` es de todo agente con un rol en el producto)
- Fecha: 2026-10-09

## Contexto

Los temas (`Topic`) son hoy una lista plana por producto (ADR-0027, docs/03). El negocio necesita
categorizar con subniveles, por ejemplo «Aplicación Mobile → Problema de Login», para que las
estadísticas (Fase 4) muestren qué problemas se repiten y en qué servicio, sumando cada subtema en su
tema padre.

Evidencia sobre la profundidad (investigación del 2026-10-09, fuentes en el anexo):

- Freshdesk y Freshservice limitan los campos dependientes a tres niveles; BMC Helix usa tres niveles
  por eje; Zendesk admite muchos niveles, pero su propia receta de reportes y su campo interno usan tres.
- Jira y ServiceNow traen dos niveles de serie; el pedido de Jira de «tres o más niveles» en listas en
  cascada (JRACLOUD-7936) está abierto desde 2005 con 680 votos y pide tres o cuatro, no profundidad
  ilimitada.
- La encuesta de HDI (457 organizaciones) muestra que el 92 % usa al menos un segundo nivel, que un
  tercio de los agentes no categoriza como se espera y que el problema es sobre todo de definición y
  mantenimiento; practicantes de ServiceNow describen el costo de árboles profundos.
- No hay evidencia cuantitativa de que más niveles aumenten los errores de categorización; la cifra de
  ITIL que se cita no pudo verificarse. La guía es práctica convergente del rubro, no un resultado
  experimental.

En Tasuke el producto ya es una dimensión aparte, así que «Producto → Servicio → Problema» da tres
niveles de contexto con dos niveles de tema.

## Decisión

### Profundidad
- Un tema puede tener un tema padre del mismo producto. La profundidad máxima es **tres niveles**
  (`MAX_TOPIC_DEPTH = 3`, constante de la plataforma, no configurable por producto).
- La recomendación documentada, y la que la interfaz sugiere, es **dos niveles**: servicio y problema.
  El tercer nivel existe para productos que necesitan un área intermedia.

### Modelo: un árbol de temas por producto
- Los temas de un producto pasan a ser un único agregado `TopicTree` (un documento por producto), igual
  que el catálogo de estados (ADR-0027). Un producto tiene decenas o pocos cientos de temas, así que
  leerlo y escribirlo completo es aceptable.
- Motivo: las reglas nuevas cruzan temas (profundidad, ciclos al mover, nombres entre hermanos,
  archivar un padre). Con un agregado por tema, dos movimientos concurrentes («A bajo B» y «B bajo A»)
  podrían crear un ciclo, porque una transacción no detecta conflictos sobre documentos solo leídos. Un
  documento por árbol hace que esas reglas se validen y se guarden juntas, con control de versión.
- El id de cada tema no cambia: los tickets siguen guardando solo `topicId`.

### Reglas del árbol
- **Nombre único entre hermanos activos** (mismo padre), sin distinguir mayúsculas ni formas Unicode.
  Reemplaza la regla actual de nombre único en todo el producto: «Acceso» puede existir bajo
  «Aplicación Mobile» y bajo «Portal Web».
- **Mover un tema** (cambiar su padre) mueve su subárbol; se rechaza si crea un ciclo o si alguna hoja
  del subárbol quedaría a más de tres niveles.
- **Archivar** un tema con hijos activos se rechaza (`TOPIC_HAS_ACTIVE_CHILDREN`, 409): quien
  administra archiva o mueve primero los hijos, y ve el impacto. Restaurar un tema exige que su padre
  esté activo.
- Un ticket puede tener **cualquier tema** del árbol, no solo una hoja: «Aplicación Mobile» sin
  subtema es válido cuando el agente todavía no sabe más. La interfaz invita a elegir el más
  específico. Exigir hoja queda para una regla futura por producto, si hace falta.

### Casos de uso y API (`/v1` solo crece)
- `CreateTopic` acepta `parentTopicId` opcional; nuevo `MoveTopic`; `RenameTopic`, `ArchiveTopic` y
  `RestoreTopic` aplican las reglas del árbol.
- Se implementa `ChangeTicketTopic` (ya especificado en docs/04): miembros del equipo dueño, auditado
  con ids, evento `ticketing.ticket-topic-changed` con ids desde/hacia.
- La lectura de temas devuelve `parentTopicId` y `depth`. El filtro de tickets por tema suma un
  parámetro nuevo, `topicScope=subtree`, para incluir los subtemas; sin él, el filtro conserva su
  significado actual (solo ese tema).
- Eventos y auditoría llevan ids, nunca nombres (regla de oro 7).

### Panel
- Selectores encadenados (hasta tres) para elegir el tema del ticket; el ticket muestra la ruta
  completa («Aplicación Mobile › Problema de Login»).
- Configuración de temas como árbol con mover, archivar y la recomendación de dos niveles visible.
- Filtro de bandeja por tema con opción de incluir subtemas.

### Estadísticas (Fase 4)
- Los conteos por tema se agregan por ancestro: «Aplicación Mobile» suma sus subtemas. Se calculan
  sobre el árbol vigente: mover un tema cambia a qué padre suman sus tickets, también los históricos.

## Consecuencias
- La regla de nombre único pasa de «por producto» a «entre hermanos»; el índice único parcial sobre los
  temas activos deja de existir (la unicidad la valida el agregado).
- No hay datos de producción: los temas actuales pasan a ser raíces de su árbol sin migración.
- Los reportes por nivel quedan acotados a tres columnas.
- Los campos personalizados dependientes (estilo Zendesk o Jira) siguen fuera de alcance; este árbol
  cubre su caso más común (servicio → problema). Se evaluarán en un ADR propio.

## Alternativas consideradas
- **Exactamente dos niveles:** lo más simple, pero repite el reclamo de JRACLOUD-7936 cuando un producto
  necesita un nivel intermedio.
- **Profundidad configurable por producto o ilimitada (estilo Zendesk):** estadísticas no comparables
  entre productos, reportes por nivel costosos y árboles que nadie mantiene.
- **Un agregado por tema con `parentTopicId`:** mantiene la persistencia actual, pero no garantiza
  ausencia de ciclos ni la regla de hermanos ante escrituras concurrentes.
- **Solo hojas seleccionables:** obliga a inventar un subtema «Otro» cuando el agente no sabe más,
  justamente lo que ensucia las estadísticas.

## Anexo: fuentes (consultadas el 2026-10-09)
- Freshservice, campos dependientes de tres niveles:
  https://support.freshservice.com/en/support/solutions/articles/193550-using-dependent-fields-with-tickets-problems-changes-and-releases
- Zendesk, listas anidadas y su receta de reportes:
  https://support.zendesk.com/hc/en-us/articles/4408829395738-Organizing-drop-down-field-values-into-nested-lists ·
  https://support.zendesk.com/hc/en-us/articles/4408846701082-Explore-recipe-Reporting-on-nested-drop-down-fields
- Jira, listas en cascada de dos niveles y pedido de tres o más:
  https://support.atlassian.com/jira/kb/jira-data-center-how-to-create-dependent-cascading-lists-in-jira/ ·
  https://jira.atlassian.com/browse/JRACLOUD-7936
- ServiceNow, categoría y subcategoría; hilo sobre el costo de un tercer nivel:
  https://servicenow.com/docs/bundle/zurich-it-service-management/page/product/incident-management/concept/incident-management-process.html ·
  https://www.servicenow.com/community/itsm-forum/incident-management-three-tier-categorization/td-p/627757
- BMC Helix, categorización en tres niveles:
  https://docs.helixops.ai/bin/Service-Management/IT-Service-Management/BMC-Helix-ITSM-Service-Desk/servicedesk262/Getting-started/Key-concepts/Overview-of-categorization/
- HDI, encuesta sobre categorización de tickets: https://www.thinkhdi.com/library/supportworld/2012/ticket-categorization
- ManageEngine, guía de tres niveles: https://www.manageengine.com/uk/academy/incident-management-processes.html
