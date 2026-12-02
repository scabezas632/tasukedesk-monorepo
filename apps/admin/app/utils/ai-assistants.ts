import type { McpClientStanding, McpClients } from '@tasuke/sdk';
import { contentOf, NO_MCP_CONTENT } from './mcp-content';
import type { McpContentFlags, McpContentKind } from './mcp-content';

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

/** One client as the API takes it in the whole list: its id and its four content permissions (ADR-0104 §7). */
export type McpClientChoice = { client: string } & McpContentFlags;

const choiceOf = (entry: Pick<McpClients['clients'][number], 'client'> & Partial<McpContentFlags>): McpClientChoice => ({ client: entry.client, ...contentOf(entry) });

/**
 * The whole list of enabled clients after enabling or disabling one: the API takes the whole list, each client once, so the others keep their content
 * permissions; a client enabled now starts with every kind off.
 */
export function clientsAfter(view: Pick<McpClients, 'clients'>, client: string, enabled: boolean): McpClientChoice[] {
  const others = view.clients.filter((entry) => entry.client !== client).map(choiceOf);
  return enabled ? [...others, { client, ...NO_MCP_CONTENT }] : others;
}

/** The whole list after one content permission of one enabled client changes (ADR-0104 §7); every other client and kind stays as it was. */
export function permissionsAfter(view: Pick<McpClients, 'clients'>, client: string, kind: McpContentKind, value: boolean): McpClientChoice[] {
  return view.clients.map((entry) => (entry.client === client ? { ...choiceOf(entry), [kind]: value } : choiceOf(entry)));
}

/**
 * ADR-0103 §9: the clients each agent connects by writing the organization's MCP address in it (`<organization address>/v1/mcp`); Slackbot is called by Slack at its
 * own address and has none to share.
 */
const CONNECTS_BY_ADDRESS: ReadonlySet<string> = new Set(['claude', 'chatgpt', 'cursor', 'gemini']);
export const connectsByAddress = (client: string): boolean => CONNECTS_BY_ADDRESS.has(client);

/**
 * The sentence of the disable dialog, decided by what the client keeps (ADR-0103 §6): a client each agent connects by the organization's MCP address holds the
 * agents' grants, and disabling it revokes them; any other keeps none. The copy is the same for every client of a kind, never one key per client.
 */
export const aiAssistantDisableKey = (client: string): 'aiAssistants.disable.revokesGrants' | 'aiAssistants.disable.text' =>
  connectsByAddress(client) ? 'aiAssistants.disable.revokesGrants' : 'aiAssistants.disable.text';

/** The file a client reads, the id it needs, the configuration to copy (the address is the organization's MCP address) and the key of the note under it. */
export interface ManualConfig {
  file: string;
  clientId: string;
  snippet: string;
  noteKey: string;
}

/**
 * ADR-0132 §3: what Cursor and Gemini CLI are given by hand, next to the MCP address. The public client id comes from the API's catalog (`preRegisteredClientId`,
 * defined once in the contracts), so the panel holds no copy of it; a client without one has no manual configuration (ChatGPT and Antigravity register by metadata).
 */
export function manualConfigOf(standing: { client: string; preRegisteredClientId?: string | undefined }, mcpUrl: string): ManualConfig | undefined {
  const { client, preRegisteredClientId: clientId } = standing;
  if (clientId === undefined || clientId === '') return undefined;
  const entry = (file: string, server: Record<string, unknown>): ManualConfig => ({
    file,
    clientId,
    snippet: JSON.stringify({ mcpServers: { 'tasuke-desk': server } }, null, 2),
    noteKey: `aiAssistants.manual.note.${client}`,
  });
  if (client === 'cursor') return entry('~/.cursor/mcp.json', { url: mcpUrl, auth: { CLIENT_ID: clientId } });
  if (client === 'gemini') return entry('~/.gemini/settings.json', { httpUrl: mcpUrl, oauth: { enabled: true, clientId } });
  return undefined;
}
