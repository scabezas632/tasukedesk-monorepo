import { describe, expect, it } from 'vitest';
import es from '../../../i18n/locales/es.json';
import { aiAssistantDisableKey, connectsByAddress, manualConfigOf } from '../ai-assistants';

/** ADR-0103 §6: the disable dialog of «Asistentes de IA» says what disabling ends, by what the client keeps, never by a key written for one client. */
describe('aiAssistantDisableKey', () => {
  it('says the agents’ authorizations are revoked for a client each agent connects by the MCP address (Claude)', () => {
    expect(aiAssistantDisableKey('claude')).toBe('aiAssistants.disable.revokesGrants');
  });

  it.each(['chatgpt', 'cursor', 'gemini'])('says the agents’ authorizations are revoked for %s, which each agent connects by the MCP address (ADR-0132 §1)', (client) => {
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
