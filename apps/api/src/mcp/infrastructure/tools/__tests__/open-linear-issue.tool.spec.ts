import { openLinearIssueToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpLinearIssueView, McpLinearRefusal } from '../../../application/mcp-open-linear-issue.js';
import type { McpCaller } from '../../../application/mcp-caller.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { actionRateLimitedText } from '../action-refusal.js';
import { OPEN_LINEAR_ISSUE_LINEAR_TEXT, OPEN_LINEAR_ISSUE_NOT_LINKED_TEXT, OPEN_LINEAR_ISSUE_UNAVAILABLE_TEXT, openLinearIssueTool } from '../open-linear-issue.tool.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../get-ticket.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:linear'] };
const view: McpLinearIssueView = { ticketId: TICKET, productId: PRODUCT, number: 'BIL-7', created: true, issue: { identifier: 'ENG-123', url: 'https://linear.app/x/issue/ENG-123' } };

class FakeQuery {
  readonly asked: (McpCaller & { number: string })[] = [];
  readonly listings: McpCaller[] = [];
  constructor(
    private readonly answer: Result<McpLinearIssueView, McpLinearRefusal>,
    private readonly listed = true,
  ) {}
  execute(query: McpCaller & { number: string }): Promise<Result<McpLinearIssueView, McpLinearRefusal>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (args: Record<string, unknown>) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'open_linear_issue', arguments: args } });
type Answer = { result: { content: { text: string }[]; structuredContent?: unknown; isError: boolean } };

describe('the open_linear_issue tool (ADR-0156 §6)', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([openLinearIssueTool(query)], { clock: new FakeClock(), logger, version: '1' });
  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers the issue and whether it was created, and passes the call as the gate established it', async () => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7' }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(false);
    expect(openLinearIssueToolResultSchema.parse(answer.result.structuredContent)).toEqual({ ticket: 'BIL-7', created: true, issue: { identifier: 'ENG-123', url: 'https://linear.app/x/issue/ENG-123' } });
        expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:linear'], number: 'BIL-7' }]);
  });

  it.each([
    ['a team', { teamId: 'x' }],
    ['a title', { title: 'x' }],
  ])('refuses %s as an unknown argument without calling the query', async (_name, extra) => {
    const query = new FakeQuery(Ok(view));
    const answer = (await serverOf(query).handle(call({ ticket: 'BIL-7', ...extra }), ctx)) as unknown as Answer;

    expect(answer.result.isError).toBe(true);
    expect(query.asked).toEqual([]);
  });

  it.each<[string, McpLinearRefusal, string, string]>([
    ['a missing ticket', { kind: 'not_found' }, GET_TICKET_NOT_FOUND_TEXT, 'not_found'],
    ['a refusal without details', { kind: 'unavailable' }, OPEN_LINEAR_ISSUE_UNAVAILABLE_TEXT, 'unavailable'],
    ['a product without a link', { kind: 'not_linked' }, OPEN_LINEAR_ISSUE_NOT_LINKED_TEXT, 'unavailable'],
    ['a Linear that cannot be reached', { kind: 'linear_unavailable' }, OPEN_LINEAR_ISSUE_LINEAR_TEXT, 'unavailable'],
    ['the hourly limit', { kind: 'rate_limited', retryAfterSeconds: 600 }, actionRateLimitedText(600), 'rate_limited'],
  ])('answers %s with its fixed text and isError', async (_name, refusal, text, outcome) => {
    const answer = await serverOf(new FakeQuery(Err(refusal))).handle(call({ ticket: 'BIL-7' }), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text }], isError: true } });
    expect(text).not.toMatch(/BIL-7|example\.com/u);
    expect(logger.infos[0]?.fields).toMatchObject({ outcome });
  });

  it('logs ids, client and outcome only, never the text or the number', async () => {
    await serverOf(new FakeQuery(Ok(view))).handle(call({ ticket: 'BIL-7' }), ctx);
    expect(JSON.stringify([logger.infos, logger.errors])).not.toMatch(/BIL-7|jane@/u);
  });

  it('lists with its own annotations only when its query says so, asks for approval first and needs mcp:linear', async () => {
    const hidden = new FakeQuery(Ok(view), false);
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; description: string; annotations: Record<string, unknown> }[] } }).result.tools;

    expect(await list(hidden)).toEqual([]);
    const [tool] = await list(new FakeQuery(Ok(view)));
    expect(tool?.name).toBe('open_linear_issue');
    expect(tool?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true });
    expect(tool?.description).toMatch(/already has an issue.*creates nothing/su);
    expect(serverOf(hidden).scopesRequiredBy(JSON.stringify(call({ ticket: 'BIL-7' })))).toEqual(['mcp:linear']);
  });
});
