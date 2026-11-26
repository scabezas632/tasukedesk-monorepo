import { describe, expect, it, vi } from 'vitest';
import { SearchUnavailableError } from '../../../../shared/infrastructure/persistence/search-unavailable.js';
import type { ScopedSearch, SearchHit, TenantScopedCollection } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TicketVisibilityScope } from '../../../application/ports/ticket-list.reader.js';
import type { TicketSearchCriteria } from '../../../application/ports/ticket-search.js';
import { ATLAS_SEARCH_CANDIDATES, AtlasTicketSearch } from '../atlas-ticket-search.js';
import { ticketListFilter } from '../mongo-ticket-list.reader.js';
import type { MessageDoc } from '../message.schema.js';
import { MESSAGES_SEARCH_INDEX } from '../message-search-index.js';
import { SEARCHABLE_MESSAGES } from '../mongo-text-ticket-search.js';
import { TICKETS_SEARCH_INDEX } from '../ticket-search-index.js';
import type { TicketDoc } from '../ticket.schema.js';

const PRODUCT_A = '00000000-0000-7000-8000-0000000003aa';
const PRODUCT_B = '00000000-0000-7000-8000-0000000003bb';
const TEAM = '00000000-0000-7000-8000-0000000003b1';
const [M1, M2, M3, M4] = ['00000000-0000-7000-8000-0000000003e1', '00000000-0000-7000-8000-0000000003e2', '00000000-0000-7000-8000-0000000003e3', '00000000-0000-7000-8000-0000000003e4'];
const [T1, T2, T3, T4] = ['00000000-0000-7000-8000-0000000003d1', '00000000-0000-7000-8000-0000000003d2', '00000000-0000-7000-8000-0000000003d3', '00000000-0000-7000-8000-0000000003d4'];
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

const supervisor: TicketVisibilityScope = { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A, PRODUCT_B], teamIds: [TEAM] };

/**
 * A messages chokepoint that answers `hits` (message id, score) to the search and, to the `find` by id, the messages of `stored` (message id, ticket id,
 * eligible) among the ids asked that the eligibility filter lets through, in the order of `stored`.
 */
function fakeMessages(hits: ReadonlyArray<readonly [string, number]> = [], stored: ReadonlyArray<readonly [string, string, boolean]> = [], failure?: Error) {
  const searches: ScopedSearch[] = [];
  const finds: Array<{ filter: Record<string, unknown>; options: unknown }> = [];
  const messages = {
    searchIds: vi.fn((search: ScopedSearch): Promise<SearchHit[]> => {
      searches.push(search);
      if (failure !== undefined) return Promise.reject(failure);
      return Promise.resolve(hits.map(([id, score]) => ({ _id: toBinary(id), score })));
    }),
    driver: {
      find: vi.fn((filter: Record<string, unknown>, options: unknown) => {
        finds.push({ filter, options });
        const asked = askedIds(filter);
        return Promise.resolve(stored.filter(([id, , eligible]) => eligible && asked.has(id)).map(([id, ticketId]) => ({ _id: toBinary(id), ticketId: toBinary(ticketId) })));
      }),
    },
  };
  return { messages, searches, finds };
}

/** The ids of the `_id: { $in }` clauses of a `$and` filter (also inside a `$or` of it), as text. */
function askedIds(filter: Record<string, unknown>): Set<string> {
  type Clause = { _id?: { $in: Array<{ toUUID(): { toHexString(dashes: boolean): string } }> }; $or?: Clause[] };
  const and = filter.$and as Clause[];
  return new Set(and.flatMap((clause) => [clause, ...(clause.$or ?? [])]).flatMap((clause) => clause._id?.$in.map((id) => id.toUUID().toHexString(true)) ?? []));
}

/**
 * A chokepoint that answers `hits` (id, score) to the search and, to the `find` by id, the rows of `stored` (id, minutes after T0) among the ids asked, in the
 * order of `stored`: the store has no order of its own for an `$in`. The messages answer nothing unless `withMessages` is given.
 */
