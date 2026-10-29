import type { DomainContext } from '../../shared/kernel/domain-context.js';
import type { DomainEvent } from '../../shared/kernel/domain-event.js';
import { eventOf } from '../../shared/kernel/event-factory.js';

export const COMPANY_SUGGESTION_DISMISSED = 'contacts.company-suggestion-dismissed';
export const COMPANY_SUGGESTION_RESTORED = 'contacts.company-suggestion-restored';

/** What the read model of the suggestions knows of a domain when it counts it again. */
export interface SuggestionFacts {
  /** The domain is a free mailbox provider (ADR-0032's list): it identifies nobody. */
  readonly free: boolean;
  /** A company owns the domain: its contacts are linked to it (ADR-0092 §1), nothing is left to suggest. */
  readonly owned: boolean;
  /** How many contacts of exactly that domain have no company. */
  readonly withoutCompany: number;
}

/**
 * ADR-0092 §3: the number a suggestion shows for a domain. A domain is a suggestion when it is not a free provider, no company owns it and at least one contact
 * of it has no company; otherwise its number is 0, and a domain with 0 is not suggested. The number is counted again every time (never added to or taken from),
 * so whatever order the events come in, the count converges.
 */
export function suggestedContactCount(facts: SuggestionFacts): number {
  return facts.free || facts.owned ? 0 : facts.withoutCompany;
}

export type CompanySuggestionDecision = 'DISMISSED' | 'RESTORED';

const DECISION_EVENT: Readonly<Record<CompanySuggestionDecision, string>> = { DISMISSED: COMPANY_SUGGESTION_DISMISSED, RESTORED: COMPANY_SUGGESTION_RESTORED };

/**
 * ADR-0092 §5: the fact of the organization admin's decision about a suggestion, for the audit trail in their name. A suggestion is a row of a read model, not an
 * aggregate, so the fact is recorded through `EventRecorder`. By the id of the suggestion only: a suggested domain belongs to no company and may be personal (§4).
 */
export const companySuggestionDecisionOf = (decision: CompanySuggestionDecision, suggestionId: string, ctx: DomainContext): DomainEvent =>
  eventOf(DECISION_EVENT[decision], { type: 'CompanySuggestion', id: suggestionId, productId: null }, { suggestionId }, ctx);
