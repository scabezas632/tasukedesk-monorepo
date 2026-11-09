import { searchTicketsToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import type { TicketRowFactsView, TicketSearchFilters, TicketSearchView } from '../../../application/search-ticket-facts.js';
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
  let asked: { actor: ActorRef; filters: TicketSearchFilters }[];
  let answer: TicketSearchView;
  let server: McpToolServer;

  beforeEach(() => {
    asked = [];
    answer = { tickets: [row], productId: null };
    server = new McpToolServer([searchTicketsTool({ execute: (q) => (asked.push(q), Promise.resolve(answer)) })], { clock: new FakeClock(), logger: new FakeAppLogger(), version: '1.0.0' });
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

    expect(asked).toEqual([{ actor, filters: { statusCategories: ['OPEN'], assignedToMe: true } }]);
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
    [{}, 'https://desk.example.com/inbox'],
    [{ assignedToMe: true }, 'https://desk.example.com/assigned'],
    [{ statusCategories: ['OPEN', 'ON_HOLD'], priorities: ['URGENT'], breached: true }, 'https://desk.example.com/inbox?status=OPEN&status=ON_HOLD&priority=URGENT&breached=true'],
    // The panel's address has no filter for the number (its `q` is the text search box) nor for «SLA en riesgo»: the link shows more, never text.
    [{ number: 'BIL-7', slaAtRisk: true }, 'https://desk.example.com/inbox'],
  ])('links «ver todo en el panel» with the filters the panel address can carry: %j', async (args, url) => {
    expect(searchTicketsToolResultSchema.parse((await call(args)).structuredContent).url).toBe(url);
  });

  it('names the product in the link by its id, as the panel reads it', async () => {
    answer = { tickets: [], productId: PRODUCT };

    expect(searchTicketsToolResultSchema.parse((await call({ product: 'BIL' })).structuredContent).url).toBe(`https://desk.example.com/inbox?product=${PRODUCT}`);
  });

  it('answers no links without the panel address', async () => {
    const parsed = searchTicketsToolResultSchema.parse((await call({}, { actor, client: 'slackbot' })).structuredContent);

    expect(parsed.url).toBeNull();
    expect(parsed.tickets[0]?.url).toBeNull();
  });

  it.each([[{ q: 'invoice' }], [{ product: 'Billing' }], [{ limit: 50 }]])('refuses %j before the query is asked', async (args) => {
    const result = await call(args);

    expect(result.isError).toBe(true);
    expect(asked).toEqual([]);
  });
});