function fakeTickets(
  hits: ReadonlyArray<readonly [string, number]>,
  stored: ReadonlyArray<readonly [string, number]> = hits.map(([id], i) => [id, i]),
  failure?: Error,
  withMessages: ReturnType<typeof fakeMessages> = fakeMessages(),
) {
  const searches: ScopedSearch[] = [];
  const finds: Array<{ filter: Record<string, unknown>; options: unknown }> = [];
  const tickets = {
    searchIds: vi.fn((search: ScopedSearch): Promise<SearchHit[]> => {
      searches.push(search);
      if (failure !== undefined) return Promise.reject(failure);
      return Promise.resolve(hits.map(([id, score]) => ({ _id: toBinary(id), score })));
    }),
    driver: {
      find: vi.fn((filter: Record<string, unknown>, options: unknown) => {
        finds.push({ filter, options });
        const asked = askedIds(filter);
        return Promise.resolve(stored.filter(([id]) => asked.has(id)).map(([id, minutes]) => ({ _id: toBinary(id), createdAt: new Date(T0 + minutes * 60_000) })));
      }),
    },
  };
  const search = new AtlasTicketSearch(tickets as unknown as TenantScopedCollection<TicketDoc>, withMessages.messages as unknown as TenantScopedCollection<MessageDoc>);
  return { search, searches, finds, tickets, messages: withMessages };
}

const criteria = (override: Partial<TicketSearchCriteria> = {}): TicketSearchCriteria => ({ scope: supervisor, text: 'factura reembolso', limit: 50, ...override });

