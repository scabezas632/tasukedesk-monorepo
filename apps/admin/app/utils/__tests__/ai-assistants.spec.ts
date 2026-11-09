import { describe, expect, it } from 'vitest';
import es from '../../../i18n/locales/es.json';
import { aiAssistantDisableKey } from '../ai-assistants';

/** ADR-0103 §6: the disable dialog of «Asistentes de IA» says what disabling ends, by what the client keeps, never by a key written for one client. */
describe('aiAssistantDisableKey', () => {
  it('says the agents’ authorizations are revoked for a client each agent connects by the MCP address (Claude)', () => {
    expect(aiAssistantDisableKey('claude')).toBe('aiAssistants.disable.revokesGrants');
  });

  it.each(['slackbot', 'a-client-this-panel-does-not-know'])('says there is nothing to revoke for %s', (client) => {
    expect(aiAssistantDisableKey(client)).toBe('aiAssistants.disable.text');
  });

  it('names copy that exists', () => {
    expect(typeof es.aiAssistants.disable.revokesGrants).toBe('string');
    expect(typeof es.aiAssistants.disable.text).toBe('string');
  });
});
