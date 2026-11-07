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
