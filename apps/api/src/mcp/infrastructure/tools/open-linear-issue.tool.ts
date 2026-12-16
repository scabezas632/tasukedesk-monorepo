import { openLinearIssueToolArgumentsSchema, openLinearIssueToolResultSchema } from '@tasuke/contracts';
import type { OpenLinearIssueToolArguments, OpenLinearIssueToolResult } from '@tasuke/contracts';
import { OPEN_LINEAR_ISSUE_SCOPES } from '../../application/mcp-open-linear-issue.js';
import type { McpLinearIssueView, McpOpenLinearIssue } from '../../application/mcp-open-linear-issue.js';
import type { McpCallContext, McpTool, McpToolOutcome } from '../protocol/mcp-tool.js';
import { actionRefusalOutcome } from './action-refusal.js';

/** ADR-0156 §6: one fixed text for every refusal that is not a missing ticket, a missing link or a Linear that cannot be reached. It names none of them. */
export const OPEN_LINEAR_ISSUE_UNAVAILABLE_TEXT = 'A Linear issue cannot be opened for this ticket through this assistant.';

/** The fixed text of a product that is not linked to a Linear team. */
export const OPEN_LINEAR_ISSUE_NOT_LINKED_TEXT = 'No Linear issue was opened: the ticket\'s product is not linked to a Linear team.';

/** The fixed text of a Linear that cannot be reached: not connected, revoked or down. It says nothing of why. */
export const OPEN_LINEAR_ISSUE_LINEAR_TEXT = 'No Linear issue was opened: Linear is not available for your organization right now.';

/** The strict whitelist of ADR-0156 §6: the number, whether it created the issue and the issue's identifier and address. */
const resultOf = (view: McpLinearIssueView): OpenLinearIssueToolResult => ({ ticket: view.number, created: view.created, issue: { identifier: view.issue.identifier, url: view.issue.url } });

/**
 * `open_linear_issue` (ADR-0156 §6): the Linear issue of a ticket as the agent who asks, through `RequestLinearIssue`, only with the keys of «Linear» (the scope
 * `mcp:linear`, the client's and the product's). Idempotent: a ticket with an issue answers it. It reaches Linear, so it is open-world. OAuth clients only.
 */
export function openLinearIssueTool(query: Pick<McpOpenLinearIssue, 'execute' | 'listedFor'>): McpTool {
  return {
    name: 'open_linear_issue',
    title: 'Open the Linear issue of a ticket',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    description:
      "Opens the Linear issue of one support ticket, by its exact number (for example IBU-1042), in the Linear team linked to the ticket's product, as the signed-in agent, only when your organization and the product allow it. If the ticket already has an issue, it answers that one and creates nothing. What is sent to Linear is what the organization already decided for its tickets; the customer's e-mail and phone never go. It answers the ticket number, whether this call created the issue, the issue identifier (for example ENG-123) and its link.",
    input: openLinearIssueToolArgumentsSchema,
    output: openLinearIssueToolResultSchema,
    scopes: OPEN_LINEAR_ISSUE_SCOPES,
    listedFor: (ctx: McpCallContext) => query.listedFor({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes }),
    async call(args: unknown, ctx: McpCallContext): Promise<McpToolOutcome> {
      const { ticket } = args as OpenLinearIssueToolArguments; // parsed with `input` by the server before the call
      const opened = await query.execute({ actor: ctx.actor, client: ctx.client, scopes: ctx.scopes, number: ticket });
      if (opened.isOk()) return { kind: 'ok', data: resultOf(opened.unwrap()) };
      const refusal = opened.unwrapErr();
      if (refusal.kind === 'not_linked') return { kind: 'refused', reason: 'unavailable', text: OPEN_LINEAR_ISSUE_NOT_LINKED_TEXT };
      if (refusal.kind === 'linear_unavailable') return { kind: 'refused', reason: 'unavailable', text: OPEN_LINEAR_ISSUE_LINEAR_TEXT };
      return actionRefusalOutcome(refusal, OPEN_LINEAR_ISSUE_UNAVAILABLE_TEXT);
    },
  };
}
