/**
 * The MCP client ids (ADR-0103 §6, ADR-0132, ADR-0133) in a module that imports nothing, so the API's domain and kernel can read them without
 * zod (`@tasuke/contracts/mcp-client-ids`). `mcp.ts` builds its schemas on these lists and the main entry re-exports them.
 */

/**
 * ADR-0103 §6: the MCP clients an organization can enable, one entry each. Adding a client is one more entry here; the API, the panel and the audit event read
 * this list. `claude` covers Claude web, Desktop and Claude Code (decision of 2026-11-07); `chatgpt`, `cursor` and `gemini` (Antigravity and Gemini CLI) follow ADR-0132, and `mcp-remote` (the local bridge, ADR-0133) is its own client, never `claude`. None of them needs
 * anything of the installation (ADR-0037: no Slack).
 */
export const MCP_CLIENT_IDS = ['slackbot', 'claude', 'chatgpt', 'cursor', 'gemini', 'mcp-remote'] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];

/**
 * ADR-0132 §1: the clients that authorize through the OAuth gate (ADR-0103 §2), that is every client but Slackbot (its identity comes from Slack). Derived from
 * `MCP_CLIENT_IDS`, so a new client is one entry there. The ids of grants, events and «IAs conectadas» are these.
 */
export const MCP_OAUTH_CLIENT_IDS = MCP_CLIENT_IDS.filter((client): client is Exclude<McpClientId, 'slackbot'> => client !== 'slackbot');
export type McpOAuthClientId = (typeof MCP_OAUTH_CLIENT_IDS)[number];

/**
 * ADR-0132 §3: the public client ids of the clients that cannot register by client metadata (Cursor, Gemini CLI, and the `mcp-remote` bridge of ADR-0133 §2). They are the same in every installation and
 * carry no secret (public client, PKCE); the API accepts them and the catalog hands them to the panel, so this is the one place they are written.
 */
export const MCP_PRE_REGISTERED_CLIENT_IDS = { cursor: 'tasuke-cursor', gemini: 'tasuke-gemini-cli', 'mcp-remote': 'tasuke-mcp-remote' } as const satisfies Partial<Record<McpOAuthClientId, string>>;
