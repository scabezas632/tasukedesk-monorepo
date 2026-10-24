import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchResult } from '../../application/ports/ticket-search.js';
import { ticketListFilter } from './mongo-ticket-list.reader.js';
import type { TicketDoc } from './ticket.schema.js';

/**
 * The text as `$text` must receive it (ADR-0082 §5: no operators): every double quote dropped, so no phrase is read, and the minus that starts a word, so no word
 * is negated. A hyphen inside a word (`IBU-1042`) stays: `$text` reads it as a delimiter. `undefined` when no word is left, which matches nothing.
 */
export function textSearchOf(text: string): string | undefined {
  const words = text
    .replaceAll('"', ' ')
    .split(/\s+/u)
    .map((word) => word.replace(/^-+/u, ''))
    .filter((word) => word !== '');
  return words.length === 0 ? undefined : words.join(' ');
}

const TEXT_SCORE = { $meta: 'textScore' } as const;

/**
 * ADR-0082 §1: the `$text` engine, over the text index of `tickets` (`ticket.schema.ts`): Spanish words, stemmed, case and accents ignored. One `find` through the
 * tenant chokepoint, whose tenant equality is the one `$text` requires before the text keys; the scope and the filters are the list's own query
 * (`ticketListFilter`), so a search never reads what the list would not show. Most relevant first, then newest first. It logs nothing: the text is personal data.
 */
export class MongoTextTicketSearch implements TicketSearch {
  constructor(private readonly tickets: TenantScopedCollection<TicketDoc>) {}

  async search(criteria: TicketSearchCriteria): Promise<TicketSearchResult> {
    const { text, limit, ...filters } = criteria;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A search limit is a positive integer'); // a bug of the caller, like `searchIds`
    const words = textSearchOf(text);
    const filter = ticketListFilter(filters);
    if (words === undefined || filter === undefined) return { ticketIds: [], engine: 'text' };
    const docs = await this.tickets.driver.find(
      { ...filter, $text: { $search: words, $language: 'spanish' } },
      { projection: { _id: 1, score: TEXT_SCORE }, sort: { score: TEXT_SCORE, createdAt: -1, _id: -1 }, limit },
    );
    return { ticketIds: docs.map((doc) => fromBinary(doc._id)), engine: 'text' };
  }
}
