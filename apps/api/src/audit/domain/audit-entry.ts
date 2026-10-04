import type { ActorSummary } from '../../shared/kernel/actor-ref.js';

export type AuditFact = string | number | boolean | null;

/**
 * One line of the audit trail: evidence that an event happened. Append-only: nothing updates or deletes it.
 * It holds ids and facts only, never message bodies or customer e-mail/phone (ADR-0021, golden rule 7).
 */
export interface AuditEntry {
  /** The event id: it is also the key of the entry, so appending twice is a no-op. */
  readonly eventId: string;
  readonly eventType: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly aggregateVersion: number;
  readonly productId: string | null;
  readonly actor: ActorSummary;
  readonly occurredAt: Date;
  readonly correlationId: string;
  /** Scalar facts of the event payload (ids, previous and new state). */
  readonly facts: Readonly<Record<string, AuditFact>>;
}

// Backstop only: payload contracts must not carry these. If one does by mistake, the audit trail still does not.
const PERSONAL_KEY = /(e-?mail|phone|name|body|subject|text|token|secret|password)/i;

/** Reduces an event payload to its scalar, non-personal-looking facts. */
export function factsOf(payload: Readonly<Record<string, unknown>>): Record<string, AuditFact> {
  const facts: Record<string, AuditFact> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (PERSONAL_KEY.test(key)) continue;
    if (value === null || typeof value === 'string' || typeof value === 'boolean') facts[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) facts[key] = value;
  }
  return facts;
}
