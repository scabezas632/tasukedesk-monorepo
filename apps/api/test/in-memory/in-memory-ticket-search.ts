import type { TicketListRow } from '../../src/ticketing/application/ports/ticket-list.reader.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchResult } from '../../src/ticketing/application/ports/ticket-search.js';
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
 * The `TicketSearch` of the unit tests: whole words of the number, the subject and the excerpt, case and accents ignored, without stemming (the contract leaves
 * that case to the Mongo adapter). The candidates are what the in-memory list reader lets through with the same scope and filters, so a search never finds
 * what the list would not show, in the tenant of the context. The relevance is how many of the words a ticket has; at equal relevance, the newest first.
 */
export class InMemoryTicketSearch implements TicketSearch {
  private readonly list: InMemoryTicketListReader;

  constructor(private readonly tickets: InMemoryTicketRepository) {
    this.list = new InMemoryTicketListReader(tickets);
  }

  async search(criteria: TicketSearchCriteria): Promise<TicketSearchResult> {
    const { text, limit, ...filters } = criteria;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A search limit is a positive integer'); // a bug of the caller, like the store adapters
    const asked = wordsOf(text);
    const stored = this.tickets.snapshots().length;
    if (asked.size === 0 || stored === 0) return { ticketIds: [], engine: 'text' }; // nothing to read, and a page of 0 is no page
    const candidates = await this.list.page({ ...filters, limit: stored }); // every ticket, newest first: a stable sort keeps that order at equal relevance
    const relevanceOf = (row: TicketListRow): number => {
      const words = wordsOf(`${row.number} ${row.subject ?? ''} ${row.excerpt}`);
      return [...asked].filter((word) => words.has(word)).length;
    };
    const ranked = candidates
      .map((row) => ({ id: row.id, relevance: relevanceOf(row) }))
      .filter((hit) => hit.relevance > 0)
      .sort((a, b) => b.relevance - a.relevance);
    return { ticketIds: ranked.slice(0, limit).map((hit) => hit.id), engine: 'text' };
  }
}
