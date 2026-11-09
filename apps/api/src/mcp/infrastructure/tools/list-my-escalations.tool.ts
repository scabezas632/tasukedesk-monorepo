import { listMyEscalationsToolArgumentsSchema, listMyEscalationsToolResultSchema } from '@tasuke/contracts';
import type { ListMyEscalationsToolArguments, ListMyEscalationsToolResult, McpEscalationView } from '@tasuke/contracts';
import type { EscalationFactsList, ListEscalationFacts } from '../../application/list-escalation-facts.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { escalationFactsOutput, panelLink } from './tool-output.js';

/**
 * The link «ver todo en el panel» (ADR-0077 §2): «Mis derivaciones» in the view asked (its `scope`), or the queue of the agent's teams. The queue page shows
 * one team at a time, of the product in use, and ignores a `teamId` of another product: the link names the team, and its product, as the Slack Home does,
 * when the agent is in exactly one team and a row names that product. Otherwise (several teams, or an empty queue) it is the plain page, which opens the
 * agent's first team of the product in use.
 */
function seeAllOf(view: McpEscalationView, list: EscalationFactsList, panelUrl: string | undefined): string | null {
  if (view !== 'teams') return panelLink(panelUrl, '/my-escalations', view === 'all' ? [] : [['scope', view]]);
  const productId = list.escalations[0]?.productId;
  if (list.queueTeamId === null || productId === undefined) return panelLink(panelUrl, '/escalations');
  return panelLink(panelUrl, '/escalations', [['teamId', list.queueTeamId]], productId);
}

/** `list_my_escalations` (ADR-0077 §2): the escalations that concern the agent, as facts (§3), read as the agent who asks. */
export function listMyEscalationsTool(query: Pick<ListEscalationFacts, 'execute'>): McpTool {
  return {
    name: 'list_my_escalations',
    title: 'List my escalations',
    description:
      'Lists up to 10 escalations that concern the signed-in agent in Tasuke Desk, in one view: all (the escalations of your help desk teams, the default), assigned (of the tickets assigned to you), opened (the ones you opened) or teams (the queue of your teams). Each row has the state, target team, level, assignee, level SLA badge, the number of linked tickets and a link to the panel, plus a link to see them all in the panel. It never returns the reason, summary, questions, answers or notes of an escalation, nor messages, e-mail addresses or phone numbers.',
    input: listMyEscalationsToolArgumentsSchema,
    output: listMyEscalationsToolResultSchema,
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { view } = args as ListMyEscalationsToolArguments; // parsed with `input` by the server before the call
      const list = await query.execute({ actor: ctx.actor, ...(view === undefined ? {} : { view }) });
      const result: ListMyEscalationsToolResult = { escalations: list.escalations.map((row) => escalationFactsOutput(row, ctx.panelUrl)), url: seeAllOf(view ?? 'all', list, ctx.panelUrl) };
      return { kind: 'ok', data: result };
    },
  };
}
