import { listMyEscalationsToolResultSchema } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import type { EscalationFactsView } from '../../../application/get-ticket-facts.js';
import type { EscalationFactsList, EscalationFactsListView } from '../../../application/list-escalation-facts.js';
import { McpToolServer } from '../../protocol/mcp-server.js';
import type { McpCallContext } from '../../protocol/mcp-tool.js';
import { listMyEscalationsTool } from '../list-my-escalations.tool.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';
const TEAM = '00000000-0000-7000-8000-0000000000d2';
const actor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM] };
const ctx: McpCallContext = { actor, client: 'claude', panelUrl: 'https://desk.example.com' };

const row: EscalationFactsView = { escalationId: ESCALATION, productId: PRODUCT, state: 'PENDING', teamName: 'Finance', level: 2, assigneeName: null, sla: { take: 'AT_RISK', resolve: 'ON_TIME' }, linkedTickets: 1 };

/** ADR-0077 §2–§3: `list_my_escalations` through the protocol core: one closed view, facts only, at most 10 rows and the link «ver todo en el panel». */
describe('the list_my_escalations tool', () => {
  let asked: { actor: ActorRef; view?: EscalationFactsListView | undefined }[];
  let answer: EscalationFactsList;
  let server: McpToolServer;

  beforeEach(() => {
    asked = [];
    answer = { escalations: [row], queueTeamId: null };
    server = new McpToolServer([listMyEscalationsTool({ execute: (q) => (asked.push(q), Promise.resolve(answer)) })], { clock: new FakeClock(), logger: new FakeAppLogger(), version: '1.0.0' });
  });

  type CallResult = { result: { structuredContent?: unknown; isError: boolean } };
  const call = async (args: unknown, context: McpCallContext = ctx) =>
    ((await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_my_escalations', arguments: args } }, context)) as unknown as CallResult).result;

  it('is listed read-only, with a title and its closed input schema', async () => {
    const listed = (await server.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)) as unknown as { result: { tools: { name: string; title: string; annotations: Record<string, unknown>; inputSchema: { additionalProperties: boolean } }[] } };

    expect(listed.result.tools[0]).toMatchObject({ name: 'list_my_escalations', title: 'List my escalations', annotations: { title: 'List my escalations', readOnlyHint: true, destructiveHint: false }, inputSchema: { additionalProperties: false } });
  });

  it('hands the view to the query as the agent of the call, and answers each escalation as facts with its link', async () => {
    const result = await call({ view: 'assigned' });

    expect(asked).toEqual([{ actor, view: 'assigned' }]);
    expect(listMyEscalationsToolResultSchema.parse(result.structuredContent)).toEqual({
      escalations: [{ state: 'PENDING', team: 'Finance', level: 2, assignee: null, sla: { take: 'AT_RISK', resolve: 'ON_TIME' }, linkedTickets: 1, url: `https://desk.example.com/escalations/${ESCALATION}?product=${PRODUCT}` }],
      url: 'https://desk.example.com/my-escalations?scope=assigned',
    });
  });

  // ADR-0136 §5: the closed output schema accepts `take: null` for an escalation without a live take clock.
  it('answers `sla.take: null` for an escalation without a live take clock', async () => {
    answer = { escalations: [{ ...row, sla: { take: null, resolve: 'ON_TIME' } }], queueTeamId: null };

    const result = await call({ view: 'assigned' });

    expect(result.isError).toBe(false);
    expect(listMyEscalationsToolResultSchema.parse(result.structuredContent).escalations.map((escalation) => escalation.sla)).toEqual([{ take: null, resolve: 'ON_TIME' }]);
  });

  it.each([
    [{}, null, 'https://desk.example.com/my-escalations'],
    [{ view: 'all' }, null, 'https://desk.example.com/my-escalations'],
    [{ view: 'opened' }, null, 'https://desk.example.com/my-escalations?scope=opened'],
    [{ view: 'teams' }, null, 'https://desk.example.com/escalations'],
    [{ view: 'teams' }, TEAM, `https://desk.example.com/escalations?teamId=${TEAM}&product=${PRODUCT}`],
  ])('links «ver todo en el panel» to the view: %j', async (args, queueTeamId, url) => {
    answer = { escalations: [row], queueTeamId };

    expect(listMyEscalationsToolResultSchema.parse((await call(args)).structuredContent).url).toBe(url);
  });

  it('links the plain queue page when the one team\'s queue is empty: the panel opens a team only in its own product, which no row names then', async () => {
    answer = { escalations: [], queueTeamId: TEAM };

    expect(listMyEscalationsToolResultSchema.parse((await call({ view: 'teams' })).structuredContent).url).toBe('https://desk.example.com/escalations');
  });

  it('answers no links without the panel address', async () => {
    const parsed = listMyEscalationsToolResultSchema.parse((await call({}, { actor, client: 'slackbot' })).structuredContent);

    expect(parsed.url).toBeNull();
    expect(parsed.escalations[0]?.url).toBeNull();
  });

  it.each([[{ view: 'mine' }], [{ state: 'closed' }], [{ teamId: TEAM }]])('refuses %j before the query is asked', async (args) => {
    expect((await call(args)).isError).toBe(true);
    expect(asked).toEqual([]);
  });
});
