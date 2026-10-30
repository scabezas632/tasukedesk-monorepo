# ADR-0018: Cola de triage y numeración de tickets

- Estado: Aceptada
- Implementación: Completa
- Modificada por: [ADR-0030](0030-workspace-multi-tenant.md) (prefijo, numeración y triage por organización),
  [ADR-0048](0048-canal-de-correo.md) (el número no va en el asunto de las respuestas por correo),
  [ADR-0050](0050-acuse-de-recibo-configurable.md) (no se envía acuse de recibo durante el triage),
  [ADR-0051](0051-triage-para-todos-los-agentes.md) (quién atiende triage: cualquier agente con equipo)
- Fecha: 2026-10-03

## Contexto
Faltaba fijar cómo se identifica un ticket (el modelo mencionaba un número legible sin definir su
formato ni su alcance) y qué pasa con las solicitudes cuyo producto no se puede determinar. El
ingreso normal siempre resuelve el producto (clave del widget, API key, casilla de correo), así que
la cola de triage solo debe cubrir casos límite. ADR-0017 dejó abierto quién atiende esa cola
(punto débil 3); este ADR lo resuelve sin modificarlo.

## Decisión

### Identificadores
Cada ticket tiene dos identificadores:
- **Id interno:** UUIDv7 (RFC 9562) generado en el dominio por `IdGenerator`. Se guarda como `_id`
  de Mongo en BSON UUID (binario, subtipo 4), nunca como texto. Se usa en rutas de la API,
  referencias entre agregados y eventos. ULID deja de usarse.
- **Número humano:** `{PREFIJO}-{secuencia}` (ej. `IBU-1042`). Es inmutable una vez asignado y lo
  usan las personas: búsqueda, asunto del correo, hilo de Slack y conversaciones con el cliente.
  > Modificado por [ADR-0048](0048-canal-de-correo.md): el asunto de las respuestas por correo es el del
  > cliente, sin el número; el número viaja en el `Message-ID`, en un `Reply-To` con subdirección y al pie.
  La API permite consultar un ticket por número.

### Prefijo y secuencia
- El prefijo de producto tiene de 2 a 5 letras mayúsculas, se define al crear el producto, es único
  e inmutable. `TRI` está reservado y no puede asignarse a un producto.
- La secuencia sale de la colección `counters` con `findOneAndUpdate` + `$inc` por prefijo.
- **Los saltos en la secuencia son esperables y aceptables:** el contador no se revierte si la
  transacción del ticket aborta. El número es una referencia, no una secuencia contable; no debe
  reportarse como error.

### Triage
- Solo entra a triage lo que no tiene producto resoluble: un correo a una dirección que no
  corresponde a ningún producto, o dirigido a varias casillas de producto a la vez (ambiguo). Las
  solicitudes de widget o API sin producto resoluble se rechazan, nunca pasan por triage.
- Un ticket en triage no tiene producto, flujo ni estado de producto: usa el estado de sistema fijo
  `PENDING_TRIAGE`, fuera de cualquier flujo, con categoría `NEW`.
- Su número usa el prefijo reservado `TRI` (ej. `TRI-57`) y **lo conserva para siempre** tras
  clasificarse: un número que el cliente ya vio no cambia.
- El caso de uso `TriageTicket` asigna el producto y el equipo mesa de ayuda dueño (`ownerTeamId`,
  el equipo de nivel 1 del producto, ADR-0025). El ticket pasa
  al estado `NEW` por defecto de ese producto y a la versión vigente de su flujo, y emite
  `TicketTriaged`. El SLA del producto corre desde la creación del ticket: el tiempo en triage
  cuenta contra el SLA.
- Quién atiende triage: un ajuste de plataforma `triageTeamId` apunta a un equipo mesa de ayuda. Sus
  miembros (con al menos `AGENT` en el producto de ese equipo) ven y clasifican los tickets de
  triage. `PLATFORM_ADMIN` configura el ajuste pero no lee contenido sin ser miembro (ADR-0017). Los
  agentes de otros productos no ven la cola.
  > Modificado por [ADR-0051](0051-triage-para-todos-los-agentes.md): no hay equipo de triage ni ajuste
  > `triageTeamId`; atiende triage cualquier agente activo de la organización que pertenece al menos a un equipo.
- Un ticket en triage no admite respuesta pública hasta clasificarse (exige la mesa de ayuda del
  producto dueño, regla de oro 1). El equipo de triage puede agregar notas internas.
- Aclaración (SP-9, 2026-10-12): `TriageTicket` acepta cualquier producto que recibe tickets, es
  idempotente para el mismo producto y rechaza una versión del ticket distinta de la leída. Quien
  atiende triage también descarta (ADR-0024); volver a triage un ticket descartado desde ahí queda
  pendiente.
- **Fase 2, Slack:** los tickets de triage se anuncian en un canal de triage configurable (ajuste
  de plataforma); al clasificar, rigen las reglas de notificación del producto y el hilo se mueve
  o enlaza.
- **Fase 2, correo:** el acuse de recibo al cliente puede enviarse durante el triage, con el número
  `TRI-`.
  > Modificado por [ADR-0050](0050-acuse-de-recibo-configurable.md): no se envía acuse durante el
  > triage; un ticket sin producto no tiene plantilla ni idioma.

## Consecuencias
- Hay un identificador estable para máquinas y otro legible para personas; el id nunca se muestra
  y el número nunca se usa como referencia entre agregados.
- Un ticket de un producto puede llevar un número `TRI-` de por vida; la búsqueda por número debe
  aceptar ese prefijo y el índice único de número es global.
- Un ticket en triage no tiene `productId`: los índices que empiezan por `productId` no lo cubren y
  la cola necesita su propio índice. Los eventos ya admiten `productId` nulo.
- Un correo de cualquier remitente a una dirección sin mapear crea un ticket de triage, lo que
  expone la cola a correo no deseado.
- El tiempo de triage consume SLA sin que el producto pueda alertar todavía: la cola debe
  vigilarse (antigüedad del ticket más viejo) y el equipo de triage debe responder rápido.
- Los miembros del equipo de triage pueden clasificar hacia cualquier producto sin ser miembros de
  él; tras clasificar pierden el acceso salvo que pertenezcan a su equipo.

## Alternativas consideradas
- **ULID o UUIDv7 como texto:** más legible en la base, pero el doble de espacio y de índice que el
  binario; el UUID binario es el estándar de Mongo y ordena por tiempo igual que el texto.
- **Número único global sin prefijo (`#1042`):** más simple, pero no dice a qué producto pertenece
  y revela el volumen total de la plataforma.
- **Renumerar al clasificar (`TRI-57` pasa a `IBU-1043`):** número coherente con el producto, pero
  rompe referencias que el cliente ya tiene (correo, conversaciones).
- **Rechazar todo lo que no tenga producto:** evita la cola, pero perdería correos legítimos
  enviados a una dirección mal mapeada.
- **Secuencia sin saltos (incrementar dentro de la transacción del ticket):** serializa la creación
  de tickets por prefijo y cuesta throughput; no compensa en un número que es solo una referencia.
- **Que `PLATFORM_ADMIN` atienda triage:** contradice el mínimo privilegio de ADR-0017.
