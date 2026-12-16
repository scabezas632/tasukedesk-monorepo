import type { McpActionRefusal } from '../../application/mcp-ticket-action.js';
import type { McpToolOutcome } from '../protocol/mcp-tool.js';
import { GET_TICKET_NOT_FOUND_TEXT } from './get-ticket.tool.js';

/** ADR-0156 §10: when to retry, in whole minutes (at least 1), from the seconds the limiter says. Nothing else about the window or the count. */
export const actionRateLimitedText = (retryAfterSeconds: number): string => {
  const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
  return `You have reached the limit of changes per hour for your account. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`;
};

/**
 * The outcome of a refusal of the shared pipeline (`McpTicketAction`), for every write tool of ADR-0156: a missing or unseen ticket answers like a number nobody has,
 * the limit says when to retry and every other refusal (a key that is off, a scope, Slackbot) is the tool's one fixed text, which names none of them.
 */
export function actionRefusalOutcome(refusal: McpActionRefusal, unavailableText: string): McpToolOutcome {
  switch (refusal.kind) {
    case 'not_found':
      return { kind: 'refused', reason: 'not_found', text: GET_TICKET_NOT_FOUND_TEXT };
    case 'rate_limited':
      return { kind: 'refused', reason: 'rate_limited', text: actionRateLimitedText(refusal.retryAfterSeconds) };
    case 'unavailable':
      return { kind: 'refused', reason: 'unavailable', text: unavailableText };
  }
}
