import type { ActorSummary } from './actor-ref.js';

/**
 * A fact that happened to an aggregate. Recorded by the aggregate, persisted to the outbox in the same
 * transaction as the aggregate (ADR-0021) and delivered at least once.
 *
 * The payload carries ids and facts only: never customer e-mail, phone or message bodies (golden rule 7).
 */
export interface DomainEvent<TPayload = Record<string, unknown>> {
  /** UUIDv7 from the id generator, also the idempotency key of every consumer. */
  readonly id: string;
  /** `<context>.<event-in-kebab>`, for example `ticketing.reply-delivered`. Never renamed once released. */
  readonly type: string;
  /** From the Clock, through the DomainContext. */
  readonly occurredAt: Date;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly productId: string | null;
  /** Bump on a breaking payload change; consumers upcast (outbox-inbox, schema evolution). */
  readonly schemaVersion: number;
  readonly actor: ActorSummary;
  readonly correlationId: string;
  readonly causationId: string;
  readonly payload: TPayload;
}
