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

describe('identity.token-exchange-rejected (an identity the provider vouched for was refused)', () => {
  const schema = identityEventSchemas['identity.token-exchange-rejected'];

  it('is the provider and why: a closed code, never text', () => {
    expect(schema.parse({ provider: 'google', reason: 'AGENT_UNAVAILABLE' })).toEqual({ provider: 'google', reason: 'AGENT_UNAVAILABLE' });
  });

  it.each([
    ['the subject: nobody is known to hold it', { subject: 'user-17' }],
    ['a token', { token: 'a.b.c' }],
    ['an agent (there is none)', { agentId: AGENT }],
  ])('refuses %s', (_, extra) => {
    expect(schema.safeParse({ provider: 'google', reason: 'AGENT_UNAVAILABLE', ...extra }).success).toBe(false);
  });

  it.each([
    ['a reason that is free text', { provider: 'google', reason: 'Ada Lovelace is not linked' }],
    ['a reason that is not one of the closed set', { provider: 'google', reason: 'BAD_SIGNATURE' }],
    ['a provider that is not a slug', { provider: 'ada@example.test', reason: 'AGENT_UNAVAILABLE' }],
  ])('refuses %s', (_, payload) => {
    expect(schema.safeParse(payload).success).toBe(false);
  });
});