describe('AtlasTicketSearch (ADR-0082 §1, §5)', () => {
  it('searches the Atlas index of the tickets, in the visible products, for up to 1,000 candidates: typos and prefixes in the subject, the excerpt and the name of the contact, words of the number', async () => {
    const { search, searches } = fakeTickets([]);
    await search.search(criteria());
    expect(searches).toEqual([
      {
        index: TICKETS_SEARCH_INDEX.name,
        should: [
          { kind: 'text', path: ['pii.subject', 'pii.excerpt'], query: 'factura reembolso', fuzzy: { maxEdits: 1 } },
          { kind: 'autocomplete', path: 'pii.subject', query: 'factura reembolso' },
          { kind: 'autocomplete', path: 'pii.excerpt', query: 'factura reembolso' },
          { kind: 'text', path: ['number'], query: 'factura reembolso' },
          { kind: 'text', path: ['contact.pii.displayName'], query: 'factura reembolso', fuzzy: { maxEdits: 1 } },
          { kind: 'autocomplete', path: 'contact.pii.displayName', query: 'factura reembolso' },
        ],
        productIds: [PRODUCT_A, PRODUCT_B],
        limit: ATLAS_SEARCH_CANDIDATES,
      },
    ]);
    expect(ATLAS_SEARCH_CANDIDATES).toBe(1000);
  });

  it('adds an exact match on the number when the text is shaped like one, in the case the number is stored', async () => {
    const { search, searches } = fakeTickets([]);
    await search.search(criteria({ text: ' ibu-1042 ' }));
    expect(searches[0]?.should).toContainEqual({ kind: 'equals', path: 'number', value: 'IBU-1042' });
    await search.search(criteria({ text: 'factura 1042' }));
    expect(searches[1]?.should.some((clause) => clause.kind === 'equals')).toBe(false);
  });

  it('hands the engine words only: quotes and a leading minus are dropped', async () => {
    const { search, searches } = fakeTickets([]);
    await search.search(criteria({ text: '"factura" -reembolso' }));
    expect(searches[0]?.should[0]).toMatchObject({ query: 'factura reembolso' });
  });

  it('narrows the products searched to the product filter', async () => {
    const { search, searches } = fakeTickets([]);
    await search.search(criteria({ productId: PRODUCT_B }));
    expect(searches[0]?.productIds).toEqual([PRODUCT_B]);
  });

  it('reads the candidates again through find with the scope and the filters of the list, ids and creation only', async () => {
    const { search, finds } = fakeTickets([[T1, 2]]);
    await search.search(criteria({ priorities: ['URGENT'] }));
    const listFilter = ticketListFilter({ scope: supervisor, priorities: ['URGENT'] });
    expect(finds).toEqual([{ filter: { $and: [listFilter, { _id: { $in: [toBinary(T1)] } }] }, options: { projection: { _id: 1, createdAt: 1 } } }]);
  });

  it('answers the tickets that pass the filters in the order of relevance, the newest first at equal relevance', async () => {
    const hits = [[T3, 9], [T1, 5], [T2, 5], [T4, 1]] as const;
    const stored = [[T1, 1], [T2, 2], [T3, 3]] as const; // T4 does not pass the filters
    const { search } = fakeTickets(hits, stored);
    expect(await search.search(criteria())).toEqual({ ticketIds: [T3, T2, T1], engine: 'atlas' });
  });

  it('answers at most `limit` ids, the most relevant ones', async () => {
    const { search } = fakeTickets([[T1, 4], [T2, 3], [T3, 2], [T4, 1]]);
    expect((await search.search(criteria({ limit: 2 }))).ticketIds).toEqual([T1, T2]);
  });

  // Review follow-up of T3: the filters of the list narrow the candidates after the cap, so a short answer from a capped search may miss matches.
  it('says it stopped at its candidate cap, so the use case can tell a short answer from a complete one', async () => {
    const full = Array.from({ length: ATLAS_SEARCH_CANDIDATES }, (_, i) => [`00000000-0000-7000-8000-${String(i).padStart(12, '0')}`, 1] as const);
    const capped = fakeTickets(full, [[full[0]?.[0] as string, 1]]); // only one candidate passes the filters
    expect(await capped.search.search(criteria())).toEqual({ ticketIds: [full[0]?.[0]], engine: 'atlas', capped: true });
    const below = fakeTickets(full.slice(1));
    expect(await below.search.search(criteria())).not.toHaveProperty('capped');
  });

  it('reads nothing more when the search found nothing', async () => {
    const { search, tickets } = fakeTickets([]);
    expect(await search.search(criteria())).toEqual({ ticketIds: [], engine: 'atlas' });
    expect(tickets.driver.find).not.toHaveBeenCalled();
  });

  it('reaches no store without a word, without a visible product or with a filter that matches nothing', async () => {
    const { search, tickets } = fakeTickets([[T1, 1]]);
    expect((await search.search(criteria({ text: '"" -- "' }))).ticketIds).toEqual([]);
    expect((await search.search(criteria({ scope: { wholeProductIds: [], memberProductIds: [], teamIds: [] } }))).ticketIds).toEqual([]);
    expect((await search.search(criteria({ productId: 'not-an-id' }))).ticketIds).toEqual([]);
    expect((await search.search(criteria({ productId: '00000000-0000-7000-8000-0000000003cc' }))).ticketIds).toEqual([]); // a product out of the scope
    expect(tickets.searchIds).not.toHaveBeenCalled();
  });

  it('reaches neither collection without a word or a visible product', async () => {
    const { search, tickets, messages } = fakeTickets([[T1, 1]], undefined, undefined, fakeMessages([[M1, 1]], [[M1, T1, true]]));
    await search.search(criteria({ text: '"" -- "' }));
    await search.search(criteria({ scope: { wholeProductIds: [], memberProductIds: [], teamIds: [] } }));
    expect(tickets.searchIds).not.toHaveBeenCalled();
    expect(messages.messages.searchIds).not.toHaveBeenCalled();
  });

  it('refuses a limit that is not a positive integer before reaching the store', async () => {
    const { search, tickets } = fakeTickets([]);
    for (const limit of [0, -3, 2.5, Number.NaN, Number.POSITIVE_INFINITY]) await expect(search.search(criteria({ limit }))).rejects.toThrow(RangeError);
    expect(tickets.searchIds).not.toHaveBeenCalled();
  });

  it('lets SearchUnavailableError through: the use case owns the fallback to the text indexes', async () => {
    const unavailable = new SearchUnavailableError({ cause: { code: 31082 } });
    const { search } = fakeTickets([], [], unavailable);
    await expect(search.search(criteria())).rejects.toBe(unavailable);
  });
});

