import type { DomainEvent } from '../kernel/domain-event.js';

/**
 * Records events that changed NO aggregate (a person was let in by the token exchange, a vouched-for identity was refused): the facts the audit trail keeps (ADR-0021) but
 * that no aggregate saves. Every other event is recorded by the aggregate that changed, in the same transaction. The payload is validated against the contract of its type
 * before anything is written, so an event with personal data in it can never be persisted; it joins the unit of work it is called in. Application port, implemented over the
 * outbox (`AggregateWriter`).
 */
export interface EventRecorder {
  record(events: readonly DomainEvent[]): Promise<void>;
}
