import type { McpClients } from '@tasuke/sdk';

/**
 * ADR-0104 §2: the five kinds of ticket content an AI assistant may receive, in the order the panel shows them. Each one leaves only with its two keys on: the
 * permission of the assistant (on its page) and the switch of the ticket's product. The API is the authority on both.
 */
export const MCP_CONTENT_KINDS = ['conversation', 'internalNotes', 'escalationDialogue', 'ticketData', 'attachments'] as const;
export type McpContentKind = (typeof MCP_CONTENT_KINDS)[number];
export type McpContentFlags = Record<McpContentKind, boolean>;

export const NO_MCP_CONTENT: Readonly<McpContentFlags> = Object.freeze({ conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false });

/** The five flags of an entry, each off unless it is exactly `true` (an answer of an API of before ADR-0104 has none). */
export const contentOf = (entry: Partial<Record<McpContentKind, unknown>> | undefined): McpContentFlags => ({
  conversation: entry?.conversation === true,
  internalNotes: entry?.internalNotes === true,
  escalationDialogue: entry?.escalationDialogue === true,
  ticketData: entry?.ticketData === true,
  attachments: entry?.attachments === true,
});

/**
 * ADR-0157 §1: the kinds the panel offers as a permission of one client. Attachments are for OAuth clients only (the MCP of Slackbot has no `get_attachment`, and the API
 * refuses the permission for it), so Slackbot's page never shows the box; every other client has the five.
 */
export const contentKindsFor = (client: string): readonly McpContentKind[] => (ANSWERS_IN_SLACK.has(client) ? MCP_CONTENT_KINDS.filter((kind) => kind !== 'attachments') : MCP_CONTENT_KINDS);

/** The enabled clients that the organization allows to receive a kind, in the order of the list (none while it is not read). */
export const clientsAllowed = (view: Pick<McpClients, 'clients'> | null | undefined, kind: McpContentKind): string[] =>
  (view?.clients ?? []).filter((entry) => contentOf(entry)[kind]).map((entry) => entry.client);

/** Slackbot answers inside Slack (ADR-0077 §3): every warning says the answer may land in a channel, and the internal kinds that it may be an external one. */
const ANSWERS_IN_SLACK: ReadonlySet<string> = new Set(['slackbot']);
const INTERNAL_KINDS: ReadonlySet<McpContentKind> = new Set(['internalNotes', 'escalationDialogue']);

/**
 * ADR-0104 §8: the sentences of the third-party warning of a kind for a client, in order: what the provider's AI processes, then, for Slackbot, that the answer
 * may land in a Slack channel and, for internal notes and escalation dialogue, explicitly that the question and the answer may happen in an `external` (Slack
 * Connect) channel shared with another company.
 */
export function mcpContentWarningKeys(client: string, kind: McpContentKind): string[] {
  const keys = [`aiAssistants.content.warning.${kind}`];
  if (!ANSWERS_IN_SLACK.has(client)) return keys;
  keys.push('aiAssistants.content.warning.slackChannel');
  if (INTERNAL_KINDS.has(kind)) keys.push('aiAssistants.content.warning.externalChannel');
  return keys;
}
