import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAgentIdentityProviderRepository } from '../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { contextOfCurrentTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import { AgentIdentityProvider } from '../../domain/agent-identity-provider.js';
import type { EnvironmentProviderInput } from '../../domain/agent-identity-provider.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../../domain/identity-provider.errors.js';
import { SyncEnvironmentIdentityProviders } from '../sync-environment-identity-providers.js';

const DEV: EnvironmentProviderInput = { slug: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: true, maxTokenAgeSeconds: 60 };
const OIDC: EnvironmentProviderInput = { slug: 'google', issuer: 'https://accounts.google.com', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs', requireJti: false, maxTokenAgeSeconds: 3600 };

describe('SyncEnvironmentIdentityProviders (ADR-0046 §10, single mode)', () => {
  let providers: InMemoryAgentIdentityProviderRepository;
  let contexts: DomainContextFactory;
  let sync: SyncEnvironmentIdentityProviders;
  beforeEach(() => {
    providers = new InMemoryAgentIdentityProviderRepository();
    const base = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
    contexts = { create: (input) => contextOfCurrentTenant(base.create(input)) };
    sync = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts);
  });
  const run = (entries: readonly EnvironmentProviderInput[]) => sync.execute({ tenantId: TEST_TENANT_ID, entries });
  const state = async (): Promise<Array<[string, string, boolean]>> =>
    (await providers.list()).map((p) => [p.slug, p.managedBy, p.isUsable()]);

  it('creates each entry as a provider of the environment, enabled, audited by the system of the tenant', async () => {
    expect(expectOk(await run([DEV, OIDC]))).toEqual({ created: 2, updated: 0, disabled: 0 });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true], ['google', 'ENVIRONMENT', true]]);
    expect(providers.outbox.map((event) => [event.type, event.actor.type, event.tenantId])).toEqual([
      ['identity.identity-provider-created', 'SYSTEM', TEST_TENANT_ID],
      ['identity.identity-provider-created', 'SYSTEM', TEST_TENANT_ID],
    ]);
  });

  it('writes nothing the second time the same environment boots', async () => {
    await run([DEV, OIDC]);
    const events = providers.outbox.length;
    expect(expectOk(await run([DEV, OIDC]))).toEqual({ created: 0, updated: 0, disabled: 0 });
    expect(providers.outbox).toHaveLength(events);
  });

  it('follows a changed entry, disables a removed one and enables it again when it comes back', async () => {
    await run([DEV, OIDC]);
    expect(expectOk(await run([{ ...DEV, jwksUri: 'http://localhost:4010/keys' }]))).toEqual({ created: 0, updated: 1, disabled: 1 });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true], ['google', 'ENVIRONMENT', false]]);
    expect(expectOk(await run([DEV, OIDC]))).toEqual({ created: 0, updated: 2, disabled: 0 });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true], ['google', 'ENVIRONMENT', true]]);
  });

  // F26: a renamed entry is a new provider with the issuer of the old one. The old one is retired first and, retired by the environment, holds no issuer.
  it('survives a rename of an entry that keeps its issuer, both ways, boot after boot', async () => {
    await run([DEV]);
    const renamed = { ...DEV, slug: 'local-idp' };
    expect(expectOk(await run([renamed]))).toEqual({ created: 1, updated: 0, disabled: 1 });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', false], ['local-idp', 'ENVIRONMENT', true]]);
    expectOk(await run([renamed]));
    expect(expectOk(await run([DEV]))).toEqual({ created: 0, updated: 1, disabled: 1 });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true], ['local-idp', 'ENVIRONMENT', false]]);
  });

  it('never touches a provider the organization manages, and refuses an entry with its slug or its issuer', async () => {
    const own = expectOk(AgentIdentityProvider.create({ slug: 'dev-idp', displayName: 'Ours', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await providers.save(own));
    expectErr(await run([DEV]), IdentityProviderSlugTakenError);
    expectErr(await run([{ ...OIDC, issuer: 'https://login.acme.example.com' }]), IdentityProviderIssuerTakenError);
    expect(await state()).toEqual([['dev-idp', 'TENANT', true]]);
  });

  it('settles a race with another replica booting at the same time by reading again', async () => {
    const save = providers.save.bind(providers);
    let raced = false;
    providers.save = async (provider) => {
      if (!raced) {
        raced = true;
        await save(expectOk(AgentIdentityProvider.fromEnvironment(DEV, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'other replica' } }))));
        return Err(new ConcurrencyError('AgentIdentityProvider', provider.id));
      }
      return save(provider);
    };
    expectOk(await run([DEV]));
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true]]);
  });
});
