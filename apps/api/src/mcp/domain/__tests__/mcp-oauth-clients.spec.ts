import { MCP_OAUTH_SCOPES } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { CHATGPT_CLIENT_ID, CLAUDE_CODE_CLIENT_ID, CLAUDE_WEB_CLIENT_ID, CURSOR_CIMD_CLIENT_ID, CURSOR_CLIENT_ID, GEMINI_CLI_CLIENT_ID, ANTIGRAVITY_CLIENT_ID, MCP_REMOTE_CLIENT_ID, MCP_OAUTH_CLIENTS, MCP_SCOPES, mcpOAuthClientOf, redirectAllowed, scopesWithin } from '../mcp-oauth-clients.js';

describe('the closed list of MCP OAuth clients (ADR-0103 §5)', () => {
  it('knows Claude web/Desktop and Claude Code, both under the claude entry of mcpClients', () => {
    expect(mcpOAuthClientOf(CLAUDE_WEB_CLIENT_ID)?.mcpClient).toBe('claude');
    expect(mcpOAuthClientOf(CLAUDE_CODE_CLIENT_ID)?.mcpClient).toBe('claude');
    expect(mcpOAuthClientOf(CLAUDE_CODE_CLIENT_ID)?.clientName).toBe('Claude Code');
  });

  it.each([
    [CHATGPT_CLIENT_ID, 'https://chatgpt.com/oauth/client.json', 'chatgpt', 'ChatGPT'],
    [ANTIGRAVITY_CLIENT_ID, 'https://antigravity.google/oauth/client-metadata.json', 'gemini', 'Antigravity'],
    [CURSOR_CIMD_CLIENT_ID, 'https://cursor.com/oauth/mcp-client.json', 'cursor', 'Cursor'],
    [CURSOR_CLIENT_ID, 'tasuke-cursor', 'cursor', 'Cursor'],
    [GEMINI_CLI_CLIENT_ID, 'tasuke-gemini-cli', 'gemini', 'Gemini CLI'],
    [MCP_REMOTE_CLIENT_ID, 'tasuke-mcp-remote', 'mcp-remote', 'mcp-remote'],
  ])('ADR-0132 §2: %s is the entry of %s (%s) under mcpClients, shown as %s', (constant, id, mcpClient, name) => {
    expect(constant).toBe(id);
    expect([mcpOAuthClientOf(id)?.mcpClient, mcpOAuthClientOf(id)?.clientName]).toEqual([mcpClient, name]);
  });

  it('lists exactly eight entries: the two of Claude, the five of ADR-0132 §2 and mcp-remote (ADR-0133 §2), never more', () => {
    expect(MCP_OAUTH_CLIENTS.map((entry) => entry.clientId)).toEqual([
      CLAUDE_WEB_CLIENT_ID,
      CLAUDE_CODE_CLIENT_ID,
      CHATGPT_CLIENT_ID,
      ANTIGRAVITY_CLIENT_ID,
      CURSOR_CIMD_CLIENT_ID,
      CURSOR_CLIENT_ID,
      GEMINI_CLI_CLIENT_ID,
      MCP_REMOTE_CLIENT_ID,
    ]);
  });

  it('plan B stays Claude-only: its id never enters another client entry', () => {
    expect(mcpOAuthClientOf('tasuke-claude', 'tasuke-claude')?.mcpClient).toBe('claude');
    expect(mcpOAuthClientOf(GEMINI_CLI_CLIENT_ID, 'tasuke-claude')?.mcpClient).toBe('gemini');
    expect(mcpOAuthClientOf('tasuke-cursor-x', 'tasuke-claude')).toBeUndefined();
  });

  it('knows no other client id, whatever its spelling', () => {
    expect(mcpOAuthClientOf('https://evil.example.com/client-metadata')).toBeUndefined();
    expect(mcpOAuthClientOf(`${CLAUDE_CODE_CLIENT_ID}/`)).toBeUndefined();
    expect(mcpOAuthClientOf(CLAUDE_CODE_CLIENT_ID.toUpperCase())).toBeUndefined();
    expect(mcpOAuthClientOf('')).toBeUndefined();
    expect(mcpOAuthClientOf(`${CHATGPT_CLIENT_ID}/`)).toBeUndefined();
    expect(mcpOAuthClientOf(CURSOR_CLIENT_ID.toUpperCase())).toBeUndefined();
    expect(mcpOAuthClientOf(`${GEMINI_CLI_CLIENT_ID} `)).toBeUndefined();
    expect(mcpOAuthClientOf('tasuke-antigravity')).toBeUndefined();
  });

  it('plan B: a configured pre-registered client id enters the same Claude web entry, never another list', () => {
    const entry = mcpOAuthClientOf('tasuke-claude', 'tasuke-claude');
    expect([entry?.mcpClient, entry?.redirectUris]).toEqual(['claude', mcpOAuthClientOf(CLAUDE_WEB_CLIENT_ID)?.redirectUris]);
    expect(entry?.clientId).toBe('tasuke-claude');
    expect(mcpOAuthClientOf('tasuke-claude')).toBeUndefined();
  });

  const web = mcpOAuthClientOf(CLAUDE_WEB_CLIENT_ID);
  const code = mcpOAuthClientOf(CLAUDE_CODE_CLIENT_ID);

  it.each([
    ['https://claude.ai/api/mcp/auth_callback', true],
    ['https://claude.com/api/mcp/auth_callback', true],
    ['https://claude.ai/api/mcp/auth_callback/', false],
    ['https://claude.ai/api/mcp/auth_callback?x=1', false],
    ['https://claude.ai:443/api/mcp/auth_callback', false],
    ['https://www.claude.ai/api/mcp/auth_callback', false],
    ['http://claude.ai/api/mcp/auth_callback', false],
    ['http://localhost:5555/callback', false],
  ])('Claude web: %s is allowed: %s (exact match only)', (uri, allowed) => {
    expect(web !== undefined && redirectAllowed(web, uri)).toBe(allowed);
  });

  it.each([
    ['http://localhost/callback', true],
    ['http://localhost:51234/callback', true],
    ['http://127.0.0.1/callback', true],
    ['http://127.0.0.1:8080/callback', true],
    ['http://localhost:51234/callback/', false],
    ['http://localhost:51234/callback?code=1', false],
    ['http://localhost:51234/other', false],
    ['https://localhost:51234/callback', false],
    ['http://user@localhost:51234/callback', false],
    ['http://localhost.evil.com/callback', false],
    ['http://[::1]:5000/callback', false],
    ['https://claude.ai/api/mcp/auth_callback', false],
    ['not a url', false],
  ])('Claude Code: %s is allowed: %s (loopback, any port, only this entry)', (uri, allowed) => {
    expect(code !== undefined && redirectAllowed(code, uri)).toBe(allowed);
  });

  const entryOf = (clientId: string) => mcpOAuthClientOf(clientId) as NonNullable<ReturnType<typeof mcpOAuthClientOf>>;

  it.each([
    ['https://chatgpt.com/connector_platform_oauth_redirect', true],
    ['https://chatgpt.com/connector_platform_oauth_redirect/', false],
    ['https://chatgpt.com/connector_platform_oauth_redirect?x=1', false],
    // The per-connection forms are not accepted (ADR-0132 §2).
    ['https://chatgpt.com/connector/oauth/abc123', false],
    ['https://chatgpt.com/connector/oauth/{callback_id}', false],
    ['https://chatgpt.com/connector_platform_oauth_redirect/abc', false],
    ['https://www.chatgpt.com/connector_platform_oauth_redirect', false],
    ['http://localhost:5555/callback', false],
    ['http://localhost:5555/oauth/callback', false],
  ])('ChatGPT: %s is allowed: %s (exact match, no loopback)', (uri, allowed) => {
    expect(redirectAllowed(entryOf(CHATGPT_CLIENT_ID), uri)).toBe(allowed);
  });

  it.each([
    ['https://antigravity.google/oauth-callback', true],
    ['https://antigravity.google/oauth-callback/', false],
    // The remote agents' redirect is out (ADR-0132 §5).
    ['https://antigravity.google.com/oauth/callback', false],
    ['http://localhost:5555/callback', false],
    ['http://127.0.0.1:5555/oauth/callback', false],
  ])('Antigravity: %s is allowed: %s (exact match, no loopback)', (uri, allowed) => {
    expect(redirectAllowed(entryOf(ANTIGRAVITY_CLIENT_ID), uri)).toBe(allowed);
  });

  it.each([CURSOR_CIMD_CLIENT_ID, CURSOR_CLIENT_ID])('Cursor entry %s: loopback on any port, only on /callback, and never the Cloud Agents redirect', (clientId) => {
    const cursor = entryOf(clientId);
    expect(cursor.redirectUris).toEqual([]);
    expect(cursor.loopbackPaths).toEqual(['/callback']);
    for (const uri of ['http://localhost/callback', 'http://localhost:8787/callback', 'http://127.0.0.1:51234/callback']) expect(redirectAllowed(cursor, uri)).toBe(true);
    for (const uri of ['http://localhost:8787/oauth/callback', 'http://localhost:8787/callback/', 'http://localhost:8787/callback?x=1', 'https://localhost:8787/callback', 'http://evil.example.com/callback', 'https://www.cursor.com/agents/mcp/oauth/callback', 'https://cursor.com/callback'])
      expect(redirectAllowed(cursor, uri)).toBe(false);
  });

  it('Gemini CLI: loopback on any port, only on /oauth/callback, no HTTPS redirect', () => {
    const gemini = entryOf(GEMINI_CLI_CLIENT_ID);
    expect(gemini.redirectUris).toEqual([]);
    expect(gemini.loopbackPaths).toEqual(['/oauth/callback']);
    for (const uri of ['http://localhost/oauth/callback', 'http://localhost:7777/oauth/callback', 'http://127.0.0.1:51234/oauth/callback']) expect(redirectAllowed(gemini, uri)).toBe(true);
    for (const uri of ['http://localhost:7777/callback', 'http://localhost:7777/oauth/callback/', 'http://localhost:7777/oauth/callback?x=1', 'https://localhost:7777/oauth/callback', 'http://user@localhost:7777/oauth/callback', 'https://antigravity.google/oauth-callback'])
      expect(redirectAllowed(gemini, uri)).toBe(false);
  });

  it('mcp-remote (ADR-0133 §2): pre-registered, its own mcpClient, loopback on any port only on /oauth/callback, no HTTPS redirect', () => {
    const remote = entryOf(MCP_REMOTE_CLIENT_ID);
    expect([remote.mcpClient, remote.clientName, remote.redirectUris, remote.loopbackPaths]).toEqual(['mcp-remote', 'mcp-remote', [], ['/oauth/callback']]);
    for (const uri of ['http://localhost/oauth/callback', 'http://localhost:3335/oauth/callback', 'http://127.0.0.1:49150/oauth/callback']) expect(redirectAllowed(remote, uri)).toBe(true);
    for (const uri of ['http://localhost:3335/callback', 'http://localhost:3335/oauth/callback/', 'http://localhost:3335/oauth/callback?x=1', 'https://localhost:3335/oauth/callback', 'http://user@localhost:3335/oauth/callback', 'https://claude.ai/api/mcp/auth_callback'])
      expect(redirectAllowed(remote, uri)).toBe(false);
  });

  // Regression pins from an independent verification of `redirectAllowed` and `mcpOAuthClientOf` (ADR-0132 §2, §3, §5): they passed when written.
  it.each([
    [CHATGPT_CLIENT_ID, 'https://CHATGPT.com/connector_platform_oauth_redirect'],
    [CHATGPT_CLIENT_ID, 'https://chatgpt.com/Connector_platform_oauth_redirect'],
    [CHATGPT_CLIENT_ID, 'https://chatgpt.com@evil.com/connector_platform_oauth_redirect'],
    [CHATGPT_CLIENT_ID, 'https://chatgpt.com/oauth/abc/client.json'],
    [CHATGPT_CLIENT_ID, 'https://www.cursor.com/agents/mcp/oauth/callback'],
    [CHATGPT_CLIENT_ID, 'https://antigravity.google.com/oauth/callback'],
    [CHATGPT_CLIENT_ID, 'http://localhost:1/callback'],
    [ANTIGRAVITY_CLIENT_ID, 'https://antigravity.google/oauth-callback#f'],
    [ANTIGRAVITY_CLIENT_ID, 'https://antigravity.google/oauth/callback'],
    [ANTIGRAVITY_CLIENT_ID, 'https://www.cursor.com/agents/mcp/oauth/callback'],
    [ANTIGRAVITY_CLIENT_ID, 'http://localhost:3000/callback'],
  ])('HTTPS entries: %s refuses %s (exact match, nothing else)', (clientId, uri) => {
    expect(redirectAllowed(entryOf(clientId), uri)).toBe(false);
  });

  const LOOPBACK_REFUSALS = [
    'http://localhost/callback/',
    'http://localhost/Callback',
    'http://localhost/callback?x=1',
    'http://localhost/callback#x',
    'http://localhost@evil/callback',
    'http://localhost:80@evil.com/callback',
    'http://user:p@localhost/callback',
    'http://localhost.evil.com/callback',
    'http://localhost./callback',
    'https://localhost/callback',
    'http://[::1]/callback',
    'http://[::1]:3000/callback',
    'http://0.0.0.0/callback',
    'http://127.0.0.2/callback',
    'http://127.1/callback',
    'http://2130706433/callback',
    'http://LOCALHOST/callback',
    'http://localhost/oauth/callback',
    'http://localhost/other',
    'http://localhost//callback',
    'http://localhost/callback/..',
    'http://localhost/%63allback',
    'http://localhost:99999/callback',
    'http://localhost:abc/callback',
    'https://www.cursor.com/agents/mcp/oauth/callback',
    'https://claude.ai/api/mcp/auth_callback',
  ];

  it.each([CLAUDE_CODE_CLIENT_ID, CURSOR_CIMD_CLIENT_ID, CURSOR_CLIENT_ID])('loopback entry %s on /callback refuses every malformed or foreign form', (clientId) => {
    expect(LOOPBACK_REFUSALS.filter((uri) => redirectAllowed(entryOf(clientId), uri))).toEqual([]);
  });

  it.each([
    'http://localhost/callback',
    'http://localhost/oauth/callback/',
    'http://localhost@evil/oauth/callback',
    'http://user:p@localhost/oauth/callback',
    'http://localhost.evil.com/oauth/callback',
    'http://[::1]/oauth/callback',
    'http://0.0.0.0/oauth/callback',
    'http://127.0.0.2/oauth/callback',
    'http://127.1/oauth/callback',
    'https://localhost/oauth/callback',
    'http://localhost/oauth/callback?a=b',
    'http://localhost/oauth/callback#x',
    'http://localhost/Oauth/callback',
    'http://localhost/oauth/%63allback',
    'http://localhost:99999/oauth/callback',
  ])('Gemini CLI refuses %s', (uri) => {
    expect(redirectAllowed(entryOf(GEMINI_CLI_CLIENT_ID), uri)).toBe(false);
  });

  it.each([CLAUDE_CODE_CLIENT_ID, CURSOR_CIMD_CLIENT_ID, CURSOR_CLIENT_ID])('loopback entry %s accepts the edge ports', (clientId) => {
    for (const port of [0, 1, 65535, 54321]) expect(redirectAllowed(entryOf(clientId), `http://localhost:${port}/callback`)).toBe(true);
  });

  it('Gemini CLI accepts the edge ports', () => {
    for (const port of [0, 1, 65535, 54321]) expect(redirectAllowed(entryOf(GEMINI_CLI_CLIENT_ID), `http://127.0.0.1:${port}/oauth/callback`)).toBe(true);
  });

  it.each(['Tasuke-Cursor', 'tasuke-cursor ', 'tasuke-gemini', 'Tasuke-Mcp-Remote', 'tasuke-mcp-remote ', 'tasuke-mcp', 'mcp-remote', 'gemini', 'claude', 'https://www.cursor.com/mcp-client.json', 'https://chatgpt.com/oauth/abc/client.json'])('near-miss client id %j is unknown, even with plan B configured', (clientId) => {
    expect(mcpOAuthClientOf(clientId, 'tasuke-claude')).toBeUndefined();
  });

  it('only the loopback entries of Claude Code, Cursor and Gemini CLI have loopback paths; every other entry is exact HTTPS', () => {
    expect(MCP_OAUTH_CLIENTS.filter((entry) => entry.loopbackPaths.length > 0).map((entry) => entry.clientId)).toEqual([CLAUDE_CODE_CLIENT_ID, CURSOR_CIMD_CLIENT_ID, CURSOR_CLIENT_ID, GEMINI_CLI_CLIENT_ID, MCP_REMOTE_CLIENT_ID]);
    expect(MCP_OAUTH_CLIENTS.filter((entry) => entry.loopbackPaths.length === 0).every((entry) => entry.redirectUris.length > 0 && entry.redirectUris.every((uri) => uri.startsWith('https://')))).toBe(true);
  });

  it('a pre-registered id carries no HTTPS redirect, and the OAuth clients are the mcpClients but Slackbot', () => {
    expect(new Set(MCP_OAUTH_CLIENTS.map((entry) => entry.mcpClient))).toEqual(new Set(['claude', 'chatgpt', 'gemini', 'cursor', 'mcp-remote']));
    for (const id of [CURSOR_CLIENT_ID, GEMINI_CLI_CLIENT_ID, MCP_REMOTE_CLIENT_ID]) expect(entryOf(id).redirectUris).toEqual([]);
  });

  it.each([
    [undefined, ['mcp:tickets']],
    ['', ['mcp:tickets']],
    ['mcp:tickets', ['mcp:tickets']],
    ['mcp:tickets mcp:tickets', ['mcp:tickets']],
    ['mcp:tickets mcp:conversation', ['mcp:tickets', 'mcp:conversation']],
    ['mcp:internal-notes mcp:tickets', ['mcp:tickets', 'mcp:internal-notes']],
    // A step-up that asks only for a content scope (ADR-0104 §5) keeps the facts every tool needs: a grant never loses `mcp:tickets`.
    ['mcp:conversation mcp:internal-notes', ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes']],
    ['mcp:escalation-dialogue', ['mcp:tickets', 'mcp:escalation-dialogue']],
    ['mcp:escalation-dialogue mcp:internal-notes', ['mcp:tickets', 'mcp:internal-notes', 'mcp:escalation-dialogue']],
    ['mcp:ticket-data', ['mcp:tickets', 'mcp:ticket-data']],
    ['mcp:ticket-data mcp:conversation', ['mcp:tickets', 'mcp:conversation', 'mcp:ticket-data']],
    ['mcp:attachments', ['mcp:tickets', 'mcp:attachments']],
    ['mcp:attachments mcp:internal-notes', ['mcp:tickets', 'mcp:internal-notes', 'mcp:attachments']],
    ['mcp:attachment', undefined],
    ['mcp:tickets openid', undefined],
  ])('scope %s is granted as %j (the facts, and the content scopes of ADR-0104 built so far)', (scope, expected) => {
    expect(scopesWithin(scope)).toEqual(expected);
  });

  it('never adds mcp:attachments to a request that does not name it (ADR-0157 §1), and lists it after the content scopes and before the actions', () => {
    expect(scopesWithin('mcp:tickets mcp:conversation mcp:internal-notes mcp:escalation-dialogue mcp:ticket-data')).not.toContain('mcp:attachments');
    expect(scopesWithin(undefined)).toEqual(['mcp:tickets']);
    expect(scopesWithin('mcp:reply mcp:attachments mcp:ticket-data')).toEqual(['mcp:tickets', 'mcp:ticket-data', 'mcp:attachments', 'mcp:reply']);
  });

  it('adds mcp:reply only when it is asked for, never to a request that does not name it (ADR-0153 §4)', () => {
    expect(MCP_SCOPES).toContain('mcp:reply');
    expect(scopesWithin('mcp:tickets mcp:conversation')).toEqual(['mcp:tickets', 'mcp:conversation']);
    expect(scopesWithin(undefined)).toEqual(['mcp:tickets']);
    expect(scopesWithin('mcp:reply')).toEqual(['mcp:tickets', 'mcp:reply']);
  });

  it.each(['mcp:edit', 'mcp:note', 'mcp:escalate', 'mcp:linear'])('adds %s only when it is asked for, apart from the others, never to a request that does not name it (ADR-0156 §7)', (scope) => {
    expect(MCP_SCOPES).toContain(scope);
    expect(scopesWithin('mcp:tickets mcp:conversation mcp:reply')).toEqual(['mcp:tickets', 'mcp:conversation', 'mcp:reply']);
    expect(scopesWithin(undefined)).toEqual(['mcp:tickets']);
    expect(scopesWithin(scope)).toEqual(['mcp:tickets', scope]);
    expect(scopesWithin(`mcp:reply ${scope}`)).toEqual(['mcp:tickets', 'mcp:reply', scope]);
  });

  it('grants the four action scopes in the order of the list whatever the order asked, each once', () => {
    expect(scopesWithin('mcp:linear mcp:edit mcp:escalate mcp:note mcp:edit')).toEqual(['mcp:tickets', 'mcp:edit', 'mcp:note', 'mcp:escalate', 'mcp:linear']);
  });

  it('offers exactly the scopes the contracts list, in their order', () => {
    expect(MCP_SCOPES).toEqual(MCP_OAUTH_SCOPES);
  });
});
