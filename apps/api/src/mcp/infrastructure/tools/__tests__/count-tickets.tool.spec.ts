import { countTicketsToolResultSchema, MCP_COUNT_GROUPS, MCP_TICKET_COUNT_CAP } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { CustomFieldFilterNeedsProductError, InvalidTicketQueryError } from '../../../../ticketing/domain/ticketing.errors.js';
import type { CountTicketFactsError, TicketCountFilters, TicketCountView } from '../../../application/count-ticket-facts.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { countTicketsTool } from '../count-tickets.tool.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com' };
const total = (count: number, capped = false) => ({ count, capped });

/** ADR-0128 §3, §4: `count_tickets` through the protocol core: closed arguments, counts with readable labels, the zone and the link «ver todo en el panel». */
describe('the count_tickets tool', () => {
  let asked: { actor: ActorRef; client: string; scopes?: readonly string[] | undefined; filters: TicketCountFilters }[];
  let answer: Result<TicketCountView, CountTicketFactsError>;
  let listsTicketData: boolean;
  let server: McpToolServer;

  beforeEach(() => {
    asked = [];
    answer = Ok({ total: total(12), timeZone: 'UTC', productId: null });
    listsTicketData = false;
    server = new McpToolServer([countTicketsTool({ execute: (q) => (asked.push(q), Promise.resolve(answer)), listsTicketDataFor: () => Promise.resolve(listsTicketData) })], {
      clock: new FakeClock(),
      logger: new FakeAppLogger(),
      version: '1.0.0',
    });
  });

  type CallResult = { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } };
  const call = async (args: unknown, context: McpCallContext = ctx) =>
    ((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'count_tickets', arguments: args } }, context)) as unknown as CallResult).result;
  type Listed = { name: string; title: string; description: string; annotations: Record<string, unknown>; inputSchema: { additionalProperties: boolean; properties: Record<string, unknown> } };
  const list = async (context: McpCallContext = ctx): Promise<Listed[]> => ((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, context)) as unknown as { result: { tools: Listed[] } }).result.tools;

  it('is listed read-only, with a title and its closed input schema', async () => {
    const tools = await list();

    expect(tools).toHaveLength(1);
    expect(tools[0]).toMatchObject({ name: 'count_tickets', title: 'Count tickets', annotations: { title: 'Count tickets', readOnlyHint: true, destructiveHint: false }, inputSchema: { additionalProperties: false } });
  });

  it('takes the closed filters of search_tickets, the date ranges and a group, and neither a text, a number, a page size nor a cursor', async () => {
    const properties = Object.keys((await list())[0]?.inputSchema.properties ?? {});

    expect(properties).toEqual(expect.arrayContaining(['product', 'statusCategories', 'assignedToMe', 'priorities', 'breached', 'slaAtRisk', 'company', 'contactEmail', 'createdFrom', 'createdTo', 'solvedFrom', 'solvedTo', 'groupBy']));
    for (const absent of ['text', 'number', 'limit', 'cursor', 'tags']) expect(properties).not.toContain(absent);
    expect((await call({ text: 'invoice' })).isError).toBe(true);
    expect((await call({ limit: 10 })).isError).toBe(true);
    expect(asked).toEqual([]);
  });

  it('tells the assistant what it counts: exact, inside what the agent sees, capped, without text, how to group by period and the zone', async () => {
    const description = (await list())[0]?.description ?? '';

    expect(description).toMatch(/exact/i);
    expect(description).toContain(String(MCP_TICKET_COUNT_CAP));
    expect(description).toMatch(/capped/);
    expect(description).toMatch(/no text search|never by text|not by text/i);
    for (const group of MCP_COUNT_GROUPS) expect(description).toContain(group);
    expect(description).toMatch(/createdFrom and createdTo/);
    expect(description).toMatch(/53 weeks/);
    expect(description).toMatch(/24 months/);
    expect(description).toMatch(/time zone/i);
    expect(description).not.toMatch(/@/u);
  });

  describe('the call', () => {
    it('hands the parsed filters to the query as the agent of the call', async () => {
      const filters = { product: 'BIL', statusCategories: ['OPEN'], assignedToMe: true, priorities: ['URGENT'], groupBy: 'priority', createdFrom: '2026-11-01T03:00:00Z', createdTo: '2026-12-01T03:00:00Z' };

      const result = await call(filters);

      expect(result.isError).toBe(false);
      expect(asked).toEqual([{ actor, client: 'claude', scopes: undefined, filters }]);
    });

    it('answers the total, the zone and the link, and no groups when none was asked', async () => {
      const parsed = countTicketsToolResultSchema.parse((await call({})).structuredContent);

      expect(parsed).toEqual({ total: total(12), timeZone: 'UTC', url: 'https://desk.example.com/inbox?status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED' });
      expect(parsed).not.toHaveProperty('groups');
    });

    it('answers each group with its label, the product of a status or a topic, the start of a period and the cap', async () => {
      answer = Ok({
        total: total(MCP_TICKET_COUNT_CAP, true),
        groups: [
          { label: 'Abierto', product: 'BIL - Billing', ...total(MCP_TICKET_COUNT_CAP, true) },
          { label: null, product: null, ...total(2) },
          { label: '2026-11-02', start: new Date('2026-11-02T03:00:00Z'), ...total(0) },
        ],
        timeZone: 'America/Santiago',
        productId: PRODUCT,
      });

      const parsed = countTicketsToolResultSchema.parse((await call({ groupBy: 'status', product: 'BIL' })).structuredContent);

      expect(parsed.total).toEqual(total(MCP_TICKET_COUNT_CAP, true));
      expect(parsed.timeZone).toBe('America/Santiago');
      expect(parsed.groups).toEqual([
        { label: 'Abierto', product: 'BIL - Billing', ...total(MCP_TICKET_COUNT_CAP, true) },
        { label: null, product: null, ...total(2) },
        { label: '2026-11-02', start: '2026-11-02T03:00:00.000Z', ...total(0) },
      ]);
    });

    it.each([
      // ADR-0159 §2: the panel opens on the active tickets, so a link to every status names them all.
      [{}, 'https://desk.example.com/inbox?status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED'],
      [{ assignedToMe: true }, 'https://desk.example.com/assigned?status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED'],
      [{ statusCategories: ['OPEN', 'ON_HOLD'], priorities: ['URGENT'], breached: true, groupBy: 'topic' }, 'https://desk.example.com/inbox?status=OPEN&status=ON_HOLD&priority=URGENT&breached=true'],
      // The panel's address has no filter for «SLA en riesgo», the company or the contact: the link shows more, never who exists.
      [{ slaAtRisk: true, company: 'Acme SpA', contactEmail: 'jane@acme.example.com' }, 'https://desk.example.com/inbox?status=NEW&status=OPEN&status=WAITING_CUSTOMER&status=ON_HOLD&status=SOLVED&status=CLOSED'],
    ])('links «ver todo en el panel» with the filters the panel address can carry: %j', async (args, url) => {
      const result = await call(args);

      expect(countTicketsToolResultSchema.parse(result.structuredContent).url).toBe(url);
      expect(JSON.stringify(result)).not.toMatch(/jane@|Acme SpA/u);
    });

    it('names the product in the link by its id and carries the four date ranges under the names the panel address takes', async () => {
      answer = Ok({ total: total(1), timeZone: 'UTC', productId: PRODUCT });
      const ranges = { createdFrom: '2026-11-01T03:00:00Z', createdTo: '2026-12-01T03:00:00Z', solvedFrom: '2026-11-15T03:00:00Z', solvedTo: '2026-11-20T03:00:00Z' };

      const url = new URL(countTicketsToolResultSchema.parse((await call({ product: 'BIL', ...ranges })).structuredContent).url as string);

      expect(url.searchParams.get('product')).toBe(PRODUCT);
      expect(Object.fromEntries([...url.searchParams].filter(([key]) => key !== 'product'))).toEqual(ranges);
    });

    it('answers no link without the panel address', async () => {
      expect(countTicketsToolResultSchema.parse((await call({}, { actor, client: 'slackbot' })).structuredContent).url).toBeNull();
    });
  });

  // ADR-0104 §6: the same ticket data filters as search_tickets, listed and scoped the same way.
  describe('the ticket data filters (ADR-0104 §6)', () => {
    const message = (args: unknown) => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'count_tickets', arguments: args } });

    it('lists them only to a caller who may receive the ticket data in one of their products', async () => {
      expect(Object.keys((await list())[0]?.inputSchema.properties ?? {})).not.toContain('tags');
      listsTicketData = true;
      expect(Object.keys((await list())[0]?.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(['product', 'tags', 'companyTags', 'fields', 'groupBy']));
    });

    it('hands them to the query with the scopes of the call, and refuses them without the product', async () => {
      const scoped = { ...ctx, scopes: ['mcp:tickets', 'mcp:ticket-data'] };
      const filters = { product: 'BIL', tags: ['VIP'], companyTags: ['Churn risk'], fields: [{ key: 'plan', op: 'is', value: 'pro' }] };

      expect((await call(filters, scoped)).isError).toBe(false);
      expect(asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:ticket-data'], filters }]);
      expect((await call({ tags: ['VIP'] }, scoped)).isError).toBe(true);
      expect(asked).toHaveLength(1);
    });

    it('needs mcp:tickets only, and mcp:ticket-data for a call that names any of them', () => {
      expect(server.scopesRequiredBy(message({ product: 'BIL', tags: ['VIP'] }))).toEqual(['mcp:ticket-data']);
      expect(server.scopesRequiredBy(message({ product: 'BIL', companyTags: ['VIP'] }))).toEqual(['mcp:ticket-data']);
      expect(server.scopesRequiredBy(message({ product: 'BIL', fields: [] }))).toEqual(['mcp:ticket-data']);
      expect(server.scopesRequiredBy(message({ groupBy: 'priority', createdFrom: '2026-11-01T00:00:00Z' }))).toEqual([]);
    });

    it('carries them into the link as the panel address takes them: ids and clauses, never names', async () => {
      const field = '00000000-0000-7000-8000-00000000ff01';
      answer = Ok({ total: total(1), timeZone: 'UTC', productId: PRODUCT, ticketData: { tagIds: ['t1', 't2'], companyTagIds: ['c1'], customFields: [`${field}:is:a:b`] } });

      const url = new URL(countTicketsToolResultSchema.parse((await call({ product: 'BIL', tags: ['VIP'] })).structuredContent).url as string);

      expect(url.searchParams.getAll('tag')).toEqual(['t1', 't2']);
      expect(url.searchParams.getAll('companyTag')).toEqual(['c1']);
      expect(url.searchParams.getAll('field')).toEqual([`${field}:is:a:b`]);
      expect(url.search).not.toContain('VIP');
    });
  });

  describe('what the query refuses', () => {
    it.each([['createdFrom'], ['createdTo'], ['solvedFrom'], ['solvedTo']] as const)('answers a refused %s as the assistant\'s mistake, in a fixed text that names no value', async (field) => {
      answer = Err(new InvalidTicketQueryError(field));

      const result = await call({ groupBy: 'createdWeek', createdFrom: '2026-11-01T00:00:00Z', contactEmail: 'jane@acme.example.com' });

      expect(result.isError).toBe(true);
      expect(result.content[0]?.text).toBe(
        'The date ranges or the group do not fit this count. A period group (createdWeek, createdMonth, solvedWeek, solvedMonth) needs both ends of its own date (createdFrom and createdTo, or solvedFrom and solvedTo) and at most 53 weeks or 24 months, and each range must end after it starts.',
      );
      expect(JSON.stringify(result)).not.toMatch(/jane@|2026-11-01/u);
    });

    it('answers anything else as a tool error whose text names nothing', async () => {
      answer = Err(new CustomFieldFilterNeedsProductError());

      expect(await call({})).toEqual({ content: [{ type: 'text', text: 'The tool could not answer this time. Try again later.' }], isError: true });
    });
  });
});
