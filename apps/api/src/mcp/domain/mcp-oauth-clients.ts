import { MCP_PRE_REGISTERED_CLIENT_IDS } from '@tasuke/contracts/mcp-client-ids';
import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';

/** ADR-0132 §1: the `mcpClients` entries that authorize through OAuth (every one but Slackbot), derived from the contracts' list; the grants, the events and the gate use this type. */
export type { McpOAuthClientId };

/** ADR-0103 §3: the facts of the read-only tools, which every grant holds. */
export const MCP_TICKETS_SCOPE = 'mcp:tickets';
/** ADR-0104 §2: the public conversation of the tickets (`get_ticket_conversation`). */
export const MCP_CONVERSATION_SCOPE = 'mcp:conversation';
/** ADR-0104 §2: the internal notes of the tickets (`get_ticket_conversation`). */
export const MCP_INTERNAL_NOTES_SCOPE = 'mcp:internal-notes';
/** ADR-0104 §2: the escalation dialogue of the tickets (`get_escalation_dialogue`). */
export const MCP_ESCALATION_DIALOGUE_SCOPE = 'mcp:escalation-dialogue';
/** ADR-0104 §2: the ticket data, tags and custom field values (`get_ticket`, `list_ticket_fields`, the filters of `search_tickets`). */
export const MCP_TICKET_DATA_SCOPE = 'mcp:ticket-data';
/** ADR-0157 §1: the content of the attachments of the messages the client may already read (`get_attachment`). Asked for apart in the consent, and never added to a grant that was issued without it. */
export const MCP_ATTACHMENTS_SCOPE = 'mcp:attachments';
/** ADR-0153 §4: replying to a ticket as the agent (`reply_to_ticket`). Asked for apart in the consent, and never added to a grant that was issued without it. */
export const MCP_REPLY_SCOPE = 'mcp:reply';
/** ADR-0156 §7: editing a ticket as the agent (`update_ticket`). One scope per action group, each asked for apart in the consent and never added to a grant that was issued without it. */
export const MCP_EDIT_SCOPE = 'mcp:edit';
/** ADR-0156 §7: adding internal notes to a ticket as the agent (`add_internal_note`). */
export const MCP_NOTE_SCOPE = 'mcp:note';
/** ADR-0156 §7: escalating a ticket to another team as the agent (`escalate_ticket`). */
export const MCP_ESCALATE_SCOPE = 'mcp:escalate';
/** ADR-0156 §7: creating the Linear issue of a ticket as the agent (`open_linear_issue`). */
export const MCP_LINEAR_SCOPE = 'mcp:linear';
/** Mirrors `MCP_OAUTH_SCOPES` of `@tasuke/contracts`, in its order (a test fails when they diverge). */
export const MCP_SCOPES = [MCP_TICKETS_SCOPE, MCP_CONVERSATION_SCOPE, MCP_INTERNAL_NOTES_SCOPE, MCP_ESCALATION_DIALOGUE_SCOPE, MCP_TICKET_DATA_SCOPE, MCP_ATTACHMENTS_SCOPE, MCP_REPLY_SCOPE, MCP_EDIT_SCOPE, MCP_NOTE_SCOPE, MCP_ESCALATE_SCOPE, MCP_LINEAR_SCOPE] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/**
 * Claude web and Desktop (ADR-0103 §5). The URL of claude.ai's client metadata document was verified on 2026-11-10: Claude Desktop connected to the
 * staging pilot through it, with no `MCP_CLAUDE_CLIENT_ID`. If it ever changes, this constant is the one line to change, and plan B (a pre-registered
 * client id, `MCP_CLAUDE_CLIENT_ID`) enters the same entry meanwhile.
 */
export const CLAUDE_WEB_CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
/** Claude Code's client metadata document (ADR-0103 §5, verified in its documentation). */
export const CLAUDE_CODE_CLIENT_ID = 'https://claude.ai/oauth/claude-code-client-metadata';

