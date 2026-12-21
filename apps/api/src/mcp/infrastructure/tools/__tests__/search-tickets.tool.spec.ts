import { MCP_SEARCH_MAX_ROWS, MCP_TEXT_SEARCH_NOTICE, MCP_TOOL_ROWS, searchTicketsToolResultSchema } from '@tasuke/contracts';
import { trace } from '@opentelemetry/api';
import type { Span, Tracer } from '@opentelemetry/api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { InMemoryTicketFactsReader } from '../../../../../test/in-memory/in-memory-ticket-facts.reader.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, None, Ok, Some } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { TicketListItem } from '../../../../ticketing/application/list-tickets.js';
import { InvalidTicketQueryError } from '../../../../ticketing/domain/ticketing.errors.js';
import { SearchTicketFacts } from '../../../application/search-ticket-facts.js';
import type { SearchTicketFactsError, TicketRowFactsView, TicketSearchFilters, TicketSearchView } from '../../../application/search-ticket-facts.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { searchTicketsTool } from '../search-tickets.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com' };

const row: TicketRowFactsView = {
  ticketId: TICKET,
  productId: PRODUCT,
  number: 'BIL-7',
  productName: 'Billing',
  subject: "Invoice for [customer's e-mail]",
  contactName: 'Jane Doe',
  companyName: 'Acme',
  statusName: 'Abierto',
  statusCategory: 'OPEN',
  priority: 'HIGH',
  topicName: null,
  assigneeName: 'Ana',
  sla: { firstResponse: 'BREACHED', resolution: 'AT_RISK' },
};

