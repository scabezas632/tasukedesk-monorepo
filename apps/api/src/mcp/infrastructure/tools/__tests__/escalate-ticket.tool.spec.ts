import { escalateTicketToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpEscalateRefusal, McpEscalationView } from '../../../application/mcp-escalate-ticket.js';
import type { McpCaller } from '../../../application/mcp-caller.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { actionRateLimitedText } from '../action-refusal.js';
import { ESCALATE_TICKET_INVALID_TEXT, ESCALATE_TICKET_TEAM_TEXT, ESCALATE_TICKET_UNAVAILABLE_TEXT, escalateTicketTool } from '../escalate-ticket.tool.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../get-ticket.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const ESCALATION = '00000000-0000-7000-8000-0000000000d1';
const TEAM = '00000000-0000-7000-8000-0000000000c2';
const CANARY = 'Canary reason text for jane@example.com';
const ARGS = { ticket: 'BIL-7', teamId: TEAM, reason: CANARY, summary: 'Canary summary' };
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:escalate'] };
const view: McpEscalationView = { ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', escalationId: ESCALATION, team: { id: TEAM, name: 'Billing L2' } };

class FakeQuery {
  readonly asked: (McpCaller & { number: string; teamId: string; reason: string; summary: string })[] = [];
  readonly listings: McpCaller[] = [];
  constructor(
    private readonly answer: Result<McpEscalationView, McpEscalateRefusal>,
    private readonly listed = true,
  ) {}
  execute(query: McpCaller & { number: string; teamId: string; reason: string; summary: string }): Promise<Result<McpEscalationView, McpEscalateRefusal>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'escalate_ticket', arguments: args } });
type Answer = { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } };

describe('the escalate_ticket tool (ADR-0156 §5)', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([escalateTicketTool(query)], { clock: new FakeClock(), logger, version: '1' });
  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers the facts of the escalation and the ticket link, never its texts, and passes the call as the gate established it', async () => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call(ARGS), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(false);
    expect(escalateTicketToolResultSchema.parse(answer.result.structuredContent)).toEqual({ ticket: 'BIL-7', escalationId: ESCALATION, team: { id: TEAM, name: 'Billing L2' }, url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}` });
    expect(JSON.stringify(answer)).not.toContain('Canary');
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:escalate'], number: 'BIL-7', teamId: TEAM, reason: CANARY, summary: 'Canary summary' }]);
  });

  it.each([
    ['a priority', { priority: 'HIGH' }],
    ['an assignee', { assigneeId: TEAM }],
  ])('refuses %s as an unknown argument without calling the query', async (_name, extra) => {
    const query = new FakeQuery(Ok(view));
    const answer = (await serverOf(query).handle(call({ ...ARGS, ...extra }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(true);
    expect(query.asked).toEqual([]);
  });

  it.each<[string, McpEscalateRefusal, string, string]>([
    ['a missing ticket', { kind: 'not_found' }, GET_TICKET_NOT_FOUND_TEXT, 'not_found'],
    ['a refusal without details', { kind: 'unavailable' }, ESCALATE_TICKET_UNAVAILABLE_TEXT, 'unavailable'],
    ['a text the domain refuses', { kind: 'invalid' }, ESCALATE_TICKET_INVALID_TEXT, 'invalid_arguments'],
    ['a team that is not offered', { kind: 'invalid_team' }, ESCALATE_TICKET_TEAM_TEXT, 'invalid_arguments'],
    ['the hourly limit', { kind: 'rate_limited', retryAfterSeconds: 600 }, actionRateLimitedText(600), 'rate_limited'],
  ])('answers %s with its fixed text and isError', async (_name, refusal, text, outcome) => {
    const answer = await serverOf(new FakeQuery(Err(refusal))).handle(call(ARGS), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], isError: true } });
    expect(text).not.toMatch(/BIL-7|Canary|example\.com/u);
    expect(logger.infos[0]?.fields).toMatchObject({ outcome });
  });

  it('logs ids, client and outcome only, never the text or the number', async () => {
    await serverOf(new FakeQuery(Ok(view))).handle(call(ARGS), ctx);
    expect(JSON.stringify([logger.infos, logger.errors])).not.toMatch(/Canary|BIL-7|jane@/u);
  });

  it('lists with its own annotations only when its query says so, asks for approval first and needs mcp:escalate', async () => {
    const hidden = new FakeQuery(Ok(view), false);
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; description: string; annotations: Record<string, unknown> }[] } }).result.tools;

    expect(await list(hidden)).toEqual([]);
    const [tool] = await list(new FakeQuery(Ok(view)));
    expect(tool?.name).toBe('escalate_ticket');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
    expect(tool?.description).toMatch(/show the agent the team, the reason and the summary.*explicit approval/su);
    expect(serverOf(hidden).scopesRequiredBy(JSON.stringify(call(ARGS)))).toEqual(['mcp:escalate']);
  });
});
