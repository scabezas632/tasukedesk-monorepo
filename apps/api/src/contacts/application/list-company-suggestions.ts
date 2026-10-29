import { pageBounds } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CompanyAdministrationNotAllowedError } from '../domain/company.errors.js';
import type { CompanyAdministrationPolicy } from './company-administration.policy.js';
import type { CompanySuggestionPosition, CompanySuggestionStore } from './ports/company-suggestion.store.js';
import type { RefreshCompanySuggestion } from './refresh-company-suggestion.js';

export interface ListCompanySuggestionsQuery {
  readonly actor: ActorRef;
  /** The dismissed suggestions too, flagged (ADR-0092 §3: they are seen apart and can be restored). */
  readonly includeDismissed?: boolean;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

/** What the organization admin reads of a suggestion: the domain and the number only, never the contacts (ADR-0092 §3). */
export interface CompanySuggestionItem {
  readonly domain: string;
  readonly contactCount: number;
  readonly dismissed: boolean;
}

export interface CompanySuggestionPage {
  readonly items: readonly CompanySuggestionItem[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListCompanySuggestionsError = CompanyAdministrationNotAllowedError | InvalidListQueryError;

const MAX_CURSOR_LENGTH = 200;

/** The cursor of the list: the count and the id of the last row of the page, as stored. Opaque and unsigned, like every cursor of the API: it chooses where to start, never what is seen. */
export function encodeSuggestionCursor(position: CompanySuggestionPosition): string {
  return Buffer.from(JSON.stringify([position.contactCount, position.id])).toString('base64url');
}

/** `None` for anything this module did not make: a count of 1 or more and an id, alone. */
export function decodeSuggestionCursor(text: string): Option<CompanySuggestionPosition> {
  if (text === '' || text.length > MAX_CURSOR_LENGTH || !/^[A-Za-z0-9_-]+$/.test(text)) return None;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    return None;
  }
  if (!Array.isArray(parsed) || parsed.length !== 2) return None;
  const [contactCount, id] = parsed as [unknown, unknown];
  const canonical = typeof id === 'string' ? canonicalUuid(id) : undefined;
  if (typeof contactCount !== 'number' || !Number.isSafeInteger(contactCount) || contactCount < 1 || canonical === undefined) return None;
  return Some({ contactCount, id: canonical });
}

/**
 * ADR-0092 §3, §6: the suggestions of companies, the domains with the most contacts without company first, a page at a time. Only the organization admin reads
 * them (`CompanyAdministrationPolicy.check`): they are the one who writes companies; a PRODUCT_ADMIN reads the registry but writes no company, so sees no
 * suggestion. The policy decides before anything is read.
 *
 * Each row of the page is counted again as it is read (`RefreshCompanySuggestion`, which writes only a number that changed): it is how a domain that a contact LEFT
 * when its address changed is put right (the event of that change names no domain), and how a recount that lost a race is corrected. A row that is no longer a
 * suggestion is left out, so a page may be shorter than the limit while a next one exists. The cursor is the stored position of the last row read.
 */
export class ListCompanySuggestions {
  constructor(
    private readonly store: CompanySuggestionStore,
    private readonly refresh: RefreshCompanySuggestion,
    private readonly policy: CompanyAdministrationPolicy,
  ) {}

  async execute(query: ListCompanySuggestionsQuery): Promise<Result<CompanySuggestionPage, ListCompanySuggestionsError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds({ limit: query.limit });
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const after = query.cursor === undefined ? undefined : decodeSuggestionCursor(query.cursor);
    if (after?.isNone() === true) return Err(new InvalidListQueryError('cursor'));

    const rows = await this.store.page({ includeDismissed: query.includeDismissed === true, limit: bounds.limit + 1, ...(after === undefined ? {} : { after: after.unwrap() }) });
    const read = rows.slice(0, bounds.limit);
    const items: CompanySuggestionItem[] = [];
    for (const row of read) {
      const { contactCount } = await this.refresh.execute({ domain: row.domain, known: row.contactCount });
      if (contactCount > 0) items.push({ domain: row.domain, contactCount, dismissed: row.dismissed });
    }
    const last = read[read.length - 1];
    return Ok({ items, nextCursor: rows.length > bounds.limit && last !== undefined ? encodeSuggestionCursor(last) : null });
  }
}
