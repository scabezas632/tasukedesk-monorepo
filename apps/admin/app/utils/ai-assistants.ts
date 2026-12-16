import type { McpClientStanding, McpClients } from '@tasuke/sdk';
import { canActFrom, MCP_ACTIONS } from './mcp-actions';
import type { McpAction } from './mcp-actions';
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

/**
 * One client as the API takes it in the whole list: its id, its four content permissions (ADR-0104 §7) and, only while each is on, its action permissions: replying
 * (ADR-0153 §5) and the four groups of ADR-0156 §8.
 */
export type McpClientChoice = { client: string } & { [action in McpAction]?: true } & McpContentFlags;

/**
 * An entry as it goes back to the API: every flag it holds stays as it is. An action is sent only when on, and never for a client that cannot act (Slackbot, ADR-0153
 * §6, ADR-0156 §9: the API refuses it).
 */
const choiceOf = (entry: Pick<McpClients['clients'][number], 'client'> & Partial<McpContentFlags> & { [action in McpAction]?: boolean }): McpClientChoice => ({
  client: entry.client,
  ...contentOf(entry),
  ...Object.fromEntries(MCP_ACTIONS.filter((action) => canActFrom(entry.client) && entry[action] === true).map((action) => [action, true as const])),
});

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

/** ADR-0153 §5, ADR-0156 §8: the whole list after one action permission of one enabled client changes; every other client, every other action and every content permission stays as it was. */
export function actionAfter(view: Pick<McpClients, 'clients'>, client: string, action: McpAction, value: boolean): McpClientChoice[] {
  return view.clients.map((entry) => {
    if (entry.client !== client) return choiceOf(entry);
    const base = choiceOf({ ...entry, [action]: false });
    return canActFrom(client) && value ? { ...base, [action]: true } : base;
  });
}

/** ADR-0153 §5: the whole list after the reply permission of one enabled client changes (`actionAfter` for `reply`). */
export const replyAfter = (view: Pick<McpClients, 'clients'>, client: string, value: boolean): McpClientChoice[] => actionAfter(view, client, 'reply', value);

/**
 * ADR-0103 §9: the clients each agent connects by writing the organization's MCP address in it (`<organization address>/v1/mcp`); Slackbot is called by Slack at its
 * own address and has none to share.
 */
const CONNECTS_BY_ADDRESS: ReadonlySet<string> = new Set(['claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote']);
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
 * ADR-0133 §3: the version of `mcp-remote` the copied configuration pins, never `@latest` (the bridge runs with the agent's permissions and keeps their tokens, and
 * it is 0.x, so a new version may change its callback path or options). PROVISIONAL: it is the version npm published on 2026-12-02 (`npm view mcp-remote version`);
 * ADR-0133 §3 pins the version the staging spike verifies (Rollout 1), and this value changes to it then. Changing it is a panel change with its release note: an
 * agent who already copied the block keeps their version until they edit their file.
 */
export const MCP_REMOTE_VERSION = '0.17.2';

/** The server key every manual snippet (Cursor, Gemini CLI, Claude Desktop) writes Tasuke Desk under. */
const MANUAL_SERVER_KEY = 'tasuke-desk';

/**
 * The clients whose name the panel writes itself, in the agent's language, wherever the API's plain `clientName` would show (the consent, «IAs conectadas»): API
 * strings are not localized, so a name that needs words («mcp-remote (aplicación local)») lives in i18n (ADR-0133 §1). Every other client keeps the API's name:
 * it is the name of the entry of the closed list (Gemini CLI, Antigravity, Claude Code), finer than the name of the client.
 */
const LOCALIZED_NAME: ReadonlySet<string> = new Set(['mcp-remote']);

/** The name to show for an OAuth client: the i18n name when the client has one of its own, else the API's `clientName`. A DTO without the client id keeps the API name. */
export const mcpClientDisplayName = (t: (key: string) => string, te: (key: string) => boolean, client: string | undefined, apiName: string): string =>
  client !== undefined && LOCALIZED_NAME.has(client) && te(`aiAssistants.clients.${client}.name`) ? t(`aiAssistants.clients.${client}.name`) : apiName;

/** ADR-0133 §1: the bridges an agent runs on their own machine, behind which Tasuke Desk cannot know the app or the AI. */
const LOCAL_APP_CLIENTS: ReadonlySet<string> = new Set(['mcp-remote']);

/** Whether the client is a local bridge (ADR-0133): its notice, its address hint and its guide differ from those of a client that is itself the AI. */
export const isLocalAppClient = (client: string): boolean => LOCAL_APP_CLIENTS.has(client);

/** ADR-0133 §1: the clients whose third party the panel cannot name (the app each agent runs) have their own notice instead of «{client} es una IA de {provider}». */
export const thirdPartyKey = (client: string, part: 'title' | 'text'): string => (isLocalAppClient(client) ? `aiAssistants.thirdParty.localApp.${part}` : `aiAssistants.thirdParty.${part}`);

/**
 * ADR-0132 §3: what Cursor and Gemini CLI are given by hand (and, ADR-0133 §3, Claude Desktop through mcp-remote), next to the MCP address. The public client id comes from the API's catalog (`preRegisteredClientId`,
 * defined once in the contracts), so the panel holds no copy of it; a client without one has no manual configuration (ChatGPT and Antigravity register by metadata).
 */
export function manualConfigOf(standing: { client: string; preRegisteredClientId?: string | undefined }, mcpUrl: string): ManualConfig | undefined {
  const { client, preRegisteredClientId: clientId } = standing;
  if (clientId === undefined || clientId === '') return undefined;
  const entry = (file: string, server: Record<string, unknown>): ManualConfig => ({
    file,
    clientId,
    snippet: JSON.stringify({ mcpServers: { [MANUAL_SERVER_KEY]: server } }, null, 2),
    noteKey: `aiAssistants.manual.note.${client}`,
  });
  if (client === 'cursor') return entry('~/.cursor/mcp.json', { url: mcpUrl, auth: { CLIENT_ID: clientId } });
  if (client === 'gemini') return entry('~/.gemini/settings.json', { httpUrl: mcpUrl, oauth: { enabled: true, clientId } });
  // ADR-0133 §3: Claude Desktop only; the bridge reads the id from `--static-oauth-client-info`, a JSON string in one argument.
  if (client === 'mcp-remote') return entry('claude_desktop_config.json', { command: 'npx', args: ['-y', `mcp-remote@${MCP_REMOTE_VERSION}`, mcpUrl, '--static-oauth-client-info', JSON.stringify({ client_id: clientId })] });
  return undefined;
}
