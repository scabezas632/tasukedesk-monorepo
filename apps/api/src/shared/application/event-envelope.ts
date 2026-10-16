import type { ActorSummary } from '../kernel/actor-ref.js';
import type { TenantId } from '../kernel/tenant-id.js';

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
  /** The tenant the event happened in (ADR-0030). Metadata of the envelope, never part of a payload contract: the dispatcher runs every handler inside it. */
  readonly tenantId: TenantId;
  readonly productId: string | null;
  readonly actor: ActorSummary;
  readonly correlationId: string;
  readonly causationId: string;
  readonly payload: TPayload;
  /**
   * D32: the number of this event in the thread of each ticket it concerns (ticket id → number, from 1, no gaps), given in the transaction that recorded it.
   * Only on the events a ticket's thread tells (`TICKET_THREAD_EVENT_TYPES`); metadata of the envelope, never part of a payload contract.
   */
  readonly ticketSequence?: Readonly<Record<string, number>>;
}
