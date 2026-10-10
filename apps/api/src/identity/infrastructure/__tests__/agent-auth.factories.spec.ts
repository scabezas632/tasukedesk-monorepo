import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryUsedTokenStore } from '../../../../test/in-memory/in-memory-used-token.store.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { createAgentTokens, createExternalTokenVerifier } from '../agent-auth.factories.js';
import type { AgentAuthConfig } from '../config/agent-auth.config.js';
import { JoseAgentTokens } from '../jose-agent-tokens.js';
import { JoseExternalTokenVerifier } from '../jose-external-token.verifier.js';

const TOKEN_KEY = { privateKeyPem: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim(), keyId: 'kid-1' };
const clock = new FakeClock();

/** What a deployment may configure: the signing key (guard and every sign-in). The providers are each organization's (ADR-0046), so the verifier always exists. */
describe('agent authentication wiring', () => {
  it.each<readonly [string, AgentAuthConfig, boolean]>([
    ['nothing', { providers: [] }, false],
    ['the signing key', { providers: [], tokenKey: TOKEN_KEY }, true],
  ])('builds the token service only with a signing key: %s', (_, config, expected) => {
    const tokens = createAgentTokens(config, clock, new FakeIdGenerator());
    expect(tokens === undefined).toBe(!expected);
    if (tokens !== undefined) expect(tokens).toBeInstanceOf(JoseAgentTokens);
  });

  it('always builds the verifier of provider tokens: the providers come with each sign-in', () => {
    expect(createExternalTokenVerifier(clock, new InMemoryUsedTokenStore())).toBeInstanceOf(JoseExternalTokenVerifier);
  });
});
