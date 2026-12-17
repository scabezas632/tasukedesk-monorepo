import { MCP_PRE_REGISTERED_CLIENT_IDS } from '@tasuke/contracts';
import { mcpContentOf, sameMcpContent } from '../../shared/kernel/mcp-content.js';
import type { McpContentFlags } from '../../shared/kernel/mcp-content.js';
import { mcpActionsOf, sameMcpActions } from '../../shared/kernel/mcp-actions.js';
import type { McpActionsFlags, McpActionsFlagsInput } from '../../shared/kernel/mcp-actions.js';

/**
 * ADR-0103 §6: the MCP clients an organization can enable. Mirrors `MCP_CLIENT_IDS` of `@tasuke/contracts` (a test fails when they diverge): adding a client is
 * one more entry in both. `claude` covers Claude web, Desktop and Claude Code (ADR-0103 §5, the closed list of its OAuth clients lives in the MCP context); `chatgpt`, `cursor` and `gemini` (Antigravity and Gemini CLI) follow ADR-0132 §1, and `mcp-remote` (the local bridge) is its own client (ADR-0133 §1).
 */
export const MCP_CLIENT_IDS = ['slackbot', 'claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote'] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

/**
 * One enabled client as the organization keeps it, with the five kinds of ticket content (ADR-0157 §1 added `attachments`, never offered to Slackbot) the organization allows it to receive (ADR-0104 §7: the first key of
 * each kind, off by default; the second is the product's switch) and which actions it may take as the agent (ADR-0153 §5 `reply`, ADR-0156 §8 the four groups
 * `editTicket`, `internalNote`, `escalate` and `linearIssue`: the client key of each action, off by default; the second is the product's switch). Slackbot never has
 * an action (ADR-0153 §6, ADR-0156 §9).
 */
export interface McpClientEntry extends McpContentFlags, McpActionsFlags {
  readonly client: McpClientId;
}

/** An entry as a request or a store of before ADR-0104, ADR-0153 and ADR-0156 gives it: a kind or an action left out is off. */
export type McpClientEntryInput = { readonly client: McpClientId } & Readonly<Partial<Record<keyof McpContentFlags, boolean | undefined>>> & Exclude<McpActionsFlagsInput, null | undefined>;

/** Each client once (its first entry), in the order of `MCP_CLIENT_IDS`, with its five content flags and its five action flags said: two lists that enable the same clients with the same flags are the same list. */
export function canonicalMcpClients(entries: readonly McpClientEntryInput[]): readonly McpClientEntry[] {
  return MCP_CLIENT_IDS.flatMap((client) => {
    const first = entries.find((entry) => entry.client === client);
    return first === undefined ? [] : [{ client, ...mcpContentOf(first), ...mcpActionsOf(first) }];
  });
}

export const sameMcpClients = (a: readonly McpClientEntry[], b: readonly McpClientEntry[]): boolean =>
  a.length === b.length && a.every((entry, index) => entry.client === b[index]?.client && sameMcpContent(entry, b[index]) && sameMcpActions(entry, b[index]));

/** Why a client cannot be enabled now. Mirrors `MCP_CLIENT_UNAVAILABLE_REASONS` of `@tasuke/contracts`. */
export type McpClientUnavailableReason = 'SLACK_NOT_CONNECTED' | 'SLACK_SIGNING_SECRET_MISSING';

/**
 * What each client needs from the installation: Slackbot works through its Slack app (ADR-0077 §8, scoped to Slackbot by ADR-0103 §6) with its signing
 * secret saved (ADR-0077 §5: «Sin él, el MCP no se puede encender»); `null`, nothing: Claude, ChatGPT, Cursor and Gemini are always available (ADR-0037, ADR-0103 §6, ADR-0132 §1).
 */
export const MCP_CLIENT_NEEDS: Readonly<Record<McpClientId, 'SLACK' | null>> = { slackbot: 'SLACK', claude: null, chatgpt: null, cursor: null, gemini: null, 'mcp-remote': null };

/** Where a known client stands: enabled or not, and whether it can be enabled now (with the reason when it cannot). */
export interface McpClientStanding {
  readonly client: McpClientId;
  readonly enabled: boolean;
  readonly available: boolean;
  readonly unavailableReason: McpClientUnavailableReason | null;
  /** ADR-0132 §3: the public client id the agent configures by hand (Cursor, Gemini CLI, mcp-remote); left out for every other client. */
  readonly preRegisteredClientId?: string;
}

/** What the installation's Slack app offers now: connected or not, and whether its signing secret is saved. */
export interface SlackStanding {
  readonly connected: boolean;
  readonly signingSecretSaved: boolean;
}

/** Why a client cannot be enabled now, `null` when it can: Slack connected is checked first, then its signing secret. */
export function mcpClientUnavailableReason(client: McpClientId, slack: SlackStanding): McpClientUnavailableReason | null {
  if (MCP_CLIENT_NEEDS[client] !== 'SLACK') return null;
  if (!slack.connected) return 'SLACK_NOT_CONNECTED';
  return slack.signingSecretSaved ? null : 'SLACK_SIGNING_SECRET_MISSING';
}

/** The public client id of each client configured by hand (ADR-0132 §3), read from the one map in the contracts: a client added there is served here too. */
const PRE_REGISTERED_CLIENT_IDS: Readonly<Partial<Record<McpClientId, string>>> = MCP_PRE_REGISTERED_CLIENT_IDS;

/** Every known client, in the order of `MCP_CLIENT_IDS`, with where it stands given the enabled ones and what the Slack app offers. */
export function mcpClientCatalog(enabled: readonly McpClientEntry[], slack: SlackStanding): readonly McpClientStanding[] {
  return MCP_CLIENT_IDS.map((client) => {
    const unavailableReason = mcpClientUnavailableReason(client, slack);
    const standing = { client, enabled: enabled.some((entry) => entry.client === client), available: unavailableReason === null, unavailableReason };
    const preRegisteredClientId = PRE_REGISTERED_CLIENT_IDS[client];
    return preRegisteredClientId === undefined ? standing : { ...standing, preRegisteredClientId };
  });
}
