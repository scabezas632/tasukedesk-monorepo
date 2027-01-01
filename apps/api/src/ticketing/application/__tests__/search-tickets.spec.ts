import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeMetrics } from '../../../../test/fakes/fake-metrics.js';
import { FakeSearchIndexCatalog } from '../../../../test/fakes/fake-search-index-catalog.js';
import { FakeTicketSearch } from '../../../../test/fakes/fake-ticket-search.js';
import { FakeSlaTermsDirectory, FakeStatusDirectory, FakeTopicDirectory } from '../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryMessageRepository } from '../../../../test/in-memory/in-memory-message.repository.js';
import { InMemoryTicketListReader } from '../../../../test/in-memory/in-memory-ticket-list.reader.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryTicketSearchSettings } from '../../../../test/in-memory/in-memory-ticket-search-settings.js';
import { InMemoryTicketSearch } from '../../../../test/in-memory/in-memory-ticket-search.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { GaugeReadTimeoutError } from '../../../shared/application/metrics.js';
import type { TimeLimit } from '../../../shared/application/metrics.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { InvalidSearchTextError, InvalidTicketQueryError, TicketListNotAllowedError } from '../../domain/ticketing.errors.js';
import { OriginCustomers } from '../origin-customers.js';
import type { EscalatedTicketsReader } from '../ports/escalated-tickets.reader.js';
import type { OriginTicket } from '../ports/origin-ticket.reader.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TicketListFilters } from '../ticket-list-filters.js';
import { TicketSlaReadout } from '../ticket-sla-readout.js';
import { ATLAS_SEARCH_MAX_MS, SEARCH_CATALOG_MAX_MS, SEARCH_CATALOG_RETRY_MS, SEARCH_RESULT_CAP, SearchTickets, TICKET_SEARCH_DURATION, TICKET_SEARCHES } from '../search-tickets.js';
import type { SearchTicketsQuery } from '../search-tickets.js';
import { encodeSearchCursor } from '../search-tickets-cursor.js';

const PRODUCT = '00000000-0000-7000-8000-0000000005aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000005bb';
const TEAM = '00000000-0000-7000-8000-0000000005b1';
const STATUS = '00000000-0000-7000-8000-0000000005c1';
const JANE = '00000000-0000-7000-8000-0000000005c9';
const ADA = '00000000-0000-7000-8000-0000000005e1';
const INDEX = 'tickets_search';
const MESSAGES_INDEX = 'messages_search';
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();
/** What the agent types in the tests: personal data that must never reach a log line or a metric. */
const SECRET = 'reembolso';

const agent = (role: ProductRole | null, tenantId = TEST_TENANT_ID): ActorRef => ({
  type: 'AGENT',
  tenantId,
  agentId: ADA,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds: [TEAM],
});
const ada = agent('AGENT');

/** No escalation takes a ticket anywhere: the search reads the inbox scope, never a history's. */
const noEscalations: EscalatedTicketsReader = {
  teamsOf: () => Promise.resolve([]),
  ticketsEscalatedTo: () => Promise.resolve(new Set<string>()),
  ticketIdsEscalatedTo: () => Promise.resolve([]),
} as unknown as EscalatedTicketsReader;

