/**
 * ADR-0103 §6: the MCP clients an organization can enable. Mirrors `MCP_CLIENT_IDS` of `@tasuke/contracts` (a test fails when they diverge): adding a client
 * (`claude`, slice 3c) is one more entry in both.
 */
export const MCP_CLIENT_IDS = ['slackbot'] as const;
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
export type McpClientUnavailableReason = 'SLACK_NOT_CONNECTED';

/** What each client needs from the installation: Slackbot works through its Slack app (ADR-0077 §8, scoped to Slackbot by ADR-0103 §6); `null`, nothing. */
export const MCP_CLIENT_NEEDS: Readonly<Record<McpClientId, 'SLACK' | null>> = { slackbot: 'SLACK' };

/** Where a known client stands: enabled or not, and whether it can be enabled now (with the reason when it cannot). */
export interface McpClientStanding {
  readonly client: McpClientId;
  readonly enabled: boolean;
  readonly available: boolean;
  readonly unavailableReason: McpClientUnavailableReason | null;
}

/** Every known client, in the order of `MCP_CLIENT_IDS`, with where it stands given the enabled ones and whether Slack is connected. */
export function mcpClientCatalog(enabled: readonly McpClientEntry[], slackConnected: boolean): readonly McpClientStanding[] {
  return MCP_CLIENT_IDS.map((client) => {
    const available = MCP_CLIENT_NEEDS[client] !== 'SLACK' || slackConnected;
    return { client, enabled: enabled.some((entry) => entry.client === client), available, unavailableReason: available ? null : 'SLACK_NOT_CONNECTED' };
  });
}
