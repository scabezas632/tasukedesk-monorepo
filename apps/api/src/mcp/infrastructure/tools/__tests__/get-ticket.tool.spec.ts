import { getTicketToolResultSchema, MCP_TOOL_ROWS } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { TicketNotFoundError } from '../../../../ticketing/domain/ticketing.errors.js';
import type { TicketFactsView } from '../../../application/get-ticket-facts.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { GET_TICKET_NOT_FOUND_TEXT, getTicketTool } from '../get-ticket.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';
const RELATED = '00000000-0000-7000-8000-0000000000e2';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'slackbot', panelUrl: 'https://desk.example.com' };

const view: TicketFactsView = {
  ticketId: TICKET,
  productId: PRODUCT,
  number: 'BIL-7',
  productName: 'Billing',
  subject: "Duplicated invoice, write to [customer's e-mail]",
  contactName: 'Jane Doe',
  companyName: 'Acme',
  statusName: 'Waiting for finance',
  statusCategory: 'ON_HOLD',
  priority: 'HIGH',
  topicName: 'Invoices',
  assigneeName: 'Ana',
  sla: { firstResponse: 'BREACHED', resolution: 'AT_RISK' },
  escalations: [{ escalationId: ESCALATION, productId: PRODUCT, state: 'IN_PROGRESS', teamName: 'Finance', level: 2, assigneeName: 'Tomás', sla: null, linkedTickets: 2 }],
  related: [{ ticketId: RELATED, productId: PRODUCT, number: 'BIL-8', productName: 'Billing', statusName: 'Solved', statusCategory: 'SOLVED' }],
  moreRelated: true,
};

const expected = {
  number: 'BIL-7',
  product: 'Billing',
  subject: "Duplicated invoice, write to [customer's e-mail]",
  contact: { name: 'Jane Doe', company: 'Acme' },
  status: { name: 'Waiting for finance', category: 'ON_HOLD' },
  priority: 'HIGH',
  topic: 'Invoices',
  assignee: 'Ana',
  sla: { firstResponse: 'BREACHED', resolution: 'AT_RISK' },
  url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`,
  escalations: [{ state: 'IN_PROGRESS', team: 'Finance', level: 2, assignee: 'Tomás', sla: null, linkedTickets: 2, url: `https://desk.example.com/escalations/${ESCALATION}?product=${PRODUCT}` }],
  related: [{ number: 'BIL-8', product: 'Billing', status: { name: 'Solved', category: 'SOLVED' }, url: `https://desk.example.com/inbox/${RELATED}?product=${PRODUCT}` }],
  moreRelated: true,
};

/** What a reference MCP client checks of each answer (the shapes of the MCP specification, 2025-06-18 and 2025-11-25). */
const spec = {
  initialize: z.object({ protocolVersion: z.string(), capabilities: z.object({ tools: z.object({}) }), serverInfo: z.object({ name: z.string(), version: z.string() }) }),
  toolsList: z.object({
    tools: z.array(
      z.object({
        name: z.string(),
        title: z.string(),
        inputSchema: z.looseObject({ type: z.literal('object') }),
        outputSchema: z.looseObject({ type: z.literal('object') }).optional(),
        annotations: z.object({ readOnlyHint: z.literal(true), destructiveHint: z.literal(false), openWorldHint: z.literal(false) }),
      }),
    ),
    nextCursor: z.string().optional(),
  }),
  callTool: z.object({ content: z.array(z.object({ type: z.literal('text'), text: z.string() })), structuredContent: z.record(z.string(), z.unknown()).optional(), isError: z.boolean().optional() }),
};

