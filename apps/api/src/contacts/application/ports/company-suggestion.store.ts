import type { Option } from '../../../shared/kernel/result.js';

/** One row of the read model: a domain, how many contacts of it without company it counted last, and whether the organization admin dismissed it. */
export interface CompanySuggestionRow {
  /** The id the audit trail names the suggestion by (its domain never travels, ADR-0092 §4). Kept while the row lives. */
  readonly id: string;
  /** Normalized, as a company domain is stored. */
  readonly domain: string;
  readonly contactCount: number;
  readonly dismissed: boolean;
}

/** Where a page of the list ends: the order is the count, highest first, then the id of the row. */
export interface CompanySuggestionPosition {
  readonly contactCount: number;
  readonly id: string;
}

export interface CompanySuggestionCriteria {
  readonly includeDismissed: boolean;
  readonly limit: number;
  readonly after?: CompanySuggestionPosition;
}

/**
 * ADR-0092 §3: the read model of the suggestions of companies, one row per domain of the tenant of the context. Rows with a count of 0 are not kept, except a
 * dismissed one (it remembers the admin's decision until its contacts come back). Every count is written whole, from a count of the contacts (never added to
 * or taken from), so a repeated or reordered recount converges. Never logged: a domain in it may be a person's own.
 */
export interface CompanySuggestionStore {
  /**
   * Writes the count of `domain`: a count of 1 or more creates the row (with `newId`, not dismissed) or updates it, keeping its id and its dismissal; 0 removes a
   * row that is not dismissed and sets 0 on a dismissed one.
   */
  record(domain: string, contactCount: number, newId: string): Promise<void>;
  find(domain: string): Promise<Option<CompanySuggestionRow>>;
  /** The rows with a count of 1 or more, the dismissed ones only on request, highest count first and then by id, after `after`, at most `limit`. */
  page(criteria: CompanySuggestionCriteria): Promise<readonly CompanySuggestionRow[]>;
  /** Sets the dismissal of the row of `domain` when it has the other value: `true` when it changed, `false` for a row that already had it or no row. */
  markDismissed(domain: string, dismissed: boolean): Promise<boolean>;
}
