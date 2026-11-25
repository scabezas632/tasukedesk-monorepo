import {
  getEscalationDialogueToolArgumentsSchema,
  getEscalationDialogueToolResultSchema,
  MCP_DIALOGUE_ESCALATIONS,
  MCP_DIALOGUE_STEP_TEXT_LENGTH,
  MCP_DIALOGUE_STEPS,
  MCP_TEXT_CONTINUES_SUFFIX,
} from '@tasuke/contracts';
import type { GetEscalationDialogueToolArguments, GetEscalationDialogueToolResult } from '@tasuke/contracts';
import { ESCALATION_DIALOGUE_SCOPES } from '../../application/mcp-escalation-dialogue.js';
import type { McpEscalationDialogue, McpEscalationDialogueView } from '../../application/mcp-escalation-dialogue.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { panelLink } from './tool-output.js';

/**
 * ADR-0104 §5: one fixed text for every failure (a number nobody has, a ticket the agent may not read, a client or a product without the dialogue): "not found",
 * "not allowed" and "not available" look identical, so the answer never tells which check failed nor whether the ticket or its product exist.
 */
export const GET_ESCALATION_DIALOGUE_UNAVAILABLE_TEXT = 'No escalation dialogue of a ticket with that number is available to you.';

/** The strict whitelist of ADR-0104 §5: each field named, nothing passed through (never a person, an id or a file name). A cut text ends with the continuation mark. */
function resultOf(number: string, view: McpEscalationDialogueView, panelUrl: string | undefined): GetEscalationDialogueToolResult {
  return {
    number,
    escalations: view.escalations.map((escalation) => ({
      state: escalation.state,
      team: escalation.teamName,
      level: escalation.level,
      openedAt: escalation.openedAt.toISOString(),
      closedAt: escalation.closedAt === null ? null : escalation.closedAt.toISOString(),
      steps: escalation.steps.map((step) => ({
        kind: step.kind,
        side: step.side,
        at: step.at.toISOString(),
        text: step.truncated ? `${step.text}${MCP_TEXT_CONTINUES_SUFFIX}` : step.text,
        truncated: step.truncated,
      })),
      earlierSteps: escalation.earlierSteps,
      url: panelLink(panelUrl, `/escalations/${encodeURIComponent(escalation.escalationId)}`, [], escalation.productId),
    })),
    moreEscalations: view.moreEscalations,
    url: panelLink(panelUrl, `/inbox/${encodeURIComponent(view.ticketId)}`, [], view.productId),
  };
}

/**
 * `get_escalation_dialogue` (ADR-0104 §5): the dialogue of the escalations of a ticket by its exact number, as the agent who asks reads it in the panel, only with
 * its two keys (and, through OAuth, its scope). Listed only for a caller who may receive it in one of their products.
 */
export function getEscalationDialogueTool(query: Pick<McpEscalationDialogue, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'get_escalation_dialogue',
    title: 'Get the escalation dialogue of a ticket',
    description:
      `Reads the internal escalations of one support ticket by its exact number (for example IBU-1042) as the signed-in agent sees them in Tasuke Desk, only when your organization and the ticket's product allow it: up to ${MCP_DIALOGUE_ESCALATIONS} escalations (open ones first, then the most recent), each with its state, target team, level and dates, and its ${MCP_DIALOGUE_STEPS} most recent steps with text in chronological order (OPENED with the reason and summary, INFORMATION_REQUESTED, INFORMATION_PROVIDED, REDIRECTED, RESOLVED, RETURNED, ESCALATION_NOTE). Each step says which side wrote it (HELP_DESK or TEAM), when, and its plain text (the customer's e-mail address replaced, cut at ${MCP_DIALOGUE_STEP_TEXT_LENGTH} characters). It also says how many escalations and steps are not included and links to the panel. It never returns people's names, attachments or their names, or e-mail addresses.`,
    input: getEscalationDialogueToolArgumentsSchema,
    output: getEscalationDialogueToolResultSchema,
    scopes: ESCALATION_DIALOGUE_SCOPES,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { number } = args as GetEscalationDialogueToolArguments; // parsed with `input` by the server before the call
      const read = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number });
      if (read.isErr()) return { kind: 'refused', reason: 'not_found', text: GET_ESCALATION_DIALOGUE_UNAVAILABLE_TEXT };
      return { kind: 'ok', data: resultOf(number, read.unwrap(), ctx.panelUrl) };
    },
  };
}
