import { MCP_OAUTH_SCOPES } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { CLAUDE_CODE_CLIENT_ID, CLAUDE_WEB_CLIENT_ID, MCP_SCOPES, mcpOAuthClientOf, redirectAllowed, scopesWithin } from '../mcp-oauth-clients.js';

describe('the closed list of MCP OAuth clients (ADR-0103 §5)', () => {
  it('knows Claude web/Desktop and Claude Code, both under the claude entry of mcpClients', () => {
    expect(mcpOAuthClientOf(CLAUDE_WEB_CLIENT_ID)?.mcpClient).toBe('claude');
    expect(mcpOAuthClientOf(CLAUDE_CODE_CLIENT_ID)?.mcpClient).toBe('claude');
    expect(mcpOAuthClientOf(CLAUDE_CODE_CLIENT_ID)?.clientName).toBe('Claude Code');
  });

  it('knows no other client id, whatever its spelling', () => {
    expect(mcpOAuthClientOf('https://evil.example.com/client-metadata')).toBeUndefined();
    expect(mcpOAuthClientOf(`${CLAUDE_CODE_CLIENT_ID}/`)).toBeUndefined();
    expect(mcpOAuthClientOf(CLAUDE_CODE_CLIENT_ID.toUpperCase())).toBeUndefined();
    expect(mcpOAuthClientOf('')).toBeUndefined();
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
    ['mcp:attachments', undefined],
    ['mcp:tickets openid', undefined],
  ])('scope %s is granted as %j (the facts, and the content scopes of ADR-0104 built so far)', (scope, expected) => {
    expect(scopesWithin(scope)).toEqual(expected);
  });

  it('offers exactly the scopes the contracts list, in their order', () => {
    expect(MCP_SCOPES).toEqual(MCP_OAUTH_SCOPES);
  });
});
