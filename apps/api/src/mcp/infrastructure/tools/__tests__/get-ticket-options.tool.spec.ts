import { getTicketOptionsToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpCaller } from '../../../application/mcp-caller.js';
import type { McpTicketOptionsRefusal, McpTicketOptionsView } from '../../../application/mcp-ticket-options.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { getTicketOptionsTool, GET_TICKET_OPTIONS_UNAVAILABLE_TEXT } from '../get-ticket-options.tool.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../get-ticket.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets'] };
const view: McpTicketOptionsView = {
  ticketId: TICKET,
  productId: PRODUCT,
  number: 'BIL-7',
  edit: { statuses: [{ id: 's1', name: 'Waiting' }], topics: [{ id: 'tp1', name: 'Billing' }], priorities: [{ id: 'LOW', name: 'Low' }], assignees: [{ id: 'a1', name: 'Ada', email: 'ada@example.com' } as { id: string; name: string }] },
  ticketData: null,
  escalate: { teams: [{ id: 'tm2', name: 'Billing L2' }] },
};

class FakeQuery {
  readonly asked: (McpCaller & { number: string })[] = [];
  readonly listings: McpCaller[] = [];
  constructor(
    private readonly answer: Result<McpTicketOptionsView, McpTicketOptionsRefusal>,
    private readonly listed = true,
  ) {}
  execute(query: McpCaller & { number: string }): Promise<Result<McpTicketOptionsView, McpTicketOptionsRefusal>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_ticket_options', arguments: args } });
type Answer = { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } };

/** ADR-0156 §2: `get_ticket_options` through the common tool layer: a read-only tool, ids and names, no e-mail, one fixed text per refusal. */
describe('the get_ticket_options tool', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([getTicketOptionsTool(query)], { clock: new FakeClock(), logger, version: '1' });

  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers the options by group with the ticket link, passes the call as the gate established it and never an e-mail', async () => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7' }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(false);
    const data = getTicketOptionsToolResultSchema.parse(answer.result.structuredContent);
    expect(data).toEqual({
      ticket: 'BIL-7',
      edit: { statuses: [{ id: 's1', name: 'Waiting' }], topics: [{ id: 'tp1', name: 'Billing' }], priorities: [{ id: 'LOW', name: 'Low' }], assignees: [{ id: 'a1', name: 'Ada' }] },
      ticketData: null,
      escalate: { teams: [{ id: 'tm2', name: 'Billing L2' }] },
      url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`,
    });
    expect(JSON.stringify(answer)).not.toContain('example.com/ada');
    expect(JSON.stringify(answer.result.structuredContent)).not.toContain('ada@example.com');
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets'], number: 'BIL-7' }]);
  });

  it('answers only the whitelisted keys of the tags and fields of the ticket data', async () => {
    const withData = {
      ...view,
      ticketData: {
        tags: [{ id: 'g1', name: 'VIP', color: 'red' } as { id: string; name: string }],
        moreTags: 3,
        fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', operators: ['EQ'], options: [{ value: 'pro', label: 'Pro', hidden: 'x' }], moreOptions: 2, fieldId: 'f1' }],
      },
    } as unknown as McpTicketOptionsView;

    const answer = (await serverOf(new FakeQuery(Ok(withData))).handle(call({ ticket: 'BIL-7' }), ctx)) as unknown as Answer;

    expect(getTicketOptionsToolResultSchema.parse(answer.result.structuredContent).ticketData).toEqual({
      tags: [{ id: 'g1', name: 'VIP' }],
      moreTags: 3,
      fields: [{ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }], moreOptions: 2 }],
    });
    expect(JSON.stringify(answer.result.structuredContent)).not.toMatch(/operators|fieldId|color|hidden/u);
  });

  it.each([
    ['a product argument', { product: 'BIL' }],
    ['a status', { statusId: 'x' }],
  ])('refuses %s as an unknown argument without calling the query', async (_name, extra) => {
    const query = new FakeQuery(Ok(view));
    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', ...extra }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(true);
    expect(query.asked).toEqual([]);
  });

  it.each<[string, McpTicketOptionsRefusal, string, string]>([
    ['a missing ticket', { kind: 'not_found' }, GET_TICKET_NOT_FOUND_TEXT, 'not_found'],
    ['a refusal without details', { kind: 'unavailable' }, GET_TICKET_OPTIONS_UNAVAILABLE_TEXT, 'unavailable'],
  ])('answers %s with its fixed text and isError', async (_name, refusal, text, outcome) => {
    const answer = await serverOf(new FakeQuery(Err(refusal))).handle(call({ ticket: 'BIL-7' }), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], isError: true } });
    expect(logger.infos[0]?.fields).toMatchObject({ outcome });
  });

  it('is listed read-only only when its query says so, and needs no scope beyond mcp:tickets', async () => {
    const hidden = new FakeQuery(Ok(view), false);
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; annotations: Record<string, unknown> }[] } }).result.tools;

    expect(await list(hidden)).toEqual([]);
    expect(hidden.listings).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets'] }]);
    const [tool] = await list(new FakeQuery(Ok(view)));
    expect(tool?.name).toBe('get_ticket_options');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
    expect(serverOf(hidden).scopesRequiredBy(JSON.stringify(call({ ticket: 'BIL-7' })))).toEqual([]);
  });
});
