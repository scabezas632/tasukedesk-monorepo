import type { DomainEvent } from '../kernel/domain-event.js';

/** The longest dedupe key a recording takes (the scheduler's limit for its own keys). */
export const MAX_EVENT_DEDUPE_KEY_LENGTH = 200;

export interface RecordOptions {
  /**
   * ADR-0075: the identity of the fact, for a caller that may record it again (a scheduled task that is retried builds the event anew, with a new id). The
   * first recording under the key, in the tenant of the event, is written; every later one is a quiet no-op, kept as long as the outbox keeps the row (it
   * keeps every row, ADR-0021). Only for exactly one event; 1 to `MAX_EVENT_DEDUPE_KEY_LENGTH` characters. Absent, every call records its events.
   */
  readonly dedupeKey?: string;
}

/** A bug in the caller, never input: refused before anything is written. */
export function assertRecordOptions(events: readonly DomainEvent[], options: RecordOptions | undefined): void {
  const key = options?.dedupeKey;
  if (key === undefined) return;
  if (key.length === 0 || key.length > MAX_EVENT_DEDUPE_KEY_LENGTH) throw new RangeError(`An event dedupe key has 1 to ${MAX_EVENT_DEDUPE_KEY_LENGTH} characters`);
  if (events.length !== 1) throw new RangeError('A dedupe key identifies exactly one event');
}

/**
 * Records events that changed NO aggregate (a person was let in by the token exchange, a vouched-for identity was refused): the facts the audit trail keeps (ADR-0021) but
 * that no aggregate saves. Every other event is recorded by the aggregate that changed, in the same transaction. The payload is validated against the contract of its type
 * before anything is written, so an event with personal data in it can never be persisted; it joins the unit of work it is called in. Application port, implemented over the
 * outbox (`AggregateWriter`). A caller that may record the same fact twice gives it a `dedupeKey` (ADR-0075).
 */
export interface EventRecorder {
  record(events: readonly DomainEvent[], options?: RecordOptions): Promise<void>;
}
