import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TicketSearch, TicketSearchCriteria, TicketSearchRestriction, TicketSearchResult } from '../../application/ports/ticket-search.js';
import type { MessageDoc } from './message.schema.js';
import { ticketListFilter } from './mongo-ticket-list.reader.js';
import { rankTicketMatches, SEARCHABLE_REPLY_STATUSES } from './ticket-search-ranking.js';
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
 * ADR-0104 §6: the conditions a restricted search adds to the query of the message candidates (`PUBLIC`, of the products given: a message without a product never
 * matches) and to the read-back of the tickets those messages name (of the products given too, whatever product a message stored). `undefined` without a
 * restriction (the panel: nothing added); `null` when no product is given: no message is a candidate at all. Both engines apply it.
 */
export function restrictedMessagesOf(restriction: TicketSearchRestriction | undefined): { readonly messages: Record<string, unknown>; readonly tickets: Record<string, unknown> } | null | undefined {
  if (restriction === undefined) return undefined;
  const { visibility, productIds } = restriction.messages;
  if (productIds.length === 0) return null;
  const products = { $in: [...new Set(productIds.map((id) => canonicalUuid(id) ?? id))].map(toBinary) };
  return { messages: { visibility, productId: products }, tickets: { productId: products } };
}

/**
 * ADR-0082 §6 phase B: the most messages one search reads, best first. A text common to more messages than this may miss tickets: the answer then says `capped`,
 * which the use case tells as `truncated` (narrow the text or the filters).
 */
export const TEXT_MESSAGE_CANDIDATES = 1000;

/**
 * Golden rule 4: the messages whose text may make their ticket match (`SEARCHABLE_REPLY_STATUSES`), as a filter of the messages. `reply: null` matches a message
 * that is not a reply and one stored before replies existed, which has no `reply` at all. Both engines apply it (Atlas when it reads its message hits back).
 */
export const SEARCHABLE_MESSAGES = { $or: [{ reply: null }, { 'reply.status': { $in: [...SEARCHABLE_REPLY_STATUSES] } }] } as const;

/**
 * ADR-0082 §1, §6: the `$text` engine, over the text indexes of `tickets` (subject, excerpt, number and the name of the contact) and of `messages` (the bodies, internal notes included):
 * Spanish words, stemmed, case and accents ignored. Two `find`s through the tenant chokepoint, in parallel, whose tenant equality is the one `$text` requires before
 * the text keys. The tickets' query holds the scope and the filters of the list (`ticketListFilter`); the messages have no product of their own, so the tickets
 * they name are read back with the same filter, which drops what the list would not show and gives their age for `rankTicketMatches`. A message is read for its
 * id, its ticket and its score only, never its body (golden rule 2), best first and then by the greater id, so the cap keeps the same messages at equal scores. Most relevant first, then newest first. It logs nothing: the text is personal data.
 */
export class MongoTextTicketSearch implements TicketSearch {
  constructor(
    private readonly tickets: TenantScopedCollection<TicketDoc>,
    private readonly messages: TenantScopedCollection<MessageDoc>,
  ) {}

  async search(criteria: TicketSearchCriteria): Promise<TicketSearchResult> {
    const { text, limit, restriction, ...filters } = criteria;
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError('A search limit is a positive integer'); // a bug of the caller, like `searchIds`
    const words = textSearchOf(text);
    const filter = ticketListFilter(filters);
    if (words === undefined || filter === undefined) return { ticketIds: [], engine: 'text' };
    const restricted = restrictedMessagesOf(restriction);
    const $text = { $search: words, $language: 'spanish' };
    const [byFields, messages] = await Promise.all([
      this.tickets.driver.find({ ...filter, $text }, { projection: { _id: 1, score: TEXT_SCORE }, sort: { score: TEXT_SCORE, createdAt: -1, _id: -1 }, limit }),
      // ADR-0104 §6: a restriction is conditions of this same query, so the cap counts only the messages it lets through.
      restricted === null
        ? []
        : this.messages.driver.find({ ...SEARCHABLE_MESSAGES, ...restricted?.messages, $text }, { projection: { _id: 1, ticketId: 1, score: TEXT_SCORE }, sort: { score: TEXT_SCORE, _id: -1 }, limit: TEXT_MESSAGE_CANDIDATES }),
    ]);
    const ticketMatches = byFields.map((doc) => fromBinary(doc._id));
    const messageMatches = messages.map((doc) => ({ ticketId: fromBinary(doc.ticketId), score: (doc as MessageDoc & { score: number }).score }));
    const matched = new Set(ticketMatches);
    const others = [...new Set(messageMatches.map((match) => match.ticketId))].filter((id) => !matched.has(id));
    const named = { _id: { $in: others.map(toBinary) } };
    const candidates = others.length === 0 ? [] : await this.tickets.driver.find({ $and: [filter, named, ...(restricted?.tickets === undefined ? [] : [restricted.tickets])] }, { projection: { _id: 1, createdAt: 1 } });
    const created = new Map(candidates.map((doc) => [fromBinary(doc._id), doc.createdAt.getTime()]));
    const ticketIds = rankTicketMatches({ ticketMatches, messageMatches, newestOf: (ticketId) => created.get(ticketId), limit });
    return { ticketIds, engine: 'text', ...(messages.length >= TEXT_MESSAGE_CANDIDATES ? { capped: true } : {}) };
  }
}
