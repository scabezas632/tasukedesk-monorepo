import type { SearchClause, TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchFilters, TicketSearchResult } from '../../application/ports/ticket-search.js';
import { textSearchOf } from './mongo-text-ticket-search.js';
import { ticketListFilter } from './mongo-ticket-list.reader.js';
import { TICKETS_SEARCH_INDEX } from './ticket-search-index.js';
import type { TicketDoc } from './ticket.schema.js';

/** ADR-0082 §5: the most candidates Atlas Search answers before the filters of the list narrow them. A search that reaches it says so (`capped`). */
export const ATLAS_SEARCH_CANDIDATES = 1000;

/** A whole ticket number (`IBU-1042`, ADR-0018), whatever its case: matched exactly too, in the uppercase it is stored in. */
const TICKET_NUMBER = /^[a-z]{2,5}-\d+$/iu;

/** The clauses of a search, any of which a ticket must match: typo-tolerant words and prefixes of the subject and the excerpt, words of the number, the number. */
function clausesOf(words: string): [SearchClause, ...SearchClause[]] {
  const clauses: [SearchClause, ...SearchClause[]] = [
    { kind: 'text', path: ['pii.subject', 'pii.excerpt'], query: words, fuzzy: { maxEdits: 1 } },
    { kind: 'autocomplete', path: 'pii.subject', query: words },
    { kind: 'autocomplete', path: 'pii.excerpt', query: words },
    { kind: 'text', path: ['number'], query: words }, // no typos here: `1042` must not find `1043`
  ];
  if (TICKET_NUMBER.test(words)) clauses.push({ kind: 'equals', path: 'number', value: words.toUpperCase() });
  return clauses;
}

/** The products the search reads: those the scope lets the agent see, narrowed to the product filter. The rest of the scope is the `find`'s. */
function productsOf(filters: TicketSearchFilters): string[] {
  const visible = [...new Set([...filters.scope.wholeProductIds, ...filters.scope.memberProductIds])];
  if (filters.productId === undefined) return visible;
  const product = canonicalUuid(filters.productId);
  return visible.filter((id) => id === product);
}

const nothing: TicketSearchResult = { ticketIds: [], engine: 'atlas' };

/**
 * ADR-0082 §1, §5: the Atlas Search engine, over `TICKETS_SEARCH_INDEX`: prefixes, one typo per word and Lucene relevance, in Spanish. Two reads through the
 * tenant chokepoint: `searchIds` answers up to `ATLAS_SEARCH_CANDIDATES` ids of the visible products, best first; a `find` by those ids with the list's own
 * query (`ticketListFilter`) keeps what the agent may list and the filters let through. Most relevant first, then newest first.
 *
 * A store without search throws `SearchUnavailableError`, which this lets through: the use case falls back to the text indexes. It logs nothing: the text is personal data.
 */
export class AtlasTicketSearch implements TicketSearch {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async search(criteria: TicketSearchCriteria): Promise<TicketSearchResult> {
    const { text, limit, ...filters } = criteria;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A search limit is a positive integer');
    const words = textSearchOf(text);
    const filter = ticketListFilter(filters);
    const productIds = productsOf(filters);
    if (words === undefined || filter === undefined || productIds.length === 0) return nothing;

    const hits = await this.tickets.searchIds({ index: TICKETS_SEARCH_INDEX.name, should: clausesOf(words), productIds, limit: ATLAS_SEARCH_CANDIDATES });
    if (hits.length === 0) return nothing;
    const scores = new Map(hits.map((hit) => [fromBinary(hit._id), hit.score]));

    const docs = await this.tickets.driver.find({ $and: [filter, { _id: { $in: hits.map((hit) => hit._id) } }] }, { projection: { _id: 1, createdAt: 1 } });
    const ranked = docs
      .map((doc) => ({ id: fromBinary(doc._id), score: scores.get(fromBinary(doc._id)) ?? 0, createdAt: doc.createdAt.getTime() }))
      .sort((a, b) => b.score - a.score || b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
    // ADR-0082 §5 and the T3 review: the filters narrowed at most `ATLAS_SEARCH_CANDIDATES`; a full set of them may have left matches out.
    return { ticketIds: ranked.slice(0, limit).map((hit) => hit.id), engine: 'atlas', ...(hits.length >= ATLAS_SEARCH_CANDIDATES ? { capped: true as const } : {}) };
  }
}