/** ADR-0077 §2–§3: `search_tickets` through the protocol core: closed arguments, facts only, at most 10 rows and the link «ver todo en el panel». */
describe('the search_tickets tool', () => {
  let asked: { actor: ActorRef; client: string; scopes?: readonly string[] | undefined; filters: TicketSearchFilters }[];
  let answer: Result<TicketSearchView, SearchTicketFactsError>;
  let listsTicketData: boolean;
  let server: McpToolServer;

  beforeEach(() => {
    asked = [];
    answer = Ok({ tickets: [row], productId: null, nextCursor: null });
    listsTicketData = false;
    server = new McpToolServer([searchTicketsTool({ execute: (q) => (asked.push(q), Promise.resolve(answer)), listsTicketDataFor: () => Promise.resolve(listsTicketData) })], {
      clock: new FakeClock(),
      logger: new FakeAppLogger(),
      version: '1.0.0',
    });
  });

  type CallResult = { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } };
  const call = async (args: unknown, context: McpCallContext = ctx) =>
    ((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_tickets', arguments: args } }, context)) as unknown as CallResult).result;

  it('is listed read-only, with a title and its closed input schema', async () => {
    const listed = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; title: string; annotations: Record<string, unknown>; inputSchema: { additionalProperties: boolean } }[] } };

    expect(listed.result.tools).toHaveLength(1);
    expect(listed.result.tools[0]).toMatchObject({ name: 'search_tickets', title: 'Search tickets', annotations: { title: 'Search tickets', readOnlyHint: true, destructiveHint: false }, inputSchema: { additionalProperties: false } });
  });

  it('hands the parsed filters to the query as the agent of the call, and answers each row as facts with its link', async () => {
    const result = await call({ statusCategories: ['OPEN'], assignedToMe: true });

    expect(asked).toEqual([{ actor, client: 'claude', scopes: undefined, filters: { statusCategories: ['OPEN'], assignedToMe: true } }]);
    expect(result.isError).toBe(false);
    expect(searchTicketsToolResultSchema.parse(result.structuredContent).tickets).toEqual([
      {
        number: 'BIL-7',
        product: 'Billing',
        subject: "Invoice for [customer's e-mail]",
        contact: { name: 'Jane Doe', company: 'Acme' },
        status: { name: 'Abierto', category: 'OPEN' },
        priority: 'HIGH',
        topic: null,
        assignee: 'Ana',
        sla: { firstResponse: 'BREACHED', resolution: 'AT_RISK' },
        url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`,
      },
    ]);
  });

  it.each([
    // ADR-0159 §2: with nothing in its address the panel opens on the active tickets, so a link to every status names them all; any filter already means every status.
    [{}, 'https://desk.example.com/inbox?status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED'],
    [{ assignedToMe: true }, 'https://desk.example.com/assigned?status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED'],
    [{ breached: true }, 'https://desk.example.com/inbox?breached=true'],
    [{ statusCategories: ['OPEN', 'ON_HOLD'], priorities: ['URGENT'], breached: true }, 'https://desk.example.com/inbox?status=OPEN&status=ON_HOLD&priority=URGENT&breached=true'],
    // The panel's address has no filter for the number (its `q` is the text search box) nor for «SLA en riesgo»: the link shows more, never text.
    [{ number: 'BIL-7', slaAtRisk: true }, 'https://desk.example.com/inbox?status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED'],
  ])('links «ver todo en el panel» with the filters the panel address can carry: %j', async (args, url) => {
    expect(searchTicketsToolResultSchema.parse((await call(args)).structuredContent).url).toBe(url);
  });

  it('names the product in the link by its id, as the panel reads it', async () => {
    answer = Ok({ tickets: [], productId: PRODUCT, nextCursor: null });

    expect(searchTicketsToolResultSchema.parse((await call({ product: 'BIL' })).structuredContent).url).toBe(`https://desk.example.com/inbox?status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED&product=${PRODUCT}`);
  });

  // ADR-0104 §6: words to search, listed to every caller (what they may match is the use case's), never in the link and never with an exact number.
  describe('the text (ADR-0104 §6)', () => {
    it('lists the text and hands it, trimmed and in NFC, to the query with the other filters', async () => {
      const listed = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { inputSchema: { properties: Record<string, unknown> } }[] } };
      expect(Object.keys(listed.result.tools[0]?.inputSchema.properties ?? {})).toContain('text');

      await call({ text: '  e\u0301xito  ', priorities: ['HIGH'] });

      expect(asked).toEqual([{ actor, client: 'claude', scopes: undefined, filters: { text: 'éxito', priorities: ['HIGH'] } }]);
    });

    it('never puts the text in the link «ver todo en el panel»: it is personal data, and an address reaches access logs', async () => {
      const url = searchTicketsToolResultSchema.parse((await call({ text: 'CANARY factura', priorities: ['URGENT'] })).structuredContent).url;

      expect(url).toBe('https://desk.example.com/inbox?priority=URGENT');
      expect(url).not.toContain('CANARY');
    });

    it.each([[{ text: 'ab' }], [{ text: 'factura', number: 'BIL-7' }]])('refuses %j before the query is asked', async (args) => {
      expect((await call(args)).isError).toBe(true);
      expect(asked).toEqual([]);
    });
  });

  describe('the ticket data filters (ADR-0104 §6)', () => {
    const inputOf = async (): Promise<string[]> =>
      Object.keys(((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { inputSchema: { properties: Record<string, unknown> } }[] } }).result.tools[0]?.inputSchema.properties ?? {});
    const message = (args: unknown) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_tickets', arguments: args } });

    it('lists them only to a caller who may receive the ticket data in one of their products', async () => {
      expect(await inputOf()).not.toContain('tags');
      listsTicketData = true;
      expect(await inputOf()).toEqual(expect.arrayContaining(['product', 'tags', 'companyTags', 'fields']));
    });

    it('hands them to the query with the caller and the scopes of the call', async () => {
      const scoped = { ...ctx, scopes: ['mcp:tickets', 'mcp:ticket-data'] };
      const filters = { product: 'BIL', tags: ['VIP'], companyTags: ['Churn risk'], fields: [{ key: 'plan', op: 'is', value: 'pro' }] };

      expect((await call(filters, scoped)).isError).toBe(false);
      expect(asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:ticket-data'], filters }]);
    });

    it('needs mcp:ticket-data for a call that names any of them, and nothing more for one that does not', () => {
      expect(server.scopesRequiredBy(message({ product: 'BIL', tags: ['VIP'] }))).toEqual(['mcp:ticket-data']);
      expect(server.scopesRequiredBy(message({ product: 'BIL', companyTags: ['VIP'] }))).toEqual(['mcp:ticket-data']);
      expect(server.scopesRequiredBy(message({ product: 'BIL', fields: [] }))).toEqual(['mcp:ticket-data']);
      expect(server.scopesRequiredBy(message({ product: 'BIL', statusCategories: ['OPEN'] }))).toEqual([]);
    });

    it('carries them into the link «ver todo en el panel» as the panel address takes them: ids and clauses, never names', async () => {
      const field = '00000000-0000-7000-8000-00000000ff01';
      answer = Ok({ tickets: [], productId: PRODUCT, nextCursor: null, ticketData: { tagIds: ['t1', 't2'], companyTagIds: ['c1'], customFields: [`${field}:is:a:b`] } });

      const url = searchTicketsToolResultSchema.parse((await call({ product: 'BIL', tags: ['VIP', 'Churn'], companyTags: ['Acme'], fields: [{ key: 'plan', op: 'is', value: 'a:b' }] })).structuredContent).url;

      const link = new URL(url ?? '');
      expect([link.pathname, link.searchParams.getAll('tag'), link.searchParams.getAll('companyTag'), link.searchParams.getAll('field'), link.searchParams.get('product')]).toEqual([
        '/inbox',
        ['t1', 't2'],
        ['c1'],
        [`${field}:is:a:b`],
        PRODUCT,
      ]);
      expect(url).not.toMatch(/VIP|Churn|Acme/u);
    });

    it('refuses them without the product before the query is asked', async () => {
      expect((await call({ tags: ['VIP'] })).isError).toBe(true);
      expect(asked).toEqual([]);
    });
  });

  // ADR-0128 §1-§2: the size of the page and the cursor, the date ranges of §4, and where the next page begins.
  describe('the pages (ADR-0128)', () => {
    const ranges = { createdFrom: '2026-11-01T03:00:00Z', createdTo: '2026-12-01T03:00:00-03:00', solvedFrom: '2026-11-15T03:00:00.000Z', solvedTo: '2026-11-20T03:00:00Z' };

    it('hands the page size, the cursor and the date ranges to the query, and answers the next cursor without a notice', async () => {
      answer = Ok({ tickets: [row], productId: null, nextCursor: 'after-7' });

      const result = await call({ limit: 50, cursor: 'after-0', ...ranges });

      expect(asked[0]?.filters).toEqual({ limit: 50, cursor: 'after-0', ...ranges });
      const parsed = searchTicketsToolResultSchema.parse(result.structuredContent);
      expect(parsed.nextCursor).toBe('after-7');
      expect(parsed).not.toHaveProperty('notice');
    });

    it('answers every search with a text with the same fixed notice that it is approximate, whatever it found', async () => {
      const found = searchTicketsToolResultSchema.parse((await call({ text: 'invoice' })).structuredContent);
      answer = Ok({ tickets: [], productId: null, nextCursor: null });
      const none = searchTicketsToolResultSchema.parse((await call({ text: 'invoice', limit: 50 })).structuredContent);

      expect([found.notice, none.notice]).toEqual([MCP_TEXT_SEARCH_NOTICE, MCP_TEXT_SEARCH_NOTICE]);
      expect(MCP_TEXT_SEARCH_NOTICE).toMatch(/count_tickets/);
    });

    it('carries the date ranges into the link «ver todo en el panel», under the names the panel address takes', async () => {
      const url = new URL(searchTicketsToolResultSchema.parse((await call(ranges)).structuredContent).url as string);

      expect(Object.fromEntries(url.searchParams)).toEqual(ranges);
    });

    it.each([[{ limit: 0 }], [{ limit: MCP_SEARCH_MAX_ROWS + 1 }], [{ text: 'invoice', limit: 51 }], [{ createdFrom: '2026-11-01' }], [{ solvedTo: '2026-11-01T00:00:00' }], [{ cursor: '' }]])(
      'refuses %j as arguments that do not fit, before the query is asked',
      async (args) => {
        const result = await call(args);

        expect(result.isError).toBe(true);
        expect(asked).toEqual([]);
      },
    );

    it('answers a cursor or a range the list refuses as the assistant\'s mistake, in a fixed text that names no value', async () => {
      answer = Err(new InvalidTicketQueryError('cursor'));

      const result = await call({ cursor: 'stale-cursor' });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toBe('The cursor or a date range does not fit this search. Search again without the cursor, and check that each range ends after it starts.');
      expect(JSON.stringify(result)).not.toContain('stale-cursor');
    });

    it('tells the assistant in its description how to page and that a text search is approximate', async () => {
      const listed = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { description: string }[] } };
      const description = listed.result.tools[0]?.description ?? '';

      expect(description).toMatch(/nextCursor/);
      expect(description).toMatch(/up to 50/);
      expect(description).not.toMatch(/never says whether more tickets match/);
    });
  });

  it('answers no links without the panel address', async () => {
    const parsed = searchTicketsToolResultSchema.parse((await call({}, { actor, client: 'slackbot' })).structuredContent);

    expect(parsed.url).toBeNull();
    expect(parsed.tickets[0]?.url).toBeNull();
  });

  it('answers a search the list could not run as a tool error whose text names nothing', async () => {
    answer = Err(new InvalidTicketQueryError('number'));

    const result = await call({ number: 'BIL-7' });

    expect(result).toEqual({ content: [{ type: 'text', text: 'The tool could not answer this time. Try again later.' }], isError: true });
  });

  it('caps the rows it asks with the cap of its own output schema, so a full page always fits', async () => {
    const itemOf = (n: number) => ({ id: `ticket-${n}`, number: `BIL-${n}`, productId: PRODUCT, statusCategory: 'OPEN', priority: 'HIGH' }) as TicketListItem;
    const facts = new InMemoryTicketFactsReader();
    const items = Array.from({ length: MCP_SEARCH_MAX_ROWS + 1 }, (_, n) => itemOf(n));
    for (const item of items) facts.put({ ticketId: item.id, number: item.number, productName: 'Billing', subject: 'Invoice', contactName: 'Jane Doe', companyName: null, statusName: 'Abierto', topicName: null, assigneeName: null });
    const limits: (number | undefined)[] = [];
    const search = new SearchTicketFacts({
      tickets: { execute: (q) => (limits.push(q.limit), Promise.resolve(Ok({ items: items.slice(0, q.limit), nextCursor: null }))) },
      facts,
      products: { idOfPrefix: (prefix) => Promise.resolve(prefix === 'BIL' ? Some(PRODUCT) : None) },
      companies: { idOf: () => Promise.resolve(None) },
      contacts: { idOfEmail: () => Promise.resolve(None) },
      search: { execute: () => Promise.reject(new Error('no text in this call')) },
      access: { kindsFor: () => Promise.resolve([]), kindsInAnyOf: () => Promise.resolve([]), productsAllowing: () => Promise.resolve([]) },
      data: { catalogOf: () => Promise.resolve({ tags: [], fields: [] }) },
      logger: new FakeAppLogger(),
    });
    server = new McpToolServer([searchTicketsTool(search)], { clock: new FakeClock(), logger: new FakeAppLogger(), version: '1.0.0' });

    const byDefault = await call({});
    const full = await call({ limit: MCP_SEARCH_MAX_ROWS });

    expect([byDefault.isError, full.isError]).toEqual([false, false]);
    expect(limits).toEqual([MCP_TOOL_ROWS, MCP_SEARCH_MAX_ROWS]);
    expect(searchTicketsToolResultSchema.parse(byDefault.structuredContent).tickets).toHaveLength(MCP_TOOL_ROWS);
    expect(searchTicketsToolResultSchema.parse(full.structuredContent).tickets).toHaveLength(MCP_SEARCH_MAX_ROWS);
  });

  it.each([[{ q: 'invoice' }], [{ product: 'Billing' }], [{ pageSize: 50 }]])('refuses %j before the query is asked', async (args) => {
    const result = await call(args);

    expect(result.isError).toBe(true);
    expect(asked).toEqual([]);
  });
  describe('by company and by the exact contact e-mail (ADR-0121 §6)', () => {
    const EMAIL = 'jane.canary@acme.example.com';
    let spans: unknown[];

    beforeEach(() => {
      spans = [];
      const span = {
        setAttributes: (attributes: unknown) => (spans.push(attributes), span),
        setAttribute: (key: string, value: unknown) => (spans.push({ [key]: value }), span),
        setStatus: (status: unknown) => (spans.push(status), span),
        recordException: (exception: unknown) => void spans.push(exception),
        addEvent: (name: string, attributes?: unknown) => (spans.push([name, attributes]), span),
        updateName: (name: string) => (spans.push(name), span),
        end: () => undefined,
      } as unknown as Span;
      const tracer = { startActiveSpan: (_name: string, fn: (s: Span) => unknown) => fn(span) } as unknown as Tracer;
      vi.spyOn(trace, 'getTracer').mockReturnValue(tracer);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('takes the two filters, describes them for the assistant, and hands them to the query', async () => {
      const listed = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { description: string; inputSchema: { properties: Record<string, unknown> } }[] } };
      await call({ company: 'Acme SpA', contactEmail: EMAIL });

      expect(Object.keys(listed.result.tools[0]?.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(['company', 'contactEmail']));
      expect(listed.result.tools[0]?.description).toMatch(/company \(its id or its exact name\).*exact contact e-mail/su);
      expect(asked).toEqual([{ actor, client: 'claude', scopes: undefined, filters: { company: 'Acme SpA', contactEmail: EMAIL } }]);
    });

    it('never writes the e-mail in a log line, a span or the answer, and answers an unknown one like any empty search', async () => {
      const logger = new FakeAppLogger();
      const toolLogger = new FakeAppLogger();
      const asks: unknown[] = [];
      const search = new SearchTicketFacts({
        tickets: { execute: (q) => (asks.push(q), Promise.resolve(Ok({ items: [], nextCursor: null }))) },
        facts: new InMemoryTicketFactsReader(),
        products: { idOfPrefix: () => Promise.resolve(None) },
        companies: { idOf: () => Promise.resolve(None) },
        contacts: { idOfEmail: (email) => Promise.resolve(email === EMAIL ? Some('00000000-0000-7000-8000-0000000000c1') : None) },
        search: { execute: () => Promise.reject(new Error('no text in this call')) },
        access: { kindsFor: () => Promise.resolve([]), kindsInAnyOf: () => Promise.resolve([]), productsAllowing: () => Promise.resolve([]) },
        data: { catalogOf: () => Promise.resolve({ tags: [], fields: [] }) },
        logger: toolLogger,
      });
      server = new McpToolServer([searchTicketsTool(search)], { clock: new FakeClock(), logger, version: '1.0.0' });

      const known = await call({ contactEmail: EMAIL });
      const unknown = await call({ contactEmail: 'nobody.canary@acme.example.com' });
      const empty = await call({});

      expect(asks).toHaveLength(2);
      expect([known, unknown]).toEqual([empty, empty]);
      expect(spans.length).toBeGreaterThan(0);
      expect(JSON.stringify([known, unknown, logger.lines(), toolLogger.lines(), spans])).not.toMatch(/canary|acme\.example/u);
    });
  });
});
