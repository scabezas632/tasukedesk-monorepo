import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryUsedTokenStore } from '../../../../test/in-memory/in-memory-used-token.store.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { createAgentTokens, createExternalTokenVerifier } from '../agent-auth.factories.js';
import type { AgentAuthConfig } from '../config/agent-auth.config.js';
import { JoseAgentTokens } from '../jose-agent-tokens.js';
import { JoseExternalTokenVerifier } from '../jose-external-token.verifier.js';

const PROVIDER = { name: 'google', issuer: 'https://accounts.example.test', jwksUri: 'https://accounts.example.test/jwks', audience: 'tasuke-agent' } as const;
const TOKEN_KEY = { privateKeyPem: generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim(), keyId: 'kid-1' };
const clock = new FakeClock();

/** The four combinations of what a deployment may configure: providers (exchange) and the signing key (guard). */
describe('agent authentication wiring', () => {
  const configs: ReadonlyArray<readonly [string, AgentAuthConfig, { tokens: boolean; verifier: boolean }]> = [
    ['nothing', { providers: [] }, { tokens: false, verifier: false }],
    ['only the signing key: the guard works, the exchange is disabled', { providers: [], tokenKey: TOKEN_KEY }, { tokens: true, verifier: false }],
    ['providers and the signing key', { providers: [PROVIDER], tokenKey: TOKEN_KEY }, { tokens: true, verifier: true }],
    ['providers without a key (the config parser rejects it, the factories still do not invent one)', { providers: [PROVIDER] }, { tokens: false, verifier: true }],
  ];

  it.each(configs)('builds the token service and the external verifier only for what is configured: %s', (_, config, expected) => {
    const tokens = createAgentTokens(config, clock, new FakeIdGenerator());
    const verifier = createExternalTokenVerifier(config, clock, new InMemoryUsedTokenStore());
    expect(tokens === undefined).toBe(!expected.tokens);
    expect(verifier === undefined).toBe(!expected.verifier);
    if (tokens !== undefined) expect(tokens).toBeInstanceOf(JoseAgentTokens);
    if (verifier !== undefined) expect(verifier).toBeInstanceOf(JoseExternalTokenVerifier);
  });
});