describe('SearchTickets (ADR-0082 §3, §5: text search over the tickets an agent may list)', () => {
  let tickets: InMemoryTicketRepository;
  let reader: InMemoryTicketListReader;
  let text: FakeTicketSearch;
  let atlas: FakeTicketSearch;
  let settings: InMemoryTicketSearchSettings;
  let catalog: FakeSearchIndexCatalog;
  let clock: FakeClock;
  let logger: FakeAppLogger;
  let metrics: FakeMetrics;
  let timeLimit: TimeLimit;
  let search: SearchTickets;
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let sequence = 0;

  const seed = async (override: Partial<TicketSnapshot> & { minutes?: number } = {}): Promise<string> => {
    sequence += 1;
    const { minutes = sequence, ...rest } = override;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: JANE,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    const snapshot: TicketSnapshot = { ...opened.toSnapshot(), version: 0, createdAt: new Date(T0 + minutes * 60_000), ...rest };
    expectOk(await tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };
  const run = (query: Partial<SearchTicketsQuery> = {}) => search.execute({ actor: ada, text: SECRET, ...query });
  const chooseAtlas = (status: 'ready' | 'outdated' | 'building' | 'failed' = 'ready') => {
    settings.setting = { engine: 'atlas', updatedAt: new Date(T0), updatedBy: ADA };
    catalog.statuses.set(INDEX, status);
    catalog.statuses.set(MESSAGES_INDEX, status);
  };

  /** ADR-0147: the ticket an internal request came from, as the store would answer it; none unless a test says so. */
  let originOf: (ticketId: string) => OriginTicket | undefined;

  beforeEach(() => {
    originOf = () => undefined;
    tickets = new InMemoryTicketRepository();
    reader = new InMemoryTicketListReader(tickets);
    const inner = new InMemoryTicketSearch(tickets, new InMemoryMessageRepository());
    text = new FakeTicketSearch(inner, 'text');
    atlas = new FakeTicketSearch(inner, 'atlas');
    settings = new InMemoryTicketSearchSettings();
    catalog = new FakeSearchIndexCatalog();
    clock = new FakeClock(new Date(T0));
    logger = new FakeAppLogger();
    metrics = new FakeMetrics();
    timeLimit = (work) => work;
    const statuses = new FakeStatusDirectory();
    statuses.set(PRODUCT, STATUS, 'NEW');
    const sla = new TicketSlaReadout(new FakeSlaTermsDirectory(), clock);
    search = new SearchTickets({
      reader,
      filters: new TicketListFilters(new FakeTopicDirectory(), new TicketAccessPolicy(), noEscalations, statuses, sla),
      sla,
      originCustomers: new OriginCustomers({ originsOf: (ids) => Promise.resolve(new Map(ids.flatMap((id) => { const found = originOf(id); return found === undefined ? [] : [[id, found] as const]; }))) }, new TicketAccessPolicy()),
      settings,
      catalog,
      indexes: [
        { name: INDEX, definition: {} },
        { name: MESSAGES_INDEX, definition: {} },
      ],
      engines: { text, atlas },
      clock,
      logger,
      metrics,
      timeLimit: (work, limitMs) => timeLimit(work, limitMs),
    });
  });

  it('names the customer an internal request is about, as the list does (ADR-0147)', async () => {
    const request = await seed({ source: 'INTERNAL', subject: `${SECRET} request` });
    const plain = await seed({ subject: `${SECRET} plain` });
    originOf = (id) => (id === request ? { ticketId: plain, source: 'EMAIL', productId: PRODUCT, contact: { contactId: JANE, displayName: 'Carla Customer', companyId: null } } : undefined);
    const page = expectOk(await run());
    expect(page.items.map((item) => [item.id, item.originCustomer]).sort()).toEqual([[request, { displayName: 'Carla Customer', companyId: null, contactId: JANE }], [plain, undefined]].sort());
  });

  describe('who may search, and what they typed', () => {
    it('is for agents only, like the list: a customer is refused and nothing is searched', async () => {
      const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: JANE, productId: PRODUCT } as unknown as ActorRef;
      expectErr(await run({ actor: customer }), TicketListNotAllowedError);
      expect(text.asked).toHaveLength(0);
    });

    it.each([
      ['two characters', 'ab'],
      ['only blanks around two characters', '   ab  \n'],
      ['201 characters', 'a'.repeat(201)],
      ['nothing', ''],
    ])('refuses %s, without searching', async (_, typed) => {
      expectErr(await run({ text: typed }), InvalidSearchTextError);
      expect(text.asked).toHaveLength(0);
    });

    it('searches the text trimmed and in NFC, counting characters from 3 to 200', async () => {
      await seed({ subject: 'Café frío' });
      expectOk(await run({ text: '  café  ' }));
      expect(text.asked[0]?.text).toBe('café');
      expectOk(await run({ text: 'abc' }));
      expectOk(await run({ text: 'é'.repeat(200) }));
    });

    it.each([0, 51, 2.5])('refuses a page of %s tickets (1 to 50)', async (limit) => {
      expect(expectErr(await run({ limit }), InvalidTicketQueryError).field).toBe('limit');
    });

    it.each(['nope', encodeSearchCursor(SEARCH_RESULT_CAP), Buffer.from('["s",-25]').toString('base64url')])('refuses a cursor it did not make, or past the cap: %s', async (cursor) => {
      expect(expectErr(await run({ cursor }), InvalidTicketQueryError).field).toBe('cursor');
    });

    it('refuses a filter the list refuses, naming it', async () => {
      expect(expectErr(await run({ productId: 'not-an-id' }), InvalidTicketQueryError).field).toBe('productId');
    });
  });

  describe('what the agent gets', () => {
    it('the tickets that match, most relevant first, as rows of the list (the requester without an address), never degraded with the text indexes', async () => {
      const one = await seed({ minutes: 1, subject: 'Reembolso pendiente' });
      const both = await seed({ minutes: 2, subject: 'Reembolso de la factura' });
      await seed({ minutes: 3, subject: 'Otra cosa' });
      const page = expectOk(await run({ text: 'factura reembolso' }));
      expect(page.items.map((item) => item.id)).toEqual([both, one]);
      expect(page.items[0]).toMatchObject({ productId: PRODUCT, ownerTeamId: TEAM, statusCategory: 'NEW', subject: 'Reembolso de la factura', contact: { contactId: JANE, displayName: 'Jane Doe', companyId: null } });
      expect(JSON.stringify(page)).not.toContain('jane@acme.example.com');
      expect(page).toMatchObject({ degraded: false, truncated: false });
      expect(page.nextCursor).toBeUndefined();
    });

    it('applies the scope and the filters of the list: what the agent may not list is never found', async () => {
      const mine = await seed({ subject: 'Reembolso' });
      await seed({ subject: 'Reembolso', productId: OTHER_PRODUCT });
      expect(expectOk(await run()).items.map((item) => item.id)).toEqual([mine]);
      expect(expectOk(await run({ statusCategories: ['OPEN'] })).items).toEqual([]);
      expect(text.asked[1]).toMatchObject({ statusCategories: ['OPEN'], scope: { memberProductIds: [PRODUCT] } });
    });

    // ADR-0191 §5: finding a ticket by words that are withheld would tell them.
    it('finds no frozen ticket for an agent, and does for the privacy officer, never through an assistant', async () => {
      const whole = await seed({ subject: 'Reembolso' });
      const frozen = await seed({ subject: 'Reembolso', frozenAt: new Date('2027-01-09T12:00:00.000Z') });
      const officer = { ...ada, privacyOfficer: true } as ActorRef;
      const foundBy = async (query: Partial<SearchTicketsQuery>) => expectOk(await run(query)).items.map((item) => item.id).sort();
      expect(await foundBy({})).toEqual([whole]);
      expect(await foundBy({ actor: officer })).toEqual([whole, frozen].sort());
      expect(await foundBy({ actor: officer, restriction: { messages: { visibility: 'PUBLIC', productIds: [PRODUCT] } } })).toEqual([whole]);
      expect(text.asked.map(({ withoutFrozen }) => withoutFrozen)).toEqual([true, undefined, true]);
    });

    // ADR-0104 §6: the restriction of the MCP reaches the engine as it was given; the panel's search never has one.
    it('hands the engine the restriction of a restricted search, and none to the panel', async () => {
      await seed({ subject: 'Reembolso' });
      expectOk(await run());
      const restriction = { messages: { visibility: 'PUBLIC', productIds: [PRODUCT] } } as const;
      expectOk(await run({ restriction }));
      expect(text.asked[0]).not.toHaveProperty('restriction');
      expect(text.asked[1]?.restriction).toEqual(restriction);
    });

    it('answers nothing, without searching, to an agent with no role in any product', async () => {
      await seed({ subject: 'Reembolso' });
      expect(expectOk(await run({ actor: agent(null) }))).toEqual({ items: [], degraded: false, truncated: false });
      expect(text.asked).toHaveLength(0);
    });

    it('pages the matches with an opaque cursor, asking the engine for one more than the cap every time', async () => {
      for (let i = 0; i < 30; i += 1) await seed({ subject: 'Reembolso' });
      const first = expectOk(await run());
      expect(first.items).toHaveLength(25);
      expect(first.nextCursor).toEqual(expect.any(String));
      const second = expectOk(await run({ cursor: first.nextCursor as string }));
      expect(second.items).toHaveLength(5);
      expect(second.nextCursor).toBeUndefined();
      expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(30);
      expect(text.asked.map((criteria) => criteria.limit)).toEqual([SEARCH_RESULT_CAP + 1, SEARCH_RESULT_CAP + 1]);
      expect(expectOk(await run({ limit: 50 })).items).toHaveLength(30);
    });

    it('says the answer was truncated when the text indexes stopped at their cap of messages (ADR-0082 §6 phase B), not degraded', async () => {
      text.capped = true;
      const id = await seed({ subject: 'Reembolso' });
      const page = expectOk(await run());
      expect(page.items.map((item) => item.id)).toEqual([id]);
      expect(page).toMatchObject({ degraded: false, truncated: true });
      expect(logger.infos).toContainEqual({ event: 'ticket_searched', fields: expect.objectContaining({ engine: 'text', count: 1, truncated: true }) });
    });

    it('stops at 200 matches and says the answer was truncated', async () => {
      for (let i = 0; i < 205; i += 1) await seed({ subject: 'Reembolso' });
      const seen: string[] = [];
      let cursor: string | undefined;
      let pages = 0;
      do {
        const page = expectOk(await run({ limit: 50, ...(cursor === undefined ? {} : { cursor }) }));
        expect(page.truncated).toBe(true);
        seen.push(...page.items.map((item) => item.id));
        cursor = page.nextCursor;
        pages += 1;
      } while (cursor !== undefined);
      expect(pages).toBe(4);
      expect(new Set(seen).size).toBe(200);
      expect(SEARCH_RESULT_CAP).toBe(200);
    });

    it('drops a match the list no longer shows when its row is read', async () => {
      await seed({ subject: 'Reembolso' });
      const read = reader.rowsByIds.bind(reader);
      const rowsByIds = vi.spyOn(reader, 'rowsByIds').mockImplementation((criteria, asked) => {
        tickets.clear(); // between the search and the read, the ticket is gone (moved out of the scope, say): the reader answers what it still lets through
        return read(criteria, asked);
      });
      expect(expectOk(await run()).items).toEqual([]);
      expect(rowsByIds).toHaveBeenCalledTimes(1);
    });
  });

  describe('which engine answers (ADR-0082 §2, §3)', () => {
    it('uses the text indexes when the organization never chose, without asking the catalog', async () => {
      const status = vi.spyOn(catalog, 'status');
      await seed({ subject: 'Reembolso' });
      expect(expectOk(await run()).degraded).toBe(false);
      expect(atlas.asked).toHaveLength(0);
      expect(status).not.toHaveBeenCalled();
    });

    it('uses Atlas Search when it was chosen and its index is ready', async () => {
      chooseAtlas('ready');
      const id = await seed({ subject: 'Reembolso' });
      const page = expectOk(await run());
      expect(page).toMatchObject({ degraded: false, truncated: false });
      expect(page.items.map((item) => item.id)).toEqual([id]);
      expect(atlas.asked).toHaveLength(1);
      expect(text.asked).toHaveLength(0);
    });

    it.each(['building', 'failed'] as const)('falls back to the text indexes, degraded, while the index is %s', async (status) => {
      chooseAtlas(status);
      const id = await seed({ subject: 'Reembolso' });
      const page = expectOk(await run());
      expect(page).toMatchObject({ degraded: true });
      expect(page.items.map((item) => item.id)).toEqual([id]);
      expect(atlas.asked).toHaveLength(0);
    });

    // ADR-0082 §6 phase B: Atlas answers only when it can search the messages too.
    it.each(['building', 'missing', 'failed'] as const)('falls back, not ready, while the tickets index is ready and the messages index is %s', async (status) => {
      chooseAtlas('ready');
      catalog.statuses.set(MESSAGES_INDEX, status);
      await seed({ subject: 'Reembolso' });
      expect(expectOk(await run())).toMatchObject({ degraded: true });
      expect(atlas.asked).toHaveLength(0);
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback: 'not_ready', outcome: 'ok' })).toBe(1);
    });

    // ADR-0082 phase C, C3 review (R3-outdated-autocomplete-unindexed): an outdated index may lack paths the query uses, so Atlas could refuse it.
    it.each([INDEX, MESSAGES_INDEX])('falls back, degraded and outdated, while the %s index is outdated', async (outdated) => {
      chooseAtlas('ready');
      catalog.statuses.set(outdated, 'outdated');
      const id = await seed({ subject: 'Reembolso' });
      const page = expectOk(await run());
      expect(page).toMatchObject({ degraded: true });
      expect(page.items.map((item) => item.id)).toEqual([id]);
      expect(atlas.asked).toHaveLength(0);
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback: 'outdated', outcome: 'ok' })).toBe(1);
    });

    it('falls back, not ready, when one index is outdated and the other is still building', async () => {
      chooseAtlas('outdated');
      catalog.statuses.set(MESSAGES_INDEX, 'building');
      await seed({ subject: 'Reembolso' });
      expect(expectOk(await run())).toMatchObject({ degraded: true });
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback: 'not_ready', outcome: 'ok' })).toBe(1);
    });

    it('asks Atlas once both indexes are ready', async () => {
      chooseAtlas('ready');
      await seed({ subject: 'Reembolso' });
      expect(expectOk(await run())).toMatchObject({ degraded: false });
      expect(atlas.asked).toHaveLength(1);
    });

    it('keeps where the index stands for a minute per organization, then asks again', async () => {
      chooseAtlas('building');
      const status = vi.spyOn(catalog, 'status');
      await run();
      catalog.statuses.set(INDEX, 'ready');
      catalog.statuses.set(MESSAGES_INDEX, 'ready');
      clock.advance({ seconds: 59 });
      expect(expectOk(await run()).degraded).toBe(true);
      expect(status).toHaveBeenCalledTimes(2); // one read per index
      await run({ actor: agent('AGENT', OTHER_TENANT_ID) }); // another organization asks on its own
      expect(status).toHaveBeenCalledTimes(4);
      clock.advance({ seconds: 2 });
      expect(expectOk(await run()).degraded).toBe(false);
      expect(status).toHaveBeenCalledTimes(6);
    });

    // T5 review (R3-catalog-unbounded): an outage of the catalog is remembered briefly, so every search does not pay its round trip; then it is asked again.
    it('falls back, degraded, when the catalog cannot be read, keeps that for a few seconds, then asks it again', async () => {
      chooseAtlas('ready');
      const status = vi.spyOn(catalog, 'status').mockRejectedValueOnce(new Error('network'));
      expect(expectOk(await run()).degraded).toBe(true);
      clock.advance({ milliseconds: SEARCH_CATALOG_RETRY_MS - 1 });
      expect(expectOk(await run()).degraded).toBe(true);
      expect(status).toHaveBeenCalledTimes(2); // one read per index, the first of them failed
      expect(logger.warnings.filter((line) => line.event === 'ticket_search_fell_back').map((line) => line.fields.reason)).toEqual(['catalog_failed', 'catalog_failed']);
      clock.advance({ milliseconds: 1 });
      expect(expectOk(await run()).degraded).toBe(false);
      expect(status).toHaveBeenCalledTimes(4);
    });

    // T5 review (R3-catalog-unbounded): the catalog is a round trip to the store too, bounded like the Atlas query, so a hung one never holds a search.
    it('falls back, degraded, when the catalog does not answer in time, and never asks Atlas', async () => {
      chooseAtlas('ready');
      vi.spyOn(catalog, 'status').mockReturnValue(new Promise(() => undefined)); // never answers
      const limits: number[] = [];
      timeLimit = (work, limitMs) => {
        limits.push(limitMs);
        return limitMs === SEARCH_CATALOG_MAX_MS ? Promise.reject(new GaugeReadTimeoutError(limitMs)) : work;
      };
      const id = await seed({ subject: 'Reembolso' });
      const page = expectOk(await run());
      expect(page).toMatchObject({ degraded: true });
      expect(page.items.map((item) => item.id)).toEqual([id]);
      expect(limits).toEqual([SEARCH_CATALOG_MAX_MS]);
      expect(atlas.asked).toHaveLength(0);
      // T6/T7 review (R3-timeout-label-ambiguous): its own label, apart from an Atlas query that timed out (`timeout`).
      expect(logger.warnings).toContainEqual({ event: 'ticket_search_fell_back', fields: expect.objectContaining({ reason: 'catalog_timeout' }) });
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback: 'catalog_timeout', outcome: 'ok' })).toBe(1);
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback: 'timeout', outcome: 'ok' })).toBe(0);
    });

    it.each([
      ['the store has no Atlas Search', Object.assign(new Error('The store cannot run an Atlas Search query'), { name: 'SearchUnavailableError' }), 'unavailable'],
      ['Atlas Search fails', new Error('boom'), 'failed'],
    ])('falls back to the text indexes in the same request, degraded, when %s', async (_, failure, reason) => {
      chooseAtlas('ready');
      atlas.failure = failure;
      const id = await seed({ subject: 'Reembolso' });
      const page = expectOk(await run());
      expect(page).toMatchObject({ degraded: true });
      expect(page.items.map((item) => item.id)).toEqual([id]);
      expect(logger.warnings).toContainEqual({ event: 'ticket_search_fell_back', fields: expect.objectContaining({ reason }) });
    });

    // T6/T7 review (R3-timeout-label-ambiguous): the catalog answers here, so `timeout` is the Atlas query's (before, both timed out under one label).
    it('falls back when Atlas Search does not answer in time', async () => {
      chooseAtlas('ready');
      const limits: number[] = [];
      timeLimit = (work, limitMs) => {
        limits.push(limitMs);
        if (limitMs === SEARCH_CATALOG_MAX_MS) return work;
        void work.catch(() => undefined);
        return Promise.reject(new GaugeReadTimeoutError(limitMs));
      };
      await seed({ subject: 'Reembolso' });
      expect(expectOk(await run())).toMatchObject({ degraded: true });
      expect(limits).toEqual([SEARCH_CATALOG_MAX_MS, ATLAS_SEARCH_MAX_MS]);
      expect(atlas.asked).toHaveLength(1);
      expect(logger.warnings).toContainEqual({ event: 'ticket_search_fell_back', fields: expect.objectContaining({ reason: 'timeout' }) });
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback: 'timeout', outcome: 'ok' })).toBe(1);
    });

    // Review follow-up of T3: Atlas cuts its candidates at 1,000 before the filters of the list narrow them. A short answer from a capped engine may be
    // missing matches the text indexes would find with the filters in the query, so the search is run there instead.
    it('runs the text indexes, degraded, when Atlas stopped at its candidate cap and answered fewer than asked', async () => {
      chooseAtlas('ready');
      atlas.capped = true;
      const id = await seed({ subject: 'Reembolso' });
      const page = expectOk(await run());
      expect(page).toMatchObject({ degraded: true });
      expect(page.items.map((item) => item.id)).toEqual([id]);
      expect(text.asked).toHaveLength(1);
      expect(logger.warnings).toContainEqual({ event: 'ticket_search_fell_back', fields: expect.objectContaining({ reason: 'candidate_cap' }) });
    });

    it('keeps the Atlas answer when it stopped at its cap but filled what was asked', async () => {
      chooseAtlas('ready');
      atlas.capped = true;
      for (let i = 0; i < SEARCH_RESULT_CAP + 1; i += 1) await seed({ subject: 'Reembolso' });
      expect(expectOk(await run())).toMatchObject({ degraded: false, truncated: true });
      expect(text.asked).toHaveLength(0);
    });

    it('lets a failure of the text indexes through: there is nothing to fall back to', async () => {
      text.failure = new Error('down');
      await expect(run()).rejects.toThrow('down');
    });

    // T5 review (R3-failed-search-unreported): a search that fails is measured and logged too (engine, fallback, class of the error), never the text.
    it.each([
      ['the text indexes were chosen', false, 'none'],
      ['Atlas failed and the text indexes were the fallback', true, 'failed'],
    ] as const)('measures and logs a search that fails when %s', async (_, atlasFirst, fallback) => {
      if (atlasFirst) {
        chooseAtlas('ready');
        atlas.failure = new Error('boom');
      }
      text.failure = new TypeError(`down ${SECRET}`);
      await expect(run()).rejects.toThrow('down');
      expect(logger.errors).toEqual([{ event: 'ticket_search_failed', fields: { engine: 'text', fallback, errorName: 'TypeError', durationMs: 0 } }]);
      expect(logger.infos).toEqual([]);
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback, outcome: 'failed' })).toBe(1);
      expect(metrics.observed(TICKET_SEARCH_DURATION, { engine: 'text', outcome: 'failed' })).toEqual([0]);
      expect(JSON.stringify([logger.lines(), logger.errors, metrics.seriesKeys()])).not.toContain(SECRET);
    });
  });

  // ADR-0082 §7: the engine, the fallback, the duration and the count may be told; the text never.
  describe('what it tells operations', () => {
    it('logs and measures the engine, the fallback, the duration and the count, and never the text', async () => {
      chooseAtlas('building');
      await seed({ subject: `Reembolso ${SECRET}` });
      const searched = vi.spyOn(atlas, 'search');
      expectOk(await run({ text: `${SECRET} urgente` }));
      expect(searched).not.toHaveBeenCalled();
      expect(logger.infos).toEqual([{ event: 'ticket_searched', fields: { engine: 'text', degraded: true, fallback: 'not_ready', count: 1, truncated: false, durationMs: 0 } }]);
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback: 'not_ready', outcome: 'ok' })).toBe(1);
      expect(metrics.observed(TICKET_SEARCH_DURATION, { engine: 'text', outcome: 'ok' })).toEqual([0]);
      const told = JSON.stringify([logger.lines(), logger.errors, metrics.seriesKeys()]);
      expect(told).not.toContain(SECRET);
      expect(told).not.toContain('urgente');
    });

    it('never tells the text of a refused search either: no line, and an error that does not repeat it', async () => {
      const refused = expectErr(await run({ text: 'x'.repeat(201) }), InvalidSearchTextError);
      expect(`${refused.message} ${JSON.stringify(refused)}`).not.toContain('xxx');
      expect([...logger.lines(), ...logger.errors]).toEqual([]);
      expect(metrics.seriesKeys()).toEqual([]);
    });

    it('measures a search that needed no fallback with the fallback `none`', async () => {
      await run();
      expect(metrics.count(TICKET_SEARCHES, { engine: 'text', fallback: 'none', outcome: 'ok' })).toBe(1);
    });
  });
});
