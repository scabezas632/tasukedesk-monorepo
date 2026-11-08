/**
 * ADR-0103 §6: the MCP clients an organization can enable. Mirrors `MCP_CLIENT_IDS` of `@tasuke/contracts` (a test fails when they diverge): adding a client is
 * one more entry in both. `claude` covers Claude web, Desktop and Claude Code (ADR-0103 §5, the closed list of its OAuth clients lives in the MCP context).
 */
export const MCP_CLIENT_IDS = ['slackbot', 'claude'] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

/** One enabled client as the organization keeps it. An object, so the per-client flags of a later ADR can join it without changing its shape. */
export interface McpClientEntry {
  readonly client: McpClientId;
}

/** Each client once, in the order of `MCP_CLIENT_IDS`: two lists that enable the same clients are the same list. */
export function canonicalMcpClients(entries: readonly McpClientEntry[]): readonly McpClientEntry[] {
  const wanted = new Set(entries.map((entry) => entry.client));
  return MCP_CLIENT_IDS.filter((client) => wanted.has(client)).map((client) => ({ client }));
}

export const sameMcpClients = (a: readonly McpClientEntry[], b: readonly McpClientEntry[]): boolean =>
  a.length === b.length && a.every((entry, index) => entry.client === b[index]?.client);

/** Why a client cannot be enabled now. Mirrors `MCP_CLIENT_UNAVAILABLE_REASONS` of `@tasuke/contracts`. */
export type McpClientUnavailableReason = 'SLACK_NOT_CONNECTED' | 'SLACK_SIGNING_SECRET_MISSING';

/**
 * What each client needs from the installation: Slackbot works through its Slack app (ADR-0077 §8, scoped to Slackbot by ADR-0103 §6) with its signing
 * secret saved (ADR-0077 §5: «Sin él, el MCP no se puede encender»); `null`, nothing: Claude is always available (ADR-0037, ADR-0103 §6).
 */
export const MCP_CLIENT_NEEDS: Readonly<Record<McpClientId, 'SLACK' | null>> = { slackbot: 'SLACK', claude: null };

/** Where a known client stands: enabled or not, and whether it can be enabled now (with the reason when it cannot). */
export interface McpClientStanding {
  readonly client: McpClientId;
  readonly enabled: boolean;
  readonly available: boolean;
  readonly unavailableReason: McpClientUnavailableReason | null;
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

/** Every known client, in the order of `MCP_CLIENT_IDS`, with where it stands given the enabled ones and what the Slack app offers. */
export function mcpClientCatalog(enabled: readonly McpClientEntry[], slack: SlackStanding): readonly McpClientStanding[] {
  return MCP_CLIENT_IDS.map((client) => {
    const unavailableReason = mcpClientUnavailableReason(client, slack);
    return { client, enabled: enabled.some((entry) => entry.client === client), available: unavailableReason === null, unavailableReason };
  });
}
