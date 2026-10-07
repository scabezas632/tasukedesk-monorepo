import { describe, expect, it } from 'vitest';
import { identityEventSchemas } from '../index.js';

const AGENT = '00000000-0000-7000-8000-0000000000a1';

/**
 * The payload contracts of the events the token exchange records (ADR-0016, ADR-0021). They are STRICT, so a key that is not declared (a token, the subject at a provider, an
 * e-mail, a name, a claim) makes the outbox mapper refuse the event: personal data cannot be recorded (golden rule 7).
 */
describe('identity.token-exchanged (an active agent was let in)', () => {
  const schema = identityEventSchemas['identity.token-exchanged'];

  it('is the agent and the provider it came through', () => {
    expect(schema.parse({ agentId: AGENT, provider: 'google' })).toEqual({ agentId: AGENT, provider: 'google' });
  });

  it.each([
    ['a token', { token: 'a.b.c' }],
    ['the subject at the provider', { subject: 'user-17' }],
    ['an e-mail', { email: 'ada@example.test' }],
    ['a claim', { claims: { name: 'Ada' } }],
  ])('refuses %s: the keys are exactly the ones it declares', (_, extra) => {
    expect(schema.safeParse({ agentId: AGENT, provider: 'google', ...extra }).success).toBe(false);
  });

  it.each([
    ['an agent that is not an id', { agentId: 'ada', provider: 'google' }],
    ['a provider that is not a slug (it could be a name or an address)', { agentId: AGENT, provider: 'Ada Lovelace' }],
    ['no provider', { agentId: AGENT }],
  ])('refuses %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
  });
});

// A verified identity that no active agent holds is logged (a provider and a constant reason), never audited: the provider's accounts are not Tasuke's, so a row per
// attempt would let any ordinary account of the provider grow an outbox that is never purged (ADR-0021). The event type does not exist.
describe('identity.token-exchange-rejected', () => {
  it('is not an event: a refused exchange is logged, not audited', () => {
    expect(Object.keys(identityEventSchemas)).not.toContain('identity.token-exchange-rejected');
    expect(Object.keys(identityEventSchemas)).toContain('identity.token-exchanged');
  });
});
