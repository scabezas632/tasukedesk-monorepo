import type { McpClientStanding, McpClients } from '@tasuke/sdk';

/** ADR-0103 §6: the page of «Asistentes de IA» and the page of each client, deep-linkable. */
export const AI_ASSISTANTS_ADDRESS = '/platform/ai-assistants';
export const aiAssistantAddress = (client: string): string => `${AI_ASSISTANTS_ADDRESS}/${client}`;

/** What a client's tile and page say of it: its name, its provider and its lines. */
export type AiAssistantText = 'name' | 'provider' | 'description' | 'detail';

/**
 * The copy of a client, from `aiAssistants.clients.<client>`. A client the API knows before this panel has copy for it is named by its id, so the catalog
 * still shows it (the API is the authority on which clients exist).
 */
export const aiAssistantText = (t: (key: string) => string, te: (key: string) => boolean, client: string, part: AiAssistantText): string => {
  const key = `aiAssistants.clients.${client}.${part}`;
  return te(key) ? t(key) : client;
};

/** Where a client stands as the panel says it: «Habilitado», «Deshabilitado», «No disponible», or enabled while what it needs is gone. */
export type AiAssistantDisplayState = 'enabled' | 'disabled' | 'unavailable' | 'enabledDisconnected';

export function aiAssistantDisplayState(standing: McpClientStanding): AiAssistantDisplayState {
  if (standing.enabled) return standing.available ? 'enabled' : 'enabledDisconnected';
  return standing.available ? 'disabled' : 'unavailable';
}

/** The whole list of enabled clients after enabling or disabling one: the API takes the whole list, each client once. */
export function clientsAfter(view: McpClients, client: string, enabled: boolean): Array<{ client: string }> {
  const others = view.clients.filter((entry) => entry.client !== client).map((entry) => ({ client: entry.client }));
  return enabled ? [...others, { client }] : others;
}

/**
 * ADR-0103 §9: the clients each agent connects by writing the organization's MCP address in it (`<organization address>/v1/mcp`); Slackbot is called by Slack at its
 * own address and has none to share.
 */
const CONNECTS_BY_ADDRESS: ReadonlySet<string> = new Set(['claude']);
export const connectsByAddress = (client: string): boolean => CONNECTS_BY_ADDRESS.has(client);

/**
 * The sentence of the disable dialog, decided by what the client keeps (ADR-0103 §6): a client each agent connects by the organization's MCP address holds the
 * agents' grants, and disabling it revokes them; any other keeps none. The copy is the same for every client of a kind, never one key per client.
 */
export const aiAssistantDisableKey = (client: string): 'aiAssistants.disable.revokesGrants' | 'aiAssistants.disable.text' =>
  connectsByAddress(client) ? 'aiAssistants.disable.revokesGrants' : 'aiAssistants.disable.text';
