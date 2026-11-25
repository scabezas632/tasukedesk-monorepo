import { getEscalationDialogueToolResultSchema, MCP_TEXT_CONTINUES_MARK } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { EscalatedTicketNotFoundError } from '../../../../escalations/domain/escalation.errors.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import type { McpEscalationDialogueView } from '../../../application/mcp-escalation-dialogue.js';
import type { McpConversationCaller } from '../../../application/mcp-ticket-conversation.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { GET_ESCALATION_DIALOGUE_UNAVAILABLE_TEXT, getEscalationDialogueTool } from '../get-escalation-dialogue.tool.js';

const TICKET = '00000000-0000-7000-8000-0000000000e1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';
const TEAM = '00000000-0000-7000-8000-0000000000c2';
const CANARY = 'Canary question of the team';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com', scopes: ['mcp:tickets', 'mcp:escalation-dialogue'] };
const at = (minute: number): Date => new Date(Date.UTC(2026, 10, 25, 10, minute));

const view: McpEscalationDialogueView = {
  ticketId: TICKET,
  productId: PRODUCT,
  escalations: [
    {
      escalationId: ESCALATION,
      productId: PRODUCT,
      state: 'RESOLVED',
      teamId: TEAM,
      teamName: 'Tech L2',
      level: 2,
      openedAt: at(0),
      closedAt: at(9),
      steps: [
        { kind: 'INFORMATION_REQUESTED', side: 'TEAM', at: at(1), text: CANARY, truncated: false },
        { kind: 'ESCALATION_NOTE', side: null, at: at(2), text: 'A note cut her', truncated: true },
      ],
      earlierSteps: 3,
    },
  ],
  moreEscalations: 2,
};

class FakeQuery {
  readonly asked: (McpConversationCaller & { number: string })[] = [];
  readonly listings: McpConversationCaller[] = [];
  constructor(
    private readonly answer: Result<McpEscalationDialogueView, EscalatedTicketNotFoundError>,
    private readonly listed = true,
  ) {}
  execute(query: McpConversationCaller & { number: string }): Promise<Result<McpEscalationDialogueView, EscalatedTicketNotFoundError>> {
    this.asked.push(query);
    return Promise.resolve(this.answer);
  }
  listedFor(caller: McpConversationCaller): Promise<boolean> {
    this.listings.push(caller);
    return Promise.resolve(this.listed);
  }
}

const call = (number: string) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_escalation_dialogue', arguments: { number } } });

/** ADR-0104 §5: `get_escalation_dialogue` through the common tool layer: an allowlist of fields, one fixed text for every failure. */
describe('the get_escalation_dialogue tool', () => {
  let logger: FakeAppLogger;
  const serverOf = (query: FakeQuery) => new McpToolServer([getEscalationDialogueTool(query)], { clock: new FakeClock(), logger, version: '1' });

  beforeEach(() => {
    logger = new FakeAppLogger();
  });

  it('answers the escalations as the allowlist: facts, steps with the continuation mark when cut, the counts and the links', async () => {
    const query = new FakeQuery(Ok(view));

    const answer = (await serverOf(query).handle(call('BIL-7'), ctx)) as unknown as { result: { structuredContent: unknown; isError: boolean } };

    expect(answer.result.isError).toBe(false);
    expect(getEscalationDialogueToolResultSchema.parse(answer.result.structuredContent)).toEqual({
      number: 'BIL-7',
      escalations: [
        {
          state: 'RESOLVED',
          team: 'Tech L2',
          level: 2,
          openedAt: '2026-11-25T10:00:00.000Z',
          closedAt: '2026-11-25T10:09:00.000Z',
          steps: [
            { kind: 'INFORMATION_REQUESTED', side: 'TEAM', at: '2026-11-25T10:01:00.000Z', text: CANARY, truncated: false },
            { kind: 'ESCALATION_NOTE', side: null, at: '2026-11-25T10:02:00.000Z', text: `A note cut her ${MCP_TEXT_CONTINUES_MARK}`, truncated: true },
          ],
          earlierSteps: 3,
          url: `https://desk.example.com/escalations/${ESCALATION}?product=${PRODUCT}`,
        },
      ],
      moreEscalations: 2,
      url: `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`,
    });
    expect(JSON.stringify(answer)).not.toContain(TEAM); // the team by its name, never its id
    expect(query.asked).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:escalation-dialogue'], number: 'BIL-7' }]);
  });

  it('answers every failure with the same fixed text, which names nothing it was asked', async () => {
    const answer = await serverOf(new FakeQuery(Err(new EscalatedTicketNotFoundError()))).handle(call('BIL-7'), ctx);

    expect(answer).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: GET_ESCALATION_DIALOGUE_UNAVAILABLE_TEXT }], isError: true } });
    expect(GET_ESCALATION_DIALOGUE_UNAVAILABLE_TEXT).not.toContain('BIL-7');
  });

  it('logs the call by its outcome and ids only, never a text or the number', async () => {
    await serverOf(new FakeQuery(Ok(view))).handle(call('BIL-7'), ctx);

    expect(logger.infos.map((line) => line.event)).toEqual(['mcp_tool_called']);
    expect(JSON.stringify([logger.infos, logger.errors])).not.toMatch(/Canary|BIL-7|Tech L2|note cut/u);
  });

  it('is listed only when its query says so for the caller, and needs its own scope', async () => {
    const hidden = new FakeQuery(Ok(view), false);
    const list = async (query: FakeQuery) =>
      ((await serverOf(query).handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] } }).result.tools;

    expect(await list(hidden)).toEqual([]);
    expect(hidden.listings).toEqual([{ actor, client: 'claude', scopes: ['mcp:tickets', 'mcp:escalation-dialogue'] }]);
    expect((await list(new FakeQuery(Ok(view)))).map((tool) => [tool.name, tool.annotations.readOnlyHint])).toEqual([['get_escalation_dialogue', true]]);
    expect(serverOf(hidden).scopesRequiredBy(JSON.stringify(call('BIL-7')))).toEqual(['mcp:escalation-dialogue']);
  });
});
