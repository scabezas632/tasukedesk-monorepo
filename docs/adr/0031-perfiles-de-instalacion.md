# ADR-0031: Perfiles de instalación liviano y estándar

- Estado: Aceptada (2026-10-09; reemplaza la propuesta del 2026-10-04)
- Implementación: Parcial (solo existe el perfil liviano: faltan RabbitMQ, ver ADR-0007, los roles
  api/worker/scheduler de la imagen y el Compose de producción con ambos perfiles)
- Modifica: [ADR-0007](0007-rabbitmq.md) (RabbitMQ pasa a ser del perfil estándar),
  [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (el despachador en proceso deja de ser transitorio),
  [ADR-0022](0022-entorno-local-y-ci.md) (Compose de producción e imagen de la aplicación)
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (el scheduler en Mongo se mantiene),
  [ADR-0030](0030-workspace-multi-tenant.md) (la versión alojada multi-organización usa el perfil estándar)
- Resuelve: conflictos C4 y C5 de [11](../11-oportunidades-y-paridad.md)
- Fecha: 2026-10-09

## Contexto
El peso de la instalación decide la adopción en self-hosted. Muchos self-hosters prefieren Vaultwarden (un
contenedor, menos de 50 MB) al servidor oficial de Bitwarden (varios contenedores, 2–4 GB), y Zammad pide 4–8 GB por
Elasticsearch mientras FreeScout corre en hosting compartido. Tasuke usa RabbitMQ (ADR-0007), un scheduler en Mongo
(ADR-0006) y ya tiene un despachador de eventos en proceso (ADR-0021), pensado como transitorio. El Compose del
repositorio es solo de desarrollo y no existe una imagen de la aplicación (C5).

## Decisión

### 1. Dos perfiles con el mismo código
- **Liviano:** una imagen de Tasuke y MongoDB como replica set de un nodo. El relay del outbox entrega los eventos a
  los consumidores en proceso mediante un adaptador del puerto de mensajería. Es un adaptador soportado, no
  transitorio. Pensado para instalaciones propias chicas.
- **Estándar:** agrega RabbitMQ (ADR-0007: colas quorum, confirmación del publicador, cola de mensajes muertos por
  consumidor). Es el de la versión alojada multi-organización y el de producción con volumen.
- Las garantías no cambian entre perfiles: el outbox es la fuente de verdad, la entrega es al menos una vez y los
  consumidores son idempotentes. Los dos adaptadores pasan los mismos tests de contrato. En el liviano, los
  reintentos y la cuarentena de mensajes que siempre fallan se guardan en Mongo.
- Cambiar de perfil es configuración: como el outbox es la fuente de verdad, no se pierden eventos.

### 2. Empaquetado
- Una sola imagen de la API con roles elegidos por variable de entorno: `api` (HTTP), `worker` (relay del outbox y
  consumidores) y `scheduler` (tareas programadas). En el perfil liviano un contenedor corre los tres; en el estándar
  cada rol corre aparte y escala por separado.
- El panel (Nuxt y su BFF) tiene su propia imagen: es un consumidor externo más (ADR-0016).
- Un Compose de producción, separado del de desarrollo de ADR-0022, con un perfil por modo, como instalación de
  referencia (`docker compose up`). El CI verifica los dos perfiles.

### 3. Búsqueda detrás de un puerto
- Por defecto, índices de texto de MongoDB: no agregan piezas y funcionan en los dos perfiles.
- Adaptador opcional a un motor dedicado (por ejemplo Meilisearch, OpenSearch o Atlas Search) para búsqueda
  tolerante a errores de tipeo, mejor relevancia y volumen. La versión alojada usa un motor dedicado; cuál se decide
  junto con la búsqueda de historial.
- Nunca se exige un motor dedicado.

## Consecuencias
- Dos adaptadores de mensajería que mantener, con los mismos tests de contrato.
- En el perfil liviano hay menos aislamiento de fallas (un consumidor lento comparte el proceso con la API) y menos
  throughput; aceptable para instalaciones chicas.
- Se agregan la imagen con roles, el Compose de producción y una matriz de CI por perfil.

## Alternativas consideradas
- **Solo RabbitMQ:** instalación más pesada para quien recién empieza.
- **BullMQ/Redis para el perfil liviano:** agrega un componente; descartado en ADR-0007.
- **Una imagen por rol:** imágenes más chicas, pero tres artefactos que versionar sin ganancia real.
- **Motor de búsqueda obligatorio:** el problema de Zammad.
