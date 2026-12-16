import { updateTicketToolResultSchema } from '@tasuke/contracts';
import type { McpTicketChangeRefusal } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpCaller } from '../../../application/mcp-caller.js';
import type { McpActionRefusal } from '../../../application/mcp-ticket-action.js';
import type { McpUpdateTicketQuery, McpUpdateTicketView } from '../../../application/mcp-update-ticket.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { actionRateLimitedText } from '../action-refusal.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../get-ticket.tool.js';
import { UPDATE_TICKET_REFUSAL_TEXTS, UPDATE_TICKET_UNAVAILABLE_TEXT, updateTicketTool } from '../update-ticket.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TOPIC = '00000000-0000-7000-8000-0000000000d1';
const CANARY = 'Canary value for jane@example.com';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:edit'] };
const view: McpUpdateTicketView = { ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', applied: ['priority', 'topic'], refused: null };

class FakeQuery {
  readonly asked: (McpCaller & { number: string } & McpUpdateTicketQuery)[] = [];
  readonly listings: McpCaller[] = [];
  constructor(
    private readonly answer: Result<McpUpdateTicketView, McpActionRefusal>,
    private readonly listed = true,
  ) {}
  execute(query: McpCaller & { number: string } & McpUpdateTicketQuery): Promise<Result<McpUpdateTicketView, McpActionRefusal>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'update_ticket', arguments: args } });
type Answer = { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } };

/** ADR-0156 §3: `update_ticket` through the common tool layer: a closed schema, facts only, one fixed text per refusal, its own annotations and scope. */
describe('the update_ticket tool', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([updateTicketTool(query)], { clock: new FakeClock(), logger, version: '1' });

  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers the number, the changes applied and the ticket link, and passes the call as the gate established it with the changes asked', async () => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', priority: 'HIGH', topicId: TOPIC, fields: { note: CANARY } }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(false);
    expect(updateTicketToolResultSchema.parse(answer.result.structuredContent)).toEqual({
      ticket: 'BIL-7',
      applied: ['priority', 'topic'],
      refused: null,
      url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`,
    });
    expect(JSON.stringify(answer)).not.toContain('Canary');
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:edit'], number: 'BIL-7', priority: 'HIGH', topicId: TOPIC, fields: { note: CANARY } }]);
  });

  it('answers the refused change with its closed reason and fixed text, next to what was applied, without isError once something was applied', async () => {
    const refused: McpUpdateTicketView = { ...view, applied: ['priority'], refused: { change: 'status', reason: 'closed_status' } };

    const answer = (await serverOf(new FakeQuery(Ok(refused))).handle(call({ ticket: 'BIL-7', priority: 'HIGH', statusId: TOPIC }), ctx)) as unknown as Answer;

    expect(updateTicketToolResultSchema.parse(answer.result.structuredContent)).toMatchObject({
      applied: ['priority'],
      refused: { change: 'status', reason: 'closed_status', message: UPDATE_TICKET_REFUSAL_TEXTS.closed_status },
    });
    expect(answer.result.isError).toBe(false);
  });

  it.each<[McpTicketChangeRefusal, string]>([
    ['closed_status', 'invalid_arguments'],
    ['data_not_allowed', 'invalid_arguments'],
    ['not_available', 'invalid_arguments'],
    ['not_found', 'not_found'],
    ['not_allowed', 'unavailable'],
    ['blocked', 'unavailable'],
    ['unavailable', 'unavailable'],
  ])('answers isError with the fixed text of the reason %s when nothing was applied', async (reason, outcome) => {
    const refused: McpUpdateTicketView = { ...view, applied: [], refused: { change: 'status', reason } };

    const answer = await serverOf(new FakeQuery(Ok(refused))).handle(call({ ticket: 'BIL-7', statusId: TOPIC }), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: UPDATE_TICKET_REFUSAL_TEXTS[reason] }], isError: true } });
    expect(logger.infos[0]?.fields).toMatchObject({ outcome });
  });

  it('has a fixed text of its own for every reason of a refused change, naming no value', () => {
    expect(Object.keys(UPDATE_TICKET_REFUSAL_TEXTS).sort()).toEqual(['blocked', 'closed_status', 'data_not_allowed', 'not_allowed', 'not_available', 'not_found', 'unavailable']);
    for (const text of Object.values(UPDATE_TICKET_REFUSAL_TEXTS)) expect(text).not.toMatch(/BIL-|example\.com/u);
  });

  it.each([
    ['no change', { ticket: 'BIL-7' }],
    ['a subject', { ticket: 'BIL-7', priority: 'HIGH', subject: 'x' }],
    ['a name instead of an id', { ticket: 'BIL-7', statusId: 'Closed' }],
    ['a file field value', { ticket: 'BIL-7', fields: { contract: { id: 'x' } } }],
    ['an empty tag change', { ticket: 'BIL-7', tags: {} }],
  ])('refuses %s as invalid arguments without calling the query', async (_name, args) => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call(args), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(true);
    expect(query.asked).toEqual([]);
    expect(logger.infos[0]?.fields).toMatchObject({ outcome: 'invalid_arguments' });
  });

  it.each<[string, McpActionRefusal, string, string]>([
    ['a missing ticket', { kind: 'not_found' }, GET_TICKET_NOT_FOUND_TEXT, 'not_found'],
    ['a refusal without details', { kind: 'unavailable' }, UPDATE_TICKET_UNAVAILABLE_TEXT, 'unavailable'],
    ['the hourly limit', { kind: 'rate_limited', retryAfterSeconds: 1500 }, actionRateLimitedText(1500), 'rate_limited'],
  ])('answers %s with its fixed text and isError', async (_name, refusal, text, outcome) => {
    const answer = await serverOf(new FakeQuery(Err(refusal))).handle(call({ ticket: 'BIL-7', priority: 'HIGH' }), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], isError: true } });
    expect(text).not.toMatch(/BIL-7|example\.com/u);
    expect(logger.infos[0]?.fields).toMatchObject({ outcome });
  });

  it('says in whole minutes, rounded up, when to retry', () => {
    expect(actionRateLimitedText(1)).toContain('in 1 minute.');
    expect(actionRateLimitedText(61)).toContain('in 2 minutes.');
    expect(actionRateLimitedText(3600)).toContain('in 60 minutes.');
  });

  it('logs ids, client and outcome only, never a value or the number', async () => {
    await serverOf(new FakeQuery(Ok(view))).handle(call({ ticket: 'BIL-7', fields: { note: CANARY } }), ctx);

    expect(logger.infos.map((line) => line.event)).toEqual(['mcp_tool_called']);
    expect(JSON.stringify([logger.infos, logger.errors])).not.toMatch(/Canary|BIL-7|jane@/u);
  });

  it('lists with its own annotations only when its query says so, asks the agent to approve first, and needs its own scope', async () => {
    const hidden = new FakeQuery(Ok(view), false);
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; description: string; annotations: Record<string, unknown> }[] } }).result.tools;

    expect(await list(hidden)).toEqual([]);
    expect(hidden.listings).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:edit'] }]);
    const [tool] = await list(new FakeQuery(Ok(view)));
    expect(tool?.name).toBe('update_ticket');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true });
    expect(tool?.description).toMatch(/show the agent the changes.*explicit approval/su);
    expect(tool?.description).toContain('get_ticket_options');
    expect(serverOf(hidden).scopesRequiredBy(JSON.stringify(call({ ticket: 'BIL-7', priority: 'HIGH' })))).toEqual(['mcp:edit']);
  });
});