/** ChatGPT's client metadata document (ADR-0132 §2, CIMD). */
export const CHATGPT_CLIENT_ID = 'https://chatgpt.com/oauth/client.json';
/** Antigravity's client metadata document (ADR-0132 §2, CIMD); Antigravity is a Google client, so its entry is `gemini`. */
export const ANTIGRAVITY_CLIENT_ID = 'https://antigravity.google/oauth/client-metadata.json';
/** Cursor's client metadata document (ADR-0132 §2, CIMD): the main way in for Cursor. */
export const CURSOR_CIMD_CLIENT_ID = 'https://cursor.com/oauth/mcp-client.json';
/**
 * Cursor's pre-registered public client id (ADR-0132 §3): the same in every installation, no secret, loopback redirects only. The agent copies it from the
 * panel into Cursor's `mcp.json` (`auth.CLIENT_ID`). Defined once in `@tasuke/contracts` (the catalog hands it to the panel) and pinned to the ADR by a spec:
 * it is a public contract with the agents' configuration files.
 */
export const CURSOR_CLIENT_ID = MCP_PRE_REGISTERED_CLIENT_IDS.cursor;
/** Gemini CLI's pre-registered public client id (ADR-0132 §3), copied from the panel into its settings (`oauth.clientId`); same rules as `CURSOR_CLIENT_ID`. */
export const GEMINI_CLI_CLIENT_ID = MCP_PRE_REGISTERED_CLIENT_IDS.gemini;

/**
 * The `mcp-remote` bridge's pre-registered public client id (ADR-0133 §2): the same in every installation, no secret, loopback redirects only, on any port. The
 * agent copies it from the panel into `claude_desktop_config.json` (`--static-oauth-client-info`). It names a generic bridge, not an application: any local app
 * can present it (ADR-0133 §2), which is why it is its own `mcpClient`, never `claude`.
 */
export const MCP_REMOTE_CLIENT_ID = MCP_PRE_REGISTERED_CLIENT_IDS['mcp-remote'];

/**
 * One entry of the closed list (ADR-0103 §5, ADR-0132 §3): the client id, the name the consent shows, the exact redirect URIs and, only where the client runs on
 * the person's machine, the loopback paths it may return to on any port. An entry is CIMD (the client id is the URL of its metadata document; nothing is ever
 * fetched) or pre-registered (a public client id fixed in the code, with loopback paths only). `mcpClient` is the entry of `mcpClients` that enables it
 * (ADR-0103 §6): both Claude entries are `claude` (decision of 2026-11-07); Antigravity and Gemini CLI are both `gemini` (ADR-0132 §1).
 */
export interface McpOAuthClient {
  readonly mcpClient: McpOAuthClientId;
  readonly clientId: string;
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly loopbackPaths: readonly string[];
}

const CLAUDE_WEB: McpOAuthClient = {
  mcpClient: 'claude',
  clientId: CLAUDE_WEB_CLIENT_ID,
  clientName: 'Claude',
  redirectUris: ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback'],
  loopbackPaths: [],
};

/** A client id is printable ASCII without spaces, 1 to 255 characters (RFC 6749 Appendix A.1, narrowed): the closed list's URLs and plan B's id alike. */
const CLIENT_ID = /^[\x21-\x7e]{1,255}$/;
export const isMcpClientId = (value: string): boolean => CLIENT_ID.test(value);

