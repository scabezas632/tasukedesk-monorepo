import { describe, expect, it } from 'vitest';
import es from '../../../i18n/locales/es.json';
import { aiAssistantDisableKey, connectsByAddress, MANUAL_CLIENT_IDS, manualConfigOf } from '../ai-assistants';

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

/** ADR-0132 §3: the pre-registered public client ids are a frozen contract the panel cannot import from the API (it may import only the SDK), so a spec pins them. */
describe('the pre-registered client ids', () => {
  it('are exactly the ones of ADR-0132 §3', () => {
    expect(MANUAL_CLIENT_IDS).toEqual({ cursor: 'tasuke-cursor', gemini: 'tasuke-gemini-cli' });
  });

  it('give the Cursor configuration with the address and the id', () => {
    const config = manualConfigOf('cursor', 'https://x.example/v1/mcp');
    expect(config?.clientId).toBe('tasuke-cursor');
    expect(config?.file).toBe('~/.cursor/mcp.json');
    expect(JSON.parse(config?.snippet ?? '')).toEqual({ mcpServers: { 'tasuke-desk': { url: 'https://x.example/v1/mcp', auth: { CLIENT_ID: 'tasuke-cursor' } } } });
  });

  it('give the Gemini CLI configuration with the address and the id', () => {
    const config = manualConfigOf('gemini', 'https://x.example/v1/mcp');
    expect(config?.file).toBe('~/.gemini/settings.json');
    expect(JSON.parse(config?.snippet ?? '')).toEqual({ mcpServers: { 'tasuke-desk': { httpUrl: 'https://x.example/v1/mcp', oauth: { enabled: true, clientId: 'tasuke-gemini-cli' } } } });
  });

  it.each(['chatgpt', 'claude', 'slackbot', 'unknown'])('give nothing for %s, which registers by client metadata or needs no id', (client) => {
    expect(manualConfigOf(client, 'https://x.example/v1/mcp')).toBeUndefined();
  });
});
