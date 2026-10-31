import { afterAll, describe, expect, it } from 'vitest';
import { InvalidEnvironmentError } from '../src/config/env.js';
import { AgentIdentityProvider } from '../src/identity/domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../src/identity/domain/agent-identity-provider.repository.js';
import { AGENT_IDENTITY_PROVIDER_REPOSITORY } from '../src/identity/identity.tokens.js';
import type { AgentAuthConfig } from '../src/identity/infrastructure/config/agent-auth.config.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp, uriFor } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const DEV = { name: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/.well-known/jwks.json', audience: 'tasuke-agent' } as const;
const auth = (...providers: AgentAuthConfig['providers']): AgentAuthConfig => ({ providers });

/** ADR-0046 §10: in single mode the providers of `AGENT_IDENTITY_PROVIDERS` are the default tenant's, managed by the environment, kept in step at every boot. */
describe('the providers of the environment (single mode)', () => {
  const apps: TestApp[] = [];
  afterAll(async () => {
    for (const app of apps.reverse()) await app.close().catch(() => undefined);
  });
  const boot = async (agentAuth: AgentAuthConfig, uri?: string): Promise<TestApp> => {
    const app = await createTestApp({ agentAuth, ...(uri !== undefined && { uri }) });
    apps.push(app);
    return app;
  };
  const stateOf = async (app: TestApp): Promise<Array<[string, string, boolean]>> =>
    (await app.get<AgentIdentityProviderRepository>(AGENT_IDENTITY_PROVIDER_REPOSITORY).list()).map((p) => [p.slug, p.managedBy, p.isUsable()]);

  it('are the default tenant\'s from the first boot, and one the environment stops naming is disabled at the next boot, not deleted', async () => {
    const first = await boot(auth(DEV));
    expect(await stateOf(first)).toEqual([['dev-idp', 'ENVIRONMENT', true]]);
    const again = await boot(auth(), uriFor(first.dbName));
    expect(await stateOf(again)).toEqual([['dev-idp', 'ENVIRONMENT', false]]);
  });

  it('survive a rename of an entry that keeps its issuer: the next boot retires the old provider and creates the new one (F26)', async () => {
    const first = await boot(auth(DEV));
    const renamed = await boot(auth({ ...DEV, name: 'local-idp' }), uriFor(first.dbName));
    expect(await stateOf(renamed)).toEqual([['dev-idp', 'ENVIRONMENT', false], ['local-idp', 'ENVIRONMENT', true]]);
    const back = await boot(auth(DEV), uriFor(first.dbName));
    expect(await stateOf(back)).toEqual([['dev-idp', 'ENVIRONMENT', true], ['local-idp', 'ENVIRONMENT', false]]);
  }, 120_000); // three boots of the whole application: past the suite's 30 s on a loaded machine

  it('fail the boot, naming the variable only, when an entry takes the slug of a provider the organization manages', async () => {
    const first = await boot(auth());
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const own = expectOk(AgentIdentityProvider.create({ slug: 'dev-idp', displayName: 'Ours', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' }, ctx));
    expectOk(await first.get<AgentIdentityProviderRepository>(AGENT_IDENTITY_PROVIDER_REPOSITORY).save(own));
    const failure = await createTestApp({ agentAuth: auth(DEV), uri: uriFor(first.dbName) }).then(
      (app) => {
        apps.push(app);
        return undefined;
      },
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(InvalidEnvironmentError);
    expect((failure as Error).message).toBe('Invalid environment configuration: AGENT_IDENTITY_PROVIDERS');
  });
});
