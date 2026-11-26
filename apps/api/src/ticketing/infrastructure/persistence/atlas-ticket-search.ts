import type { SearchClause, TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchFilters, TicketSearchRestriction, TicketSearchResult } from '../../application/ports/ticket-search.js';
import type { MessageDoc } from './message.schema.js';
import { MESSAGES_SEARCH_INDEX } from './message-search-index.js';
import { restrictedMessagesOf, SEARCHABLE_MESSAGES, textSearchOf } from './mongo-text-ticket-search.js';
import { ticketListFilter } from './mongo-ticket-list.reader.js';
import { TICKETS_SEARCH_INDEX } from './ticket-search-index.js';
import { rankTicketMatches } from './ticket-search-ranking.js';
import type { MessageMatch } from './ticket-search-ranking.js';
import type { TicketDoc } from './ticket.schema.js';

/** ADR-0082 §5: the most candidates Atlas Search answers before the filters of the list narrow them. A search that reaches it says so (`capped`). */
export const ATLAS_SEARCH_CANDIDATES = 1000;

/** A whole ticket number (`IBU-1042`, ADR-0018), whatever its case: matched exactly too, in the uppercase it is stored in. */
const TICKET_NUMBER = /^[a-z]{2,5}-\d+$/iu;

/**
 * The clauses of a search, any of which a ticket must match: typo-tolerant words and prefixes of the subject, the excerpt and the name of the contact (its own
 * analyzer, so its own text clause), words of the number, the number.
 */
function clausesOf(words: string): [SearchClause, ...SearchClause[]] {
  const clauses: [SearchClause, ...SearchClause[]] = [
    { kind: 'text', path: ['pii.subject', 'pii.excerpt'], query: words, fuzzy: { maxEdits: 1 } },
    { kind: 'autocomplete', path: 'pii.subject', query: words },
    { kind: 'autocomplete', path: 'pii.excerpt', query: words },
    { kind: 'text', path: ['number'], query: words }, // no typos here: `1042` must not find `1043`
    { kind: 'text', path: ['contact.pii.displayName'], query: words, fuzzy: { maxEdits: 1 } },
    { kind: 'autocomplete', path: 'contact.pii.displayName', query: words },
  ];
  if (TICKET_NUMBER.test(words)) clauses.push({ kind: 'equals', path: 'number', value: words.toUpperCase() });
  return clauses;
}

/** The clause of the messages: typo-tolerant words of the body (no autocomplete on bodies, `MESSAGES_SEARCH_INDEX`). */
const messageClausesOf = (words: string): [SearchClause] => [{ kind: 'text', path: ['pii.body'], query: words, fuzzy: { maxEdits: 1 } }];

/** The products the search reads: those the scope lets the agent see, narrowed to the product filter. The rest of the scope is the `find`'s. */
function productsOf(filters: TicketSearchFilters): string[] {
  const visible = [...new Set([...filters.scope.wholeProductIds, ...filters.scope.memberProductIds])];
  if (filters.productId === undefined) return visible;
  const product = canonicalUuid(filters.productId);
  return visible.filter((id) => id === product);
}

const nothing: TicketSearchResult = { ticketIds: [], engine: 'atlas' };

/**
 * ADR-0082 §1, §5, §6: the Atlas Search engine, over `TICKETS_SEARCH_INDEX` and `MESSAGES_SEARCH_INDEX`: prefixes (fields of the ticket only), one typo per word and Lucene
 * relevance, in Spanish. Through the tenant chokepoint, in parallel: `searchIds` answers up to `ATLAS_SEARCH_CANDIDATES` ticket ids of the visible products,
 * and up to as many message ids of the tenant (of the products and the visibility of a restriction, ADR-0104 §6, which the panel's search never has). The message hits are read back with `SEARCHABLE_MESSAGES` (golden rule 4), for their
 * id and their ticket only, never the body (golden rule 2). Then one `find` of the tickets matched and named, with the list's own query (`ticketListFilter`),
 * keeps what the agent may list and the filters let through, and `rankTicketMatches` orders them: field matches by relevance then newest, then message-only
 * matches by their best message.
 *
 * A store without search throws `SearchUnavailableError`, which this lets through: the use case falls back to the text indexes. It logs nothing: the text is personal data.
 */
