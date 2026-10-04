# ADR-0031: Perfiles de instalación liviano y estándar

- Estado: Propuesta
- Relacionada con: [ADR-0006](0006-scheduler-en-mongo.md) (el scheduler en Mongo se mantiene); [ADR-0007](0007-rabbitmq.md) y [ADR-0021](0021-outbox-y-auditoria-desde-la-fase-1.md) (despachador en proceso frente a RabbitMQ); [ADR-0022](0022-entorno-local-y-ci.md) (Compose, imagen y CI)
- Fecha: 2026-10-04

## Contexto
El peso de la instalación decide la adopción en self-hosted. Muchos self-hosters prefieren
Vaultwarden (un contenedor, menos de 50 MB) al servidor oficial de Bitwarden (varios
contenedores, 2–4 GB), y Zammad pide 4–8 GB por Elasticsearch mientras FreeScout corre en
hosting compartido. Tasuke usa RabbitMQ (ADR-0007) y un scheduler en Mongo (ADR-0006).

## Decisión propuesta
- Dos perfiles con el mismo código:
  - **Liviano:** una imagen de Tasuke y MongoDB como replica set de un nodo. El relay del
    outbox entrega los eventos a consumidores en proceso mediante un adaptador del puerto
    de mensajería, con las mismas garantías de idempotencia.
  - **Estándar:** agrega RabbitMQ (ADR-0007). Recomendado para producción con volumen y
    para el despliegue interno.
- Una sola imagen con roles (`api`, `scheduler`, `worker`) elegidos por variable de entorno.
- Búsqueda detrás de un puerto: índices de texto de Mongo por defecto y adaptador opcional
  a un motor dedicado.

## Consecuencias
Dos adaptadores de mensajería que deben pasar los mismos tests de contrato. En el perfil
liviano hay menos aislamiento de fallas y menor throughput. ADR-0007 sigue vigente para el
perfil estándar.

## Alternativas consideradas
Solo RabbitMQ (instalación más pesada); BullMQ/Redis para el perfil liviano (agrega un
componente, descartado en ADR-0007); Elasticsearch obligatorio (el problema de Zammad).
