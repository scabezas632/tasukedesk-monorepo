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
/** Mirrors `MCP_OAUTH_SCOPES` of `@tasuke/contracts`, in its order (a test fails when they diverge). */
export const MCP_SCOPES = [MCP_TICKETS_SCOPE, MCP_CONVERSATION_SCOPE, MCP_INTERNAL_NOTES_SCOPE, MCP_ESCALATION_DIALOGUE_SCOPE, MCP_TICKET_DATA_SCOPE] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

/**
 * Claude web and Desktop (ADR-0103 §5). The URL of claude.ai's client metadata document was verified on 2026-11-10: Claude Desktop connected to the
 * staging pilot through it, with no `MCP_CLAUDE_CLIENT_ID`. If it ever changes, this constant is the one line to change, and plan B (a pre-registered
 * client id, `MCP_CLAUDE_CLIENT_ID`) enters the same entry meanwhile.
 */
export const CLAUDE_WEB_CLIENT_ID = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
/** Claude Code's client metadata document (ADR-0103 §5, verified in its documentation). */
export const CLAUDE_CODE_CLIENT_ID = 'https://claude.ai/oauth/claude-code-client-metadata';

/**
 * One entry of the closed list (ADR-0103 §5): the client id (the URL of its metadata document, CIMD), the name the consent shows, the exact redirect URIs and,
 * only where the client runs on the person's machine, the loopback paths it may return to on any port. `mcpClient` is the entry of `mcpClients` that enables it
 * (ADR-0103 §6): both Claude entries are `claude` (decision of 2026-11-07).
 */
export interface McpOAuthClient {
  readonly mcpClient: 'claude';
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

/** Adding an AI client is adding one entry here (ADR-0103 §5), after reviewing its redirects and its metadata document. */
export const MCP_OAUTH_CLIENTS: readonly McpOAuthClient[] = [
  CLAUDE_WEB,
  { mcpClient: 'claude', clientId: CLAUDE_CODE_CLIENT_ID, clientName: 'Claude Code', redirectUris: [], loopbackPaths: ['/callback'] },
];

/**
 * The entry of a client id, compared exactly (no normalization: the list is the whole truth, nothing is fetched, so there is no SSRF). Plan B (ADR-0103 §5): a
 * pre-registered public client id configured by the installation is another way into the Claude web entry, with its redirects; never an open registration.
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
