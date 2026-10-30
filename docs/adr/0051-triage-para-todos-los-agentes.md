# ADR-0051: Triage para todos los agentes de la organización

- Estado: Aceptada (2026-10-12)
- Implementación: Completa
- Decidida por: el usuario (decisión de producto del 2026-10-12)
- Modifica: [ADR-0018](0018-triage-y-numeracion.md) («Quién atiende triage»)
- Relacionada con: [ADR-0017](0017-roles-y-permisos.md) (roles), [ADR-0024](0024-descarte-de-tickets.md) (descarte),
  [ADR-0030](0030-workspace-multi-tenant.md) (§4 roles y §5 triage por organización),
  [ADR-0048](0048-canal-de-correo.md) (casilla por defecto)
- Fecha: 2026-10-12

## Contexto
ADR-0018 dejó la cola de triage a un equipo mesa de ayuda elegido en un ajuste (`triageTeamId`), por organización según
ADR-0030 §5. En el piloto, el triage cubre el correo de la casilla por defecto y el dirigido a varios productos
(ADR-0048 §3). Exigir un equipo elegido agrega una configuración que, si falta, deja tickets que nadie ve, y en las
organizaciones chicas cualquier agente puede reconocer a qué producto va un correo.

## Decisión
- No hay equipo de triage ni ajuste `triageTeamId`. Atiende triage **cualquier agente activo de la organización que
  pertenece al menos a un equipo**, de cualquier producto y nivel. Puede listar y leer los tickets en triage, agregar
  notas internas, descartarlos (ADR-0024) y clasificarlos hacia cualquier producto que recibe tickets (`TriageTicket`).
- Un agente sin membresía de equipo no ve tickets (ADR-0017), tampoco los de triage.
- No existe una vía propia del administrador de la organización: atiende triage solo como agente. Quien crea un producto
  queda como `PRODUCT_ADMIN` y miembro de su mesa de ayuda (ADR-0030 §4), así que el administrador de una organización
  de una sola persona es un agente que trabaja triage.
- La regla vive en la política de acceso de ticketing (regla de oro 9); las membresías salen de Tasuke Desk, nunca de un
  token.
- Lo demás de ADR-0018 no cambia: estado `PENDING_TRIAGE`, número `TRI-` para siempre, sin respuesta pública hasta
  clasificar, SLA desde la creación.

## Consecuencias
- No hay configuración que olvidar: la cola siempre tiene quién la vea.
- Más personas leen contenido de clientes sin producto asignado. Es aceptable porque son agentes de la misma
  organización, y los datos mínimos se mantienen (la cola no muestra la dirección del cliente).
- Quien clasifica un ticket deja de verlo si no pertenece a la mesa de ayuda del producto.
- La cola no tiene dueño: conviene vigilar la antigüedad del ticket más viejo, como ya pedía ADR-0018.

## Alternativas consideradas
- **Equipo de triage elegido por el administrador (ADR-0018 por organización):** control más fino, pero agrega una
  configuración obligatoria y deja la cola sin dueño mientras falta.
- **Solo el administrador de la organización:** contradice ADR-0017 (la marca no da acceso a tickets).
- **Solo las mesas de ayuda:** excluye a especialistas que también reconocen el producto, sin una ventaja clara.
