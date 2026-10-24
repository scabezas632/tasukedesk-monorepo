import { describe, expect, it, vi } from 'vitest';
import { SearchUnavailableError } from '../../../../shared/infrastructure/persistence/search-unavailable.js';
import type { ScopedSearch, SearchHit, TenantScopedCollection } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { TicketVisibilityScope } from '../../../application/ports/ticket-list.reader.js';
import type { TicketSearchCriteria } from '../../../application/ports/ticket-search.js';
import { ATLAS_SEARCH_CANDIDATES, AtlasTicketSearch } from '../atlas-ticket-search.js';
import { ticketListFilter } from '../mongo-ticket-list.reader.js';
import { TICKETS_SEARCH_INDEX } from '../ticket-search-index.js';
import type { TicketDoc } from '../ticket.schema.js';

const PRODUCT_A = '00000000-0000-7000-8000-0000000003aa';
const PRODUCT_B = '00000000-0000-7000-8000-0000000003bb';
const TEAM = '00000000-0000-7000-8000-0000000003b1';
const [T1, T2, T3, T4] = ['00000000-0000-7000-8000-0000000003d1', '00000000-0000-7000-8000-0000000003d2', '00000000-0000-7000-8000-0000000003d3', '00000000-0000-7000-8000-0000000003d4'];
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();

const supervisor: TicketVisibilityScope = { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A, PRODUCT_B], teamIds: [TEAM] };

/**
 * A chokepoint that answers `hits` (id, score) to the search and, to the `find` by id, the rows of `stored` (id, minutes after T0) among the ids asked, in the
 * order of `stored`: the store has no order of its own for an `$in`.
 */
function fakeTickets(hits: ReadonlyArray<readonly [string, number]>, stored: ReadonlyArray<readonly [string, number]> = hits.map(([id], i) => [id, i]), failure?: Error) {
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
        const and = filter.$and as Array<{ _id?: { $in: Array<{ toUUID(): { toHexString(dashes: boolean): string } }> } }>;
        const asked = new Set(and.flatMap((clause) => clause._id?.$in.map((id) => id.toUUID().toHexString(true)) ?? []));
        return Promise.resolve(stored.filter(([id]) => asked.has(id)).map(([id, minutes]) => ({ _id: toBinary(id), createdAt: new Date(T0 + minutes * 60_000) })));
      }),
    },
  };
  return { search: new AtlasTicketSearch(tickets as unknown as TenantScopedCollection<TicketDoc>), searches, finds, tickets };
}

const criteria = (override: Partial<TicketSearchCriteria> = {}): TicketSearchCriteria => ({ scope: supervisor, text: 'factura reembolso', limit: 50, ...override });

describe('AtlasTicketSearch (ADR-0082 §1, §5)', () => {
  it('searches the Atlas index of the tickets, in the visible products, for up to 1,000 candidates: typos and prefixes in the subject and the excerpt, words of the number', async () => {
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

describe('TICKETS_SEARCH_INDEX', () => {
  // A contract of its own (ADR-0082 §4): Atlas Search indexes are not in `listIndexes`, so the index audit never sees this one.
  it('is a static index with the tenant and the product as UUID filters, the subject and the excerpt in Spanish with autocomplete, and the number', () => {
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
          },
        },
      },
    });
  });
});