// ADR-0082 §6 phase B: the text of the messages finds their ticket; the messages index has no product, so the scope applies when the tickets are read back.
describe('AtlasTicketSearch over the messages (ADR-0082 §6 phase B)', () => {
  it('searches the Atlas index of the messages in the tenant alone, typos in the body, for up to 1,000 candidates', async () => {
    const { search, messages } = fakeTickets([]);
    await search.search(criteria());
    expect(messages.searches).toEqual([
      { index: MESSAGES_SEARCH_INDEX.name, productIds: null, should: [{ kind: 'text', path: ['pii.body'], query: 'factura reembolso', fuzzy: { maxEdits: 1 } }], limit: ATLAS_SEARCH_CANDIDATES },
    ]);
  });

  it('reads the message hits again with the eligibility filter (golden rule 4), their id and ticket only, never the body (golden rule 2)', async () => {
    const withMessages = fakeMessages([[M1, 3], [M2, 2]], [[M1, T1, true], [M2, T2, true]]);
    const { search } = fakeTickets([], [[T1, 1], [T2, 2]], undefined, withMessages);
    await search.search(criteria());
    expect(withMessages.finds).toEqual([{ filter: { $and: [SEARCHABLE_MESSAGES, { _id: { $in: [toBinary(M1), toBinary(M2)] } }] }, options: { projection: { _id: 1, ticketId: 1 } } }]);
    expect(JSON.stringify(withMessages.finds)).not.toContain('pii');
  });

  it('reads the tickets the messages name with the scope and the filters of the list, together with the tickets that matched', async () => {
    const withMessages = fakeMessages([[M1, 3]], [[M1, T2, true]]);
    const { search, finds } = fakeTickets([[T1, 5]], [[T1, 1], [T2, 2]], undefined, withMessages);
    await search.search(criteria({ priorities: ['URGENT'] }));
    const listFilter = ticketListFilter({ scope: supervisor, priorities: ['URGENT'] });
    expect(finds).toEqual([{ filter: { $and: [listFilter, { _id: { $in: [toBinary(T1), toBinary(T2)] } }] }, options: { projection: { _id: 1, createdAt: 1 } } }]);
  });

  it('ranks the tickets that matched on their fields first, then by their best eligible message; a message of a ticket outside the list does not count', async () => {
    const withMessages = fakeMessages(
      [[M4, 99], [M2, 8], [M1, 5], [M3, 1]],
      [[M1, T2, true], [M2, T3, true], [M3, T1, true], [M4, T4, false]], // M4 is a reply still scheduled or undone
    );
    const { search } = fakeTickets([[T1, 9]], [[T1, 1], [T2, 2], [T3, 3], [T4, 4]], undefined, withMessages);
    expect(await search.search(criteria())).toEqual({ ticketIds: [T1, T3, T2], engine: 'atlas' });

    const outside = fakeTickets([], [[T3, 3]], undefined, fakeMessages([[M1, 9], [M2, 1]], [[M1, T2, true], [M2, T3, true]])); // T2 does not pass the filters
    expect((await outside.search.search(criteria())).ticketIds).toEqual([T3]);
  });

  it('reads no message again when the messages index found nothing', async () => {
    const withMessages = fakeMessages();
    const { search } = fakeTickets([[T1, 1]], undefined, undefined, withMessages);
    expect((await search.search(criteria())).ticketIds).toEqual([T1]);
    expect(withMessages.messages.driver.find).not.toHaveBeenCalled();
  });

  it('says it stopped at its candidate cap when the messages reached it, even when the tickets did not', async () => {
    const full = Array.from({ length: ATLAS_SEARCH_CANDIDATES }, (_, i) => [`00000000-0000-7000-8000-${String(i).padStart(12, '0')}`, 1] as const);
    const capped = fakeTickets([[T1, 1]], undefined, undefined, fakeMessages(full, [[full[0]?.[0] as string, T1, true]]));
    expect(await capped.search.search(criteria())).toMatchObject({ capped: true });
    const below = fakeTickets([[T1, 1]], undefined, undefined, fakeMessages(full.slice(1)));
    expect(await below.search.search(criteria())).not.toHaveProperty('capped');
  });

  it('lets a failure of the messages search through: the use case owns the fallback', async () => {
    const unavailable = new SearchUnavailableError({ cause: { code: 31082 } });
    const { search } = fakeTickets([[T1, 1]], undefined, undefined, fakeMessages([], [], unavailable));
    await expect(search.search(criteria())).rejects.toBe(unavailable);
  });
});

