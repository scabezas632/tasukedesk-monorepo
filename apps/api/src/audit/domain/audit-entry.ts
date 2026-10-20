import type { ActorSummary } from '../../shared/kernel/actor-ref.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';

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
  /** The tenant of the event (ADR-0030): the trail of one organization is never read by another. */
  readonly tenantId: TenantId;
  readonly productId: string | null;
  readonly actor: ActorSummary;
  readonly occurredAt: Date;
  readonly correlationId: string;
  /** Scalar facts of the event payload (ids, previous and new state). */
  readonly facts: Readonly<Record<string, AuditFact>>;
}

/**
 * Allowlist, not denylist (golden rule 7): a key is audited only when it is an id (`id`, or camelCase ending in
 * `Id`: `ticketId`, `contextId`) or one of the state facts below. Everything else is dropped, however it is
 * spelled, so a payload that carries personal data by mistake (`customeremail`, `e_mail`, `notes`) does not
 * reach the audit trail, and a harmless key such as `contextId` is not lost to a substring match.
 * Adding a key here is a privacy decision: it needs a review, and the contract of the event must never put
 * personal data under it.
 */
const ID_KEY = /^(?:id|[a-z][A-Za-z0-9]*Id)$/;
const STATE_KEYS: ReadonlySet<string> = new Set(['from', 'to', 'status', 'statusCategory', 'count', 'visibility', 'priority', 'source', 'role', 'provider', 'platformAdmin', 'level', 'prefix', 'domain', 'reason', 'originKind', 'enabled']);
/** Second line of defense on values: nothing that looks like an e-mail address, under any key. */
const EMAIL_LIKE = /\S@\S/;

export const isAuditedKey = (key: string): boolean => STATE_KEYS.has(key) || ID_KEY.test(key);

/** Reduces an event payload to the scalar facts whose key is on the allowlist. */
export function factsOf(payload: Readonly<Record<string, unknown>>): Record<string, AuditFact> {
  const facts: Record<string, AuditFact> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (!isAuditedKey(key)) continue;
    if (typeof value === 'string' && !EMAIL_LIKE.test(value)) facts[key] = value;
    else if (value === null || typeof value === 'boolean') facts[key] = value;
    else if (typeof value === 'number' && Number.isFinite(value)) facts[key] = value;
  }
  return facts;
}
