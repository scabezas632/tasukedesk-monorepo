import type { ActorSummary } from '../kernel/actor-ref.js';

/**
 * A persisted domain event as consumers see it. The shape is the contract between the Phase 1 in-process
 * dispatcher and the Phase 2 RabbitMQ consumers: handlers do not change when the transport does.
 */
export interface EventEnvelope<TPayload = Record<string, unknown>> {
  readonly id: string;
  readonly type: string;
  readonly schemaVersion: number;
  readonly occurredAt: Date;
  readonly aggregateType: string;
  readonly aggregateId: string;
  /** Aggregate version after the change: an ordering hint, never a gap detector. */
  readonly aggregateVersion: number;
  readonly productId: string | null;
  readonly actor: ActorSummary;
  readonly correlationId: string;
  readonly causationId: string;
  readonly payload: TPayload;
}