/** Adding an AI client is adding one entry here (ADR-0103 §5, ADR-0132 §2), after reviewing its redirects and its metadata document (or, for a pre-registered id, its loopback path). */
export const MCP_OAUTH_CLIENTS: readonly McpOAuthClient[] = [
  CLAUDE_WEB,
  { mcpClient: 'claude', clientId: CLAUDE_CODE_CLIENT_ID, clientName: 'Claude Code', redirectUris: [], loopbackPaths: ['/callback'] },
  // ADR-0132 §2. ChatGPT's per-connection redirects and the remote agents' HTTPS callbacks (Cursor Cloud Agents, Antigravity Remote Agents) are NOT listed (§5).
  { mcpClient: 'chatgpt', clientId: CHATGPT_CLIENT_ID, clientName: 'ChatGPT', redirectUris: ['https://chatgpt.com/connector_platform_oauth_redirect'], loopbackPaths: [] },
  { mcpClient: 'gemini', clientId: ANTIGRAVITY_CLIENT_ID, clientName: 'Antigravity', redirectUris: ['https://antigravity.google/oauth-callback'], loopbackPaths: [] },
  { mcpClient: 'cursor', clientId: CURSOR_CIMD_CLIENT_ID, clientName: 'Cursor', redirectUris: [], loopbackPaths: ['/callback'] },
  { mcpClient: 'cursor', clientId: CURSOR_CLIENT_ID, clientName: 'Cursor', redirectUris: [], loopbackPaths: ['/callback'] },
  { mcpClient: 'gemini', clientId: GEMINI_CLI_CLIENT_ID, clientName: 'Gemini CLI', redirectUris: [], loopbackPaths: ['/oauth/callback'] },
  // ADR-0133 §2: mcp-remote derives its port from the server URL (and moves it when busy), so any loopback port; its callback path is `/oauth/callback`. The name is a
  // neutral product string: API strings are not localized, the panel shows «mcp-remote (aplicación local)» from its own i18n.
  { mcpClient: 'mcp-remote', clientId: MCP_REMOTE_CLIENT_ID, clientName: 'mcp-remote', redirectUris: [], loopbackPaths: ['/oauth/callback'] },
];

/**
 * The entry of a client id, compared exactly (no normalization: the list is the whole truth, nothing is fetched, so there is no SSRF). Plan B (ADR-0103 §5): a
 * pre-registered public client id configured by the installation is another way into the Claude web entry (only Claude's, ADR-0132 §3), with its redirects; never an open
 * registration. The pre-registered ids of ADR-0132 §3 are constants of the list above, the same in every installation.
 */
export function mcpOAuthClientOf(clientId: string, preRegisteredClaudeClientId?: string): McpOAuthClient | undefined {
  const listed = MCP_OAUTH_CLIENTS.find((entry) => entry.clientId === clientId);
  if (listed !== undefined) return listed;
  if (preRegisteredClaudeClientId !== undefined && preRegisteredClaudeClientId !== '' && clientId === preRegisteredClaudeClientId) return { ...CLAUDE_WEB, clientId };
  return undefined;
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1']);

/**
 * Whether a redirect URI is one of the entry's (RFC 9700 §4.1.3: exact string comparison). The loopback rule (RFC 8252 §7.3) applies only to an entry that has
 * loopback paths: plain http to `localhost` or `127.0.0.1`, any port, exactly one of the paths, nothing else in the URI.
 */
export function redirectAllowed(client: McpOAuthClient, redirectUri: string): boolean {
  if (client.redirectUris.includes(redirectUri)) return true;
  if (client.loopbackPaths.length === 0 || !URL.canParse(redirectUri)) return false;
  const url = new URL(redirectUri);
  const authority = redirectUri.slice('http://'.length).split('/')[0] ?? '';
  return (
    url.protocol === 'http:' &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    !authority.includes('@') &&
    client.loopbackPaths.includes(url.pathname) &&
    url.search === '' &&
    url.hash === '' &&
    !redirectUri.includes('?') &&
    !redirectUri.includes('#') &&
    redirectUri === `http://${url.host}${url.pathname}`
  );
}

/**
 * The scopes granted for a request's `scope` parameter, in the order of `MCP_SCOPES`, each once, and ALWAYS including `mcp:tickets`, whether the request names
 * it or not: the facts are what every tool reads, so a request that names only content scopes (the step-up a `403 insufficient_scope` asks for, ADR-0104 §5)
 * never yields a grant that can call no tool. An absent or empty `scope` grants `mcp:tickets` alone. `undefined` (refused) when it names any scope that does not
 * exist in `MCP_SCOPES`.
 */
export function scopesWithin(scope: string | undefined): readonly McpScope[] | undefined {
  const asked = (scope ?? '').split(' ').filter((entry) => entry !== '');
  if (asked.some((entry) => !(MCP_SCOPES as readonly string[]).includes(entry))) return undefined;
  return MCP_SCOPES.filter((entry) => entry === MCP_TICKETS_SCOPE || asked.includes(entry));
}

/** The host of a redirect URI the consent shows (ADR-0103 §7). */
export const redirectHostOf = (redirectUri: string): string => new URL(redirectUri).host;