export class AtlasTicketSearch implements TicketSearch {
  constructor(
    private readonly tickets: TenantScopedCollection<TicketDoc>,
    private readonly messages: TenantScopedCollection<MessageDoc>,
  ) {}

  async search(criteria: TicketSearchCriteria): Promise<TicketSearchResult> {
    const { text, limit, restriction, ...filters } = criteria;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A search limit is a positive integer');
    const words = textSearchOf(text);
    const filter = ticketListFilter(filters);
    const productIds = productsOf(filters);
    if (words === undefined || filter === undefined || productIds.length === 0) return nothing;
    const restricted = restrictedMessagesOf(restriction);

    const [ticketHits, { messageMatches, messageHits }] = await Promise.all([
      this.tickets.searchIds({ index: TICKETS_SEARCH_INDEX.name, should: clausesOf(words), productIds, limit: ATLAS_SEARCH_CANDIDATES }),
      restricted === null ? { messageMatches: [], messageHits: 0 } : this.messageMatchesOf(words, restriction, restricted?.messages),
    ]);
    // ADR-0082 §5 and the T3 review: the filters narrowed at most `ATLAS_SEARCH_CANDIDATES` of each; a full set of them may have left matches out.
    const capped = ticketHits.length >= ATLAS_SEARCH_CANDIDATES || messageHits >= ATLAS_SEARCH_CANDIDATES ? { capped: true as const } : {};
    const scores = new Map(ticketHits.map((hit) => [fromBinary(hit._id), hit.score]));
    const named = messageMatches.map((match) => match.ticketId).filter((id) => !scores.has(id));
    const candidates = [...new Set([...scores.keys(), ...named])];
    if (candidates.length === 0) return { ...nothing, ...capped };

    // ADR-0104 §6: restricted, a ticket found only by a message must itself be of a product given, whatever product its message stored.
    const scored = [...scores.keys()];
    const which =
      restricted === undefined || named.length === 0
        ? { _id: { $in: candidates.map(toBinary) } }
        : { $or: [{ _id: { $in: scored.map(toBinary) } }, { _id: { $in: [...new Set(named)].map(toBinary) }, ...restricted?.tickets }] };
    const docs = await this.tickets.driver.find({ $and: [filter, which] }, { projection: { _id: 1, createdAt: 1 } });
    const created = new Map(docs.map((doc) => [fromBinary(doc._id), doc.createdAt.getTime()]));
    const ticketMatches = [...created.entries()]
      .filter(([id]) => scores.has(id))
      .map(([id, createdAt]) => ({ id, score: scores.get(id) ?? 0, createdAt }))
      .sort((a, b) => b.score - a.score || b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
      .map((match) => match.id);
    const ticketIds = rankTicketMatches({ ticketMatches, messageMatches, newestOf: (id) => created.get(id), limit });
    return { ticketIds, engine: 'atlas', ...capped };
  }

  /**
   * The eligible messages that matched, with their Atlas score, and how many hits the messages index answered (for the cap). Restricted (ADR-0104 §6), the products
   * and the visibility are filters of `$search` itself, so the cap counts only what they let through, and the read-back repeats them (`conditions`).
   */
  private async messageMatchesOf(
    words: string,
    restriction: TicketSearchRestriction | undefined,
    conditions: Record<string, unknown> | undefined,
  ): Promise<{ readonly messageMatches: MessageMatch[]; readonly messageHits: number }> {
    const narrowed = restriction === undefined ? { productIds: null } : { productIds: restriction.messages.productIds, equals: [{ path: 'visibility', value: restriction.messages.visibility }] };
    const hits = await this.messages.searchIds({ index: MESSAGES_SEARCH_INDEX.name, should: messageClausesOf(words), ...narrowed, limit: ATLAS_SEARCH_CANDIDATES });
    if (hits.length === 0) return { messageMatches: [], messageHits: 0 };
    const scores = new Map(hits.map((hit) => [fromBinary(hit._id), hit.score]));
    const eligible = await this.messages.driver.find({ $and: [SEARCHABLE_MESSAGES, ...(conditions === undefined ? [] : [conditions]), { _id: { $in: hits.map((hit) => hit._id) } }] }, { projection: { _id: 1, ticketId: 1 } });
    return { messageMatches: eligible.map((doc) => ({ ticketId: fromBinary(doc.ticketId), score: scores.get(fromBinary(doc._id)) ?? 0 })), messageHits: hits.length };
  }
}