describe('AtlasTicketSearch restricted to the public messages of some products (ADR-0104 §6)', () => {
  const restriction = { messages: { visibility: 'PUBLIC', productIds: [PRODUCT_A] } } as const;

  it('filters the messages index by the products given and the visibility, in `$search` itself', async () => {
    const { search, messages } = fakeTickets([]);
    await search.search(criteria({ restriction }));
    expect(messages.searches).toEqual([
      {
        index: MESSAGES_SEARCH_INDEX.name,
        productIds: [PRODUCT_A],
        equals: [{ path: 'visibility', value: 'PUBLIC' }],
        should: [{ kind: 'text', path: ['pii.body'], query: 'factura reembolso', fuzzy: { maxEdits: 1 } }],
        limit: ATLAS_SEARCH_CANDIDATES,
      },
    ]);
  });

  it('reads the message hits, and the tickets they name, again with the same conditions', async () => {
    const withMessages = fakeMessages([[M1, 3]], [[M1, T2, true]]);
    const { search, finds } = fakeTickets([[T1, 5]], [[T1, 1], [T2, 2]], undefined, withMessages);
    await search.search(criteria({ restriction }));
    const products = { $in: [toBinary(PRODUCT_A)] };
    expect(withMessages.finds).toEqual([{ filter: { $and: [SEARCHABLE_MESSAGES, { visibility: 'PUBLIC', productId: products }, { _id: { $in: [toBinary(M1)] } }] }, options: { projection: { _id: 1, ticketId: 1 } } }]);
    const listFilter = ticketListFilter({ scope: supervisor });
    // A ticket found only by a message must itself be of a product given, whatever product its message stored.
    expect(finds).toEqual([
      { filter: { $and: [listFilter, { $or: [{ _id: { $in: [toBinary(T1)] } }, { _id: { $in: [toBinary(T2)] }, productId: products }] }] }, options: { projection: { _id: 1, createdAt: 1 } } },
    ]);
  });

  it('never queries the messages index when no product is given: the fields of the tickets only', async () => {
    const withMessages = fakeMessages([[M1, 3]], [[M1, T2, true]]);
    const { search } = fakeTickets([[T1, 5]], [[T1, 1]], undefined, withMessages);
    expect((await search.search(criteria({ restriction: { messages: { visibility: 'PUBLIC', productIds: [] } } }))).ticketIds).toEqual([T1]);
    expect(withMessages.messages.searchIds).not.toHaveBeenCalled();
  });
});

describe('TICKETS_SEARCH_INDEX', () => {
  // A contract of its own (ADR-0082 §4): Atlas Search indexes are not in `listIndexes`, so the index audit never sees this one.
  it('is a static index with the tenant and the product as UUID filters, the subject and the excerpt in Spanish with autocomplete, the number, and the name of the contact (never its address)', () => {
    const autocomplete = { type: 'autocomplete', analyzer: 'lucene.standard', tokenization: 'edgeGram', minGrams: 2, maxGrams: 15, foldDiacritics: true };
    expect(TICKETS_SEARCH_INDEX).toEqual({
      name: 'tickets_search',
      definition: {
        mappings: {
          dynamic: false,
          fields: {
            tenantId: { type: 'uuid' },
            productId: { type: 'uuid' },
            number: [{ type: 'token' }, { type: 'string', analyzer: 'lucene.standard' }],
            pii: {
              type: 'document',
              dynamic: false,
              fields: {
                subject: [{ type: 'string', analyzer: 'lucene.spanish' }, autocomplete],
                excerpt: [{ type: 'string', analyzer: 'lucene.spanish' }, autocomplete],
              },
            },
            contact: {
              type: 'document',
              dynamic: false,
              fields: { pii: { type: 'document', dynamic: false, fields: { displayName: [{ type: 'string', analyzer: 'lucene.standard' }, autocomplete] } } },
            },
          },
        },
      },
    });
  });
});