/** ADR-0077 §2–§3: `get_ticket` over the common layer, as a reference client sees it. */
describe('the get_ticket tool', () => {
  let answer: Result<TicketFactsView, TicketNotFoundError>;
  let asked: { actor: ActorRef; client: string; scopes?: readonly string[] | undefined; number: string }[];
  let server: McpToolServer;

  beforeEach(() => {
    answer = Ok(view);
    asked = [];
    server = new McpToolServer([getTicketTool({ execute: (q) => (asked.push(q), Promise.resolve(answer)) })], { clock: new FakeClock(), logger: new FakeAppLogger(), version: '0.0.0' });
  });

  const call = async (args: unknown, context: McpCallContext = ctx) => spec.callTool.parse(((await server.handle({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'get_ticket', arguments: args } }, context)) as { result: unknown }).result);

  it('replays a reference client: initialize, initialized, tools/list and tools/call', async () => {
    const init = await server.handle({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: { roots: {} }, clientInfo: { name: 'reference-client', version: '1.0.0' } } }, ctx);
    expect(spec.initialize.parse((init as { result: unknown }).result).protocolVersion).toBe('2025-06-18');

    expect(await server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx)).toBeUndefined();

    const list = spec.toolsList.parse(((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, ctx)) as { result: unknown }).result);
    expect(list.tools.map((tool) => tool.name)).toEqual(['get_ticket']);
    expect(list.tools[0]?.inputSchema).toMatchObject({ properties: { number: { type: 'string' } }, required: ['number'], additionalProperties: false });

    const result = await call({ number: 'BIL-7' });
    expect(result.isError).toBe(false);
    expect(result.structuredContent).toEqual(expected);
    expect(JSON.parse(result.content[0]?.text ?? '')).toEqual(expected);
    expect(getTicketToolResultSchema.parse(result.structuredContent)).toEqual(expected);
    expect(asked).toEqual([{ actor, client: 'slackbot', scopes: undefined, number: 'BIL-7' }]);
  });

  it('answers `firstResponse: null` in the SLA of a ticket without a live first-response clock, and the contract takes it (ADR-0135 §5)', async () => {
    answer = Ok({ ...view, sla: { firstResponse: null, resolution: 'AT_RISK' } });
    const result = await call({ number: 'BIL-7' });
    expect(result.isError).toBe(false);
    expect(getTicketToolResultSchema.parse(result.structuredContent).sla).toEqual({ firstResponse: null, resolution: 'AT_RISK' });
  });

  it('answers the links as null when the panel address is not known', async () => {
    const result = await call({ number: 'BIL-7' }, { actor, client: 'slackbot' });

    expect(result.structuredContent).toMatchObject({ url: null, escalations: [{ url: null }], related: [{ url: null }] });
  });

  it('answers a ticket it cannot show (missing or refused by the policy) with one fixed text', async () => {
    answer = Err(new TicketNotFoundError());

    const result = await call({ number: 'BIL-7' });

    expect(result).toEqual({ content: [{ type: 'text', text: GET_TICKET_NOT_FOUND_TEXT }], isError: true });
  });

  it('never asks with a number outside the closed schema', async () => {
    const result = await call({ number: "BIL-7' OR 1=1" });

    expect(result.isError).toBe(true);
    expect(asked).toEqual([]);
  });

  it('says in its description that the related tickets come as facts, never their text (ADR-0104 §3)', async () => {
    const list = ((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { description: string }[] } }).result;

    expect(list.tools[0]?.description).toContain(`up to ${MCP_TOOL_ROWS} related tickets it may read (number, status and product`);
  });

  it('declares a title and the read-only annotations', async () => {
    const list = spec.toolsList.parse(((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as { result: unknown }).result);

    expect(list.tools[0]).toMatchObject({ title: 'Get a ticket', annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false } });
  });

  it('answers the ticket data the use case let through, with the caller and its scopes passed on (ADR-0104 §5)', async () => {
    const ticketData = { tags: ['Churn risk'], moreTags: 0, companyTags: [], moreCompanyTags: 0, fields: [{ key: 'plan', label: 'Plan', type: 'SELECT' as const, value: 'Pro', truncated: false }], moreFields: 1 };
    answer = Ok({ ...view, ticketData });

    const result = await call({ number: 'BIL-7' }, { ...ctx, client: 'claude', scopes: ['mcp:tickets', 'mcp:ticket-data'] });

    expect(result.structuredContent).toEqual({ ...expected, ticketData });
    expect(asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:ticket-data'], number: 'BIL-7' }]);
  });

  it('answers a FILE field\'s files with name, type and size only, and the other fields as before (ADR-0143 §10)', async () => {
    const files = [{ name: 'plano.png', contentType: 'image/png', size: 2048 }];
    const plan = { key: 'plan', label: 'Plan', type: 'SELECT' as const, value: 'Pro', truncated: false };
    const drawings = { key: 'drawings', label: 'Drawings', type: 'FILE' as const, value: '1 attachment', truncated: false };
    const ticketData = { tags: [], moreTags: 0, companyTags: [], moreCompanyTags: 0, moreFields: 0 };
    answer = Ok({ ...view, ticketData: { ...ticketData, fields: [plan, { ...drawings, files: [{ ...files[0], id: 'CANARY-ID', url: 'https://CANARY' }], moreFiles: 2 }] } as never });

    const result = await call({ number: 'BIL-7' }, { ...ctx, client: 'claude', scopes: ['mcp:tickets', 'mcp:ticket-data', 'mcp:conversation'] });

    expect(result.structuredContent).toEqual({ ...expected, ticketData: { ...ticketData, fields: [plan, { ...drawings, files, moreFiles: 2 }] } });
    expect(JSON.stringify(result)).not.toContain('CANARY');
  });

  it('answers a FILE field\'s count alone when the use case gave no files', async () => {
    const drawings = { key: 'drawings', label: 'Drawings', type: 'FILE' as const, value: '2 attachments', truncated: false };
    answer = Ok({ ...view, ticketData: { tags: [], moreTags: 0, companyTags: [], moreCompanyTags: 0, fields: [drawings], moreFields: 0 } });

    const result = await call({ number: 'BIL-7' }, { ...ctx, client: 'claude', scopes: ['mcp:tickets', 'mcp:ticket-data'] });

    expect(result.structuredContent).toMatchObject({ ticketData: { fields: [drawings] } });
    expect(JSON.stringify(result.structuredContent)).not.toContain('files');
  });

  it('needs no scope besides mcp:tickets: without the ticket data the answer simply has none', async () => {
    expect(server.scopesRequiredBy(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_ticket', arguments: { number: 'BIL-7' } } }))).toEqual([]);
    expect((await call({ number: 'BIL-7' })).structuredContent).not.toHaveProperty('ticketData');
  });

  it('says in its description that a truncated value is no exact filter value', async () => {
    const list = ((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { description: string }[] } }).result;

    expect(list.tools[0]?.description).toContain('except a value marked truncated, which was cut and matches nothing');
  });
});
