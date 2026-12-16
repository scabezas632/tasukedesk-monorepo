import { MAX_ACTION_LIMIT_PER_HOUR, MIN_ACTION_LIMIT_PER_HOUR } from '../../shared/utils/mcp-action-limit';
import { MAX_REPLY_LIMIT_PER_HOUR, MIN_REPLY_LIMIT_PER_HOUR } from '../../shared/utils/mcp-reply-limit';

/**
 * ADR-0153 §5, ADR-0156 §8: the actions an AI assistant may take: replying to tickets and the four groups of ADR-0156 (editing them, internal notes, escalating and the
 * Linear issue). They are never an entry of `MCP_CONTENT_KINDS`: content is what an assistant reads, an action is what it does, and each has its own keys (the permission
 * of the assistant on its page and the switch of the ticket's product). The API is the authority on both.
 */
export const MCP_ACTIONS = ['reply', 'editTicket', 'internalNote', 'escalate', 'linearIssue'] as const;
export type McpAction = (typeof MCP_ACTIONS)[number];
/** One flag per action. */
export type McpActionFlags = Readonly<Record<McpAction, boolean>>;
export const NO_MCP_ACTIONS: McpActionFlags = Object.freeze({ reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false });

/** The kebab-case name of an action in a `data-part` (`editTicket` → `edit-ticket`); replying stays `reply`. */
export const actionPartOf = (action: McpAction): string => action.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** Whether an entry (or the switches of a product) has an action on: off unless it is exactly `true` (an answer of an API of before ADR-0153 or ADR-0156 has none). */
export const mcpActionOf = (entry: Partial<Record<McpAction, unknown>> | undefined, action: McpAction): boolean => entry?.[action] === true;
/** The five flags of an entry, each exactly `true` or off. */
export const mcpActionsOf = (entry: Partial<Record<McpAction, unknown>> | undefined): McpActionFlags => ({
  reply: mcpActionOf(entry, 'reply'),
  editTicket: mcpActionOf(entry, 'editTicket'),
  internalNote: mcpActionOf(entry, 'internalNote'),
  escalate: mcpActionOf(entry, 'escalate'),
  linearIssue: mcpActionOf(entry, 'linearIssue'),
});

/** Whether an entry of the list has replying on: off unless it is exactly `true` (an answer of an API of before ADR-0153 has none). */
export const replyOf = (entry: { reply?: unknown } | undefined): boolean => entry?.reply === true;

/** ADR-0153 §6, ADR-0156 §9: Slackbot never acts (it has no per-agent grant to carry the permission), so its page never offers an action and its entry never carries a flag. */
const CANNOT_ACT: ReadonlySet<string> = new Set(['slackbot']);
export const canActFrom = (client: string): boolean => !CANNOT_ACT.has(client);
/** ADR-0153 §6: replying, the first of the actions (`canActFrom`). */
export const canReplyFrom = canActFrom;


/** Whether a value is a limit the API takes: a whole number from 1 to 100. The API checks it again. */
export const isReplyLimit = (value: number): boolean => Number.isInteger(value) && value >= MIN_REPLY_LIMIT_PER_HOUR && value <= MAX_REPLY_LIMIT_PER_HOUR;

/** Whether a value is an action limit the API takes: a whole number from 1 to 500. The API checks it again. */
export const isActionLimit = (value: number): boolean => Number.isInteger(value) && value >= MIN_ACTION_LIMIT_PER_HOUR && value <= MAX_ACTION_LIMIT_PER_HOUR;
