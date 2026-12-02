import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MCP_CLIENT_IDS, MCP_OAUTH_CLIENT_IDS, MCP_PRE_REGISTERED_CLIENT_IDS, mcpClientIdSchema, mcpOAuthClientIdSchema } from '../index.js';

describe('the MCP client ids', () => {
  it('live in a module that imports nothing, so the API domain can read them without zod', () => {
    const source = readFileSync(new URL('../mcp-client-ids.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(|\bimport\(/);
  });

  it('are the ones the main entry re-exports and its schemas accept', () => {
    expect(mcpClientIdSchema.options).toEqual([...MCP_CLIENT_IDS]);
    expect(mcpOAuthClientIdSchema.options).toEqual([...MCP_OAUTH_CLIENT_IDS]);
    expect(MCP_OAUTH_CLIENT_IDS).not.toContain('slackbot');
    expect(Object.keys(MCP_PRE_REGISTERED_CLIENT_IDS).every((client) => (MCP_OAUTH_CLIENT_IDS as readonly string[]).includes(client))).toBe(true);
  });
});
