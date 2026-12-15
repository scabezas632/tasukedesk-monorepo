/**
 * ADR-0153 §5: the actions an AI assistant may take (replying to tickets). They are never an entry of `MCP_CONTENT_KINDS`: content is what an assistant reads, an action
 * is what it does, and each has its own keys (the permission of the assistant on its page and the switch of the ticket's product). The API is the authority on both.
 */

/** Whether an entry of the list has replying on: off unless it is exactly `true` (an answer of an API of before ADR-0153 has none). */
export const replyOf = (entry: { reply?: unknown } | undefined): boolean => entry?.reply === true;

/** ADR-0153 §6: Slackbot never replies (it has no per-agent grant to carry the permission), so its page never offers the action and its entry never carries the flag. */
const CANNOT_REPLY: ReadonlySet<string> = new Set(['slackbot']);
export const canReplyFrom = (client: string): boolean => !CANNOT_REPLY.has(client);

/** ADR-0153 §7: the replies per agent per hour while the organization never set it, and the range it may be set to (the contracts' `MCP_REPLY_LIMIT` constants; the admin imports only the SDK). */
export const DEFAULT_REPLY_LIMIT_PER_HOUR = 20;
export const MIN_REPLY_LIMIT_PER_HOUR = 1;
export const MAX_REPLY_LIMIT_PER_HOUR = 100;

/** Whether a value is a limit the API takes: a whole number from 1 to 100. The API checks it again. */
export const isReplyLimit = (value: number): boolean => Number.isInteger(value) && value >= MIN_REPLY_LIMIT_PER_HOUR && value <= MAX_REPLY_LIMIT_PER_HOUR;
