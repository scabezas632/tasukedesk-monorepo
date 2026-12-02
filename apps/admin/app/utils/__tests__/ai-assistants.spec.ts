import { describe, expect, it } from 'vitest';
import es from '../../../i18n/locales/es.json';
import { aiAssistantDisableKey, connectsByAddress, isLocalAppClient, manualConfigOf, MCP_REMOTE_VERSION, mcpClientDisplayName, thirdPartyKey } from '../ai-assistants';
import { i18n } from '../../test-support/setup';

/** ADR-0103 §6: the disable dialog of «Asistentes de IA» says what disabling ends, by what the client keeps, never by a key written for one client. */
describe('aiAssistantDisableKey', () => {
  it('says the agents’ authorizations are revoked for a client each agent connects by the MCP address (Claude)', () => {
    expect(aiAssistantDisableKey('claude')).toBe('aiAssistants.disable.revokesGrants');
  });

  it.each(['chatgpt', 'cursor', 'gemini', 'mcp-remote'])('says the agents’ authorizations are revoked for %s, which each agent connects by the MCP address (ADR-0132 §1)', (client) => {
    expect(connectsByAddress(client)).toBe(true);
    expect(aiAssistantDisableKey(client)).toBe('aiAssistants.disable.revokesGrants');
  });

  it.each(['slackbot', 'a-client-this-panel-does-not-know'])('says there is nothing to revoke for %s', (client) => {
    expect(aiAssistantDisableKey(client)).toBe('aiAssistants.disable.text');
  });

  it('names copy that exists', () => {
    expect(typeof es.aiAssistants.disable.revokesGrants).toBe('string');
    expect(typeof es.aiAssistants.disable.text).toBe('string');
  });
});

/** ADR-0132 §3: the public client id comes from the API's catalog (`preRegisteredClientId`); the panel keeps no copy of it. */
describe('manualConfigOf', () => {
  const URL = 'https://x.example/v1/mcp';

  it('gives the Cursor configuration with the address and the id of the catalog', () => {
    const config = manualConfigOf({ client: 'cursor', preRegisteredClientId: 'tasuke-cursor' }, URL);
    expect(config?.clientId).toBe('tasuke-cursor');
    expect(config?.file).toBe('~/.cursor/mcp.json');
    expect(config?.noteKey).toBe('aiAssistants.manual.note.cursor');
    expect(JSON.parse(config?.snippet ?? '')).toEqual({ mcpServers: { 'tasuke-desk': { url: URL, auth: { CLIENT_ID: 'tasuke-cursor' } } } });
  });

  it('gives the Gemini CLI configuration with the address and the id of the catalog', () => {
    const config = manualConfigOf({ client: 'gemini', preRegisteredClientId: 'tasuke-gemini-cli' }, URL);
    expect(config?.file).toBe('~/.gemini/settings.json');
    expect(config?.noteKey).toBe('aiAssistants.manual.note.gemini');
    expect(JSON.parse(config?.snippet ?? '')).toEqual({ mcpServers: { 'tasuke-desk': { httpUrl: URL, oauth: { enabled: true, clientId: 'tasuke-gemini-cli' } } } });
  });

  it('gives mcp-remote the Claude Desktop configuration: the pinned bridge, the address and the catalog id as one JSON argument, under the same server key as the others (ADR-0133 §3)', () => {
    const config = manualConfigOf({ client: 'mcp-remote', preRegisteredClientId: 'tasuke-mcp-remote' }, URL);
    expect(config?.file).toBe('claude_desktop_config.json');
    expect(config?.clientId).toBe('tasuke-mcp-remote');
    expect(config?.noteKey).toBe('aiAssistants.manual.note.mcp-remote');
    expect(JSON.parse(config?.snippet ?? '')).toEqual({
      mcpServers: { 'tasuke-desk': { command: 'npx', args: ['-y', `mcp-remote@${MCP_REMOTE_VERSION}`, URL, '--static-oauth-client-info', '{"client_id":"tasuke-mcp-remote"}'] } },
    });
    expect(manualConfigOf({ client: 'mcp-remote', preRegisteredClientId: 'another-id' }, URL)?.snippet).toContain('{\\"client_id\\":\\"another-id\\"}');
    expect(manualConfigOf({ client: 'mcp-remote' }, URL)).toBeUndefined();
  });

  it('pins an exact version of mcp-remote, never a range or @latest', () => {
    expect(MCP_REMOTE_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manualConfigOf({ client: 'mcp-remote', preRegisteredClientId: 'x' }, URL)?.snippet).not.toContain('latest');
  });

  it('uses whatever id the catalog carries', () => {
    expect(manualConfigOf({ client: 'cursor', preRegisteredClientId: 'another-id' }, URL)?.clientId).toBe('another-id');
  });

  it.each(['cursor', 'gemini'])('gives nothing for %s when the catalog carries no id', (client) => {
    expect(manualConfigOf({ client }, URL)).toBeUndefined();
  });

  it.each(['chatgpt', 'claude', 'slackbot', 'unknown'])('gives nothing for %s, which registers by client metadata or needs no id', (client) => {
    expect(manualConfigOf({ client }, URL)).toBeUndefined();
  });
});

/** ADR-0133 §1: the name the panel shows for an OAuth client: mcp-remote's own in the panel's language, the API's for every other (the entry of the closed list). */
describe('mcpClientDisplayName', () => {
  const t = (key: string): string => i18n.global.t(key);
  const te = (key: string): boolean => i18n.global.te(key);

  it('names mcp-remote from i18n, hyphenated key included, in each language', () => {
    expect(mcpClientDisplayName(t, te, 'mcp-remote', 'mcp-remote')).toBe('mcp-remote (aplicación local)');
    i18n.global.locale.value = 'en';
    expect(mcpClientDisplayName(t, te, 'mcp-remote', 'mcp-remote')).toBe('mcp-remote (local app)');
    i18n.global.locale.value = 'es';
  });

  it.each([
    ['claude', 'Claude Code'],
    ['gemini', 'Antigravity'],
    ['cursor', 'Cursor'],
  ])('keeps the API name of %s (%s)', (client, apiName) => {
    expect(mcpClientDisplayName(t, te, client, apiName)).toBe(apiName);
  });

  it('keeps the API name when the DTO carries no client id', () => {
    expect(mcpClientDisplayName(t, te, undefined, 'mcp-remote')).toBe('mcp-remote');
  });

  it('has its own third-party notice for mcp-remote and the generic one for every other client', () => {
    expect(thirdPartyKey('mcp-remote', 'title')).toBe('aiAssistants.thirdParty.localApp.title');
    expect(thirdPartyKey('cursor', 'text')).toBe('aiAssistants.thirdParty.text');
    for (const key of [thirdPartyKey('mcp-remote', 'title'), thirdPartyKey('mcp-remote', 'text')]) expect(te(key)).toBe(true);
  });

  it('knows mcp-remote as the only local bridge (ADR-0133), never a client that is itself the AI', () => {
    expect(isLocalAppClient('mcp-remote')).toBe(true);
    for (const client of ['slackbot', 'claude', 'chatgpt', 'cursor', 'gemini']) expect(isLocalAppClient(client)).toBe(false);
  });
});
