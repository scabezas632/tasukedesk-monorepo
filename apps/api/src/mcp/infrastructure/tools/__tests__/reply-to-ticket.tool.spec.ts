import { replyToTicketToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpCaller } from '../../../application/mcp-caller.js';
import { MCP_REPLY_MINIMUM_UNDO_WINDOW_SECONDS } from '../../../application/mcp-reply-to-ticket.js';
import type { McpReplyRefusal, McpReplyView } from '../../../application/mcp-reply-to-ticket.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../get-ticket.tool.js';
import { REPLY_TO_TICKET_INVALID_TEXT, REPLY_TO_TICKET_UNAVAILABLE_TEXT, replyRateLimitedText, replyToTicketTool } from '../reply-to-ticket.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d1';
const CANARY = 'Canary reply text for jane@example.com';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:reply'] };
const view: McpReplyView = { ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', messageId: MESSAGE, sendAt: new Date('2026-12-15T12:01:00.000Z') };

class FakeQuery {
  readonly asked: (McpCaller & { number: string; body: string })[] = [];
  readonly listings: McpCaller[] = [];
  constructor(
    private readonly answer: Result<McpReplyView, McpReplyRefusal>,
    private readonly listed = true,
  ) {}
  execute(query: McpCaller & { number: string; body: string }): Promise<Result<McpReplyView, McpReplyRefusal>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'reply_to_ticket', arguments: args } });
type Answer = { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } };

/** ADR-0153 §1: `reply_to_ticket` through the common tool layer: a closed schema, facts only, one fixed text per refusal, its own annotations. */
describe('the reply_to_ticket tool', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([replyToTicketTool(query)], { clock: new FakeClock(), logger, version: '1' });

  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers the facts of the reply and the ticket link, and passes the call as the gate established it', async () => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', body: CANARY }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(false);
    expect(replyToTicketToolResultSchema.parse(answer.result.structuredContent)).toEqual({
      ticket: 'BIL-7',
      messageId: MESSAGE,
      sendAt: '2026-12-15T12:01:00.000Z',
      url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`,
    });
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:reply'], number: 'BIL-7', body: CANARY }]);
  });

  it.each([
    ['an attachment id', { attachmentIds: [] }],
    ['a copy', { cc: { add: ['a@example.com'] } }],
    ['a status', { statusId: 'x' }],
    ['the include-conversation mark', { includeConversation: true }],
    ['the await-customer mark', { awaitCustomerReply: true }],
    ['a common reply', { commonReplyId: 'x' }],
  ])('refuses %s as an unknown argument without calling the use case', async (_name, extra) => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', body: 'Hello', ...extra }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(true);
    expect(query.asked).toEqual([]);
    expect(logger.infos[0]?.fields).toMatchObject({ outcome: 'invalid_arguments' });
  });

  it.each<[string, McpReplyRefusal, string, string]>([
    ['a missing ticket', { kind: 'not_found' }, GET_TICKET_NOT_FOUND_TEXT, 'not_found'],
    ['a refusal without details', { kind: 'unavailable' }, REPLY_TO_TICKET_UNAVAILABLE_TEXT, 'unavailable'],
    ['a text with files', { kind: 'invalid' }, REPLY_TO_TICKET_INVALID_TEXT, 'invalid_arguments'],
    ['the hourly limit', { kind: 'rate_limited', retryAfterSeconds: 1500 }, replyRateLimitedText(1500), 'rate_limited'],
  ])('answers %s with its fixed text and isError', async (_name, refusal, text, outcome) => {
    const answer = await serverOf(new FakeQuery(Err(refusal))).handle(call({ ticket: 'BIL-7', body: CANARY }), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], isError: true } });
    expect(text).not.toMatch(/BIL-7|Canary|example\.com/u);
    expect(logger.infos[0]?.fields).toMatchObject({ outcome });
  });

  it('says in whole minutes, rounded up, when to retry', () => {
    expect(replyRateLimitedText(1)).toContain('in 1 minute.');
    expect(replyRateLimitedText(60)).toContain('in 1 minute.');
    expect(replyRateLimitedText(61)).toContain('in 2 minutes.');
    expect(replyRateLimitedText(3600)).toContain('in 60 minutes.');
  });

  it('logs ids, client and outcome only, never the text or the number', async () => {
    await serverOf(new FakeQuery(Ok(view))).handle(call({ ticket: 'BIL-7', body: CANARY }), ctx);

    expect(logger.infos.map((line) => line.event)).toEqual(['mcp_tool_called']);
    expect(JSON.stringify([logger.infos, logger.errors])).not.toMatch(/Canary|BIL-7|jane@/u);
  });

  it('lists with its own annotations only when its query says so, and needs its own scope', async () => {
    const hidden = new FakeQuery(Ok(view), false);
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; title: string; description: string; annotations: Record<string, unknown> }[] } }).result.tools;

    expect(await list(hidden)).toEqual([]);
    expect(hidden.listings).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:reply'] }]);
    const [tool] = await list(new FakeQuery(Ok(view)));
    expect(tool?.name).toBe('reply_to_ticket');
    expect(tool?.annotations).toMatchObject({ title: 'Reply to a ticket', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true });
    expect(tool?.description).toMatch(/show the agent the full text.*explicit approval/su);
    expect(tool?.description).toContain(`${MCP_REPLY_MINIMUM_UNDO_WINDOW_SECONDS} seconds`);
    expect(tool?.description).toContain('60 seconds'); // ADR-0153 §3: the longest undo window a product can have today
    expect(serverOf(hidden).scopesRequiredBy(JSON.stringify(call({ ticket: 'BIL-7', body: 'Hello' })))).toEqual(['mcp:reply']);
  });
});
