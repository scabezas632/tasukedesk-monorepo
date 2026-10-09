import { actorSummary } from './actor-ref.js';
import type { DomainContext } from './domain-context.js';
import type { DomainEvent } from './domain-event.js';

export interface AggregateRef {
  readonly type: string;
  readonly id: string;
  readonly productId: string | null;
}

/** Uniform event construction: id, time, tenant, actor and correlation always come from the context. */
export function eventOf(
  type: string,
  aggregate: AggregateRef,
  payload: Record<string, unknown>,
  ctx: DomainContext,
  schemaVersion = 1,
): DomainEvent {
  return {
    id: ctx.nextId(),
    type,
    occurredAt: ctx.now,
    tenantId: ctx.tenantId,
    aggregateType: aggregate.type,
    aggregateId: aggregate.id,
    productId: aggregate.productId,
    schemaVersion,
    actor: actorSummary(ctx.actor),
    correlationId: ctx.correlationId,
    causationId: ctx.causationId,
    payload,
  };
}
