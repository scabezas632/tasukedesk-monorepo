import { searchTextOf } from '../../src/shared/kernel/message-body.js';
import type { TicketListRow } from '../../src/ticketing/application/ports/ticket-list.reader.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchResult } from '../../src/ticketing/application/ports/ticket-search.js';
import { isSearchableMessage, rankTicketMatches } from '../../src/ticketing/infrastructure/persistence/ticket-search-ranking.js';
import type { InMemoryMessageRepository } from './in-memory-message.repository.js';
import { InMemoryTicketListReader } from './in-memory-ticket-list.reader.js';
import type { InMemoryTicketRepository } from './in-memory-ticket.repository.js';

/** The words of a text, lowercase and without accents: whatever is not a letter or a digit separates them (quotes, a minus, a hyphen), so no operator exists. */
const wordsOf = (text: string): ReadonlySet<string> =>
  new Set(
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word !== ''),
  );

/**
 * The `TicketSearch` of the unit tests: whole words of the number, the subject, the excerpt and the name of the contact (phase C; never its address), and of
 * the bodies of the messages (ADR-0082 §6 phase B: a reply only once it left, `isSearchableMessage`), case and accents ignored, without stemming (the contract leaves that case to the Mongo adapter). The
 * candidates are what the in-memory list reader lets through with the same scope and filters, so a search never finds what the list would not show, in the
 * tenant of the context. The relevance is how many of the words a ticket (or a message) has; at equal relevance, the newest first. The tickets that match on
 * their own fields come before those that match only by a message (`rankTicketMatches`, the ranking of every adapter). Ids only: never a word of a message.
 */
export class InMemoryTicketSearch implements TicketSearch {
  private readonly list: InMemoryTicketListReader;

  constructor(
    private readonly tickets: InMemoryTicketRepository,
    private readonly messages: InMemoryMessageRepository,
  ) {
    this.list = new InMemoryTicketListReader(tickets);
  }

  async search(criteria: TicketSearchCriteria): Promise<TicketSearchResult> {
    const { text, limit, restriction, ...filters } = criteria;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A search limit is a positive integer'); // a bug of the caller, like the store adapters
    const asked = wordsOf(text);
    const stored = this.tickets.snapshots().length;
    if (asked.size === 0 || stored === 0) return { ticketIds: [], engine: 'text' }; // nothing to read, and a page of 0 is no page
    const candidates = await this.list.page({ ...filters, limit: stored }); // every ticket, newest first: a stable sort keeps that order at equal relevance
    const relevanceOf = (text: string): number => {
      const words = wordsOf(text);
      return [...asked].filter((word) => words.has(word)).length;
    };
    const byFields = candidates
      .map((row: TicketListRow) => ({ id: row.id, relevance: relevanceOf(`${row.number} ${row.subject ?? ''} ${row.excerpt} ${row.contact.displayName}`) }))
      .filter((hit) => hit.relevance > 0)
      .sort((a, b) => b.relevance - a.relevance);
    // ADR-0104 §6: a restricted search matches the PUBLIC messages of the products given only (the product of a message is its ticket's).
    const productOf = new Map(candidates.map((row) => [row.id, row.productId]));
    const allowed = restriction === undefined ? undefined : new Set(restriction.messages.productIds);
    const messageMatches = this.messages
      .stored()
      .filter(isSearchableMessage)
      .filter((message) => allowed === undefined || (message.visibility === restriction?.messages.visibility && allowed.has(productOf.get(message.ticketId) ?? '')))
      .map((message) => ({ ticketId: message.ticketId, score: relevanceOf(searchTextOf(message.body, message.bodyFormat)) })) // ADR-0087 §9: the search form, as the stores index it
      .filter((match) => match.score > 0);
    const created = new Map(candidates.map((row) => [row.id, row.createdAt.getTime()]));
    const ticketIds = rankTicketMatches({ ticketMatches: byFields.map((hit) => hit.id), messageMatches, newestOf: (ticketId) => created.get(ticketId), limit });
    return { ticketIds, engine: 'text' };
  }
}
