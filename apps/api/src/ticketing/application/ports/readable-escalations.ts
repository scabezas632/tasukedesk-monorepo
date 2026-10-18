import type { ActorRef } from '../../../shared/kernel/actor-ref.js';

/**
 * What ticketing asks of the escalations context to show a ticket's history (ADR-0067 §4): of the escalations the history names, the ones the caller may read,
 * by the rule of the escalations of a ticket (`EscalationPolicy.canRead`). A specialist sees the facts of the escalations they may read and no other; a value
 * that is not an id, or an escalation that does not exist, is never readable. The escalations context implements it.
 */
export interface ReadableEscalations {
  readableOf(actor: ActorRef, escalationIds: readonly string[]): Promise<readonly string[]>;
}
