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
import { AgentIdentityProvider, GOOGLE_ACCOUNT_MANAGEMENT_URL } from '../../domain/agent-identity-provider.js';
import type { EnvironmentProviderInput } from '../../domain/agent-identity-provider.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../../domain/identity-provider.errors.js';
import { SyncEnvironmentIdentityProviders } from '../sync-environment-identity-providers.js';
import type { EnvironmentOidcEntry } from '../sync-environment-identity-providers.js';
import { FakeSecretSealer } from '../../../../test/fakes/fake-secret-sealer.js';
import { endpointsOf, FakeProviderDiscovery } from '../../../../test/fakes/fake-provider-discovery.js';
import { SecretSealingNotConfiguredError } from '../../../shared/domain/secret-sealing.errors.js';
import { InvalidIdentityProviderDataError } from '../../domain/identity-provider.errors.js';

const DEV: EnvironmentProviderInput = { slug: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: true, maxTokenAgeSeconds: 60 };
const DEV_OIDC: EnvironmentOidcEntry = {
  kind: 'OIDC', slug: 'dev-oidc', displayName: 'Dev OIDC', issuer: 'http://localhost:4010/oidc', clientId: 'tasuke-dev', clientSecret: 'CANARY-ENV-SECRET', clientAuthMethod: 'client_secret_basic',
  redirectUris: ['http://localhost:3001/auth/oidc/callback'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] },
};
const OIDC: EnvironmentProviderInput = { slug: 'google', issuer: 'https://accounts.google.com', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs', requireJti: false, maxTokenAgeSeconds: 3600 };

describe('SyncEnvironmentIdentityProviders (ADR-0046 §10, single mode)', () => {
  let providers: InMemoryAgentIdentityProviderRepository;
  let contexts: DomainContextFactory;
  let sync: SyncEnvironmentIdentityProviders;
  let sealer: FakeSecretSealer;
  let discovery: FakeProviderDiscovery;
  beforeEach(() => {
    providers = new InMemoryAgentIdentityProviderRepository();
    const base = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
    contexts = { create: (input) => contextOfCurrentTenant(base.create(input)) };
    sealer = new FakeSecretSealer();
    discovery = new FakeProviderDiscovery();
    sync = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts, sealer, discovery);
  });
  const run = (entries: ReadonlyArray<EnvironmentProviderInput | EnvironmentOidcEntry>) => sync.execute({ tenantId: TEST_TENANT_ID, entries });
  const state = async (): Promise<Array<[string, string, boolean]>> =>
    (await providers.list()).map((p) => [p.slug, p.managedBy, p.isUsable()]);

  it('creates each entry as a provider of the environment, enabled, audited by the system of the tenant', async () => {
    expect(expectOk(await run([DEV, OIDC]))).toEqual({ created: 2, updated: 0, disabled: 0, undiscovered: [] });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true], ['google', 'ENVIRONMENT', true]]);
    expect(providers.outbox.map((event) => [event.type, event.actor.type, event.tenantId])).toEqual([
      ['identity.identity-provider-created', 'SYSTEM', TEST_TENANT_ID],
      ['identity.identity-provider-created', 'SYSTEM', TEST_TENANT_ID],
    ]);
  });

  it('writes nothing the second time the same environment boots', async () => {
    await run([DEV, OIDC]);
    const events = providers.outbox.length;
    expect(expectOk(await run([DEV, OIDC]))).toEqual({ created: 0, updated: 0, disabled: 0, undiscovered: [] });
    expect(providers.outbox).toHaveLength(events);
  });

  it('follows a changed entry, disables a removed one and enables it again when it comes back', async () => {
    await run([DEV, OIDC]);
    expect(expectOk(await run([{ ...DEV, jwksUri: 'http://localhost:4010/keys' }]))).toEqual({ created: 0, updated: 1, disabled: 1, undiscovered: [] });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true], ['google', 'ENVIRONMENT', false]]);
    expect(expectOk(await run([DEV, OIDC]))).toEqual({ created: 0, updated: 2, disabled: 0, undiscovered: [] });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true], ['google', 'ENVIRONMENT', true]]);
  });

  // F26: a renamed entry is a new provider with the issuer of the old one. The old one is retired first and, retired by the environment, holds no issuer.
  it('survives a rename of an entry that keeps its issuer, both ways, boot after boot', async () => {
    await run([DEV]);
    const renamed = { ...DEV, slug: 'local-idp' };
    expect(expectOk(await run([renamed]))).toEqual({ created: 1, updated: 0, disabled: 1, undiscovered: [] });
    expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', false], ['local-idp', 'ENVIRONMENT', true]]);
    expectOk(await run([renamed]));
    expect(expectOk(await run([DEV]))).toEqual({ created: 0, updated: 1, disabled: 1, undiscovered: [] });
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

  describe('OIDC and Google Workspace entries (F38)', () => {
    // ADR-0102 §4.3: an entry without a link (a blank one in the environment reads as none at boot) gets Google's own for the Google kinds, none otherwise.
    it('gives a Google Workspace entry without an account management link Google\'s own, and an OIDC one none', async () => {
      const workspace: EnvironmentOidcEntry = { ...DEV_OIDC, kind: 'GOOGLE_WORKSPACE', slug: 'workspace', displayName: 'Google', issuer: 'https://accounts.google.com', allowedDomains: ['acme.example.com'] };
      expectOk(await run([DEV_OIDC, workspace]));
      expect((await providers.findBySlug('workspace')).unwrap().accountManagementUrl()).toBe(GOOGLE_ACCOUNT_MANAGEMENT_URL);
      expect((await providers.findBySlug('dev-oidc')).unwrap().accountManagementUrl()).toBeNull();
    });

    it('seals the secret of the entry, discovers its issuer under the installation\'s rule and creates a read-only provider of the environment', async () => {
      expect(expectOk(await run([DEV, DEV_OIDC]))).toEqual({ created: 2, updated: 0, disabled: 0, undiscovered: [] });
      expect(discovery.asked).toEqual([{ issuer: 'http://localhost:4010/oidc', method: 'client_secret_basic', rule: 'INSTALLATION' }]);
      const provider = (await providers.findBySlug('dev-oidc')).unwrap();
      expect([provider.managedBy, provider.kind, provider.urlRule()]).toEqual(['ENVIRONMENT', 'OIDC', 'INSTALLATION']);
      expect(provider.oidc()).toEqual(expect.objectContaining({ ...endpointsOf('http://localhost:4010/oidc'), credentials: { method: 'client_secret_basic', secret: `sealed(identity-provider:${TEST_TENANT_ID}:dev-oidc:client-secret)CANARY-ENV-SECRET` } }));
      expect(JSON.stringify(providers.outbox)).not.toContain('CANARY-ENV-SECRET');
    });

    it('keeps the sealed secret when the entry did not change it, so a boot writes nothing; a new secret is sealed and recorded', async () => {
      await run([DEV_OIDC]);
      const events = providers.outbox.length;
      expect(expectOk(await run([DEV_OIDC]))).toEqual({ created: 0, updated: 0, disabled: 0, undiscovered: [] });
      expect(sealer.sealedContexts).toHaveLength(1);
      expect(providers.outbox).toHaveLength(events);
      expect(expectOk(await run([{ ...DEV_OIDC, clientSecret: 'ROTATED' }]))).toEqual({ created: 0, updated: 1, disabled: 0, undiscovered: [] });
      expect(providers.outbox.at(-1)?.payload).toEqual(expect.objectContaining({ fields: ['clientSecret'] }));
    });

    it('refuses an OIDC entry without a master key, before anything is written', async () => {
      sync = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts, new FakeSecretSealer(false), discovery);
      expectErr(await run([DEV, DEV_OIDC]), SecretSealingNotConfiguredError);
      expect(await providers.list()).toEqual([]);
      expect(discovery.asked).toEqual([]);
    });

    // F69: the master key is checked before anything else, whatever discovery would answer: an OIDC entry whose issuer cannot be discovered still fails the boot without
    // one, and no provider is retired or written before the refusal.
    it.each([['discoverable', false], ['undiscoverable', true]])('refuses an OIDC entry without a master key (issuer %s) before any discovery, retirement or write', async (_, down) => {
      await run([DEV]);
      const events = providers.outbox.length;
      const withoutKey = new FakeProviderDiscovery();
      if (down) withoutKey.failFor('http://localhost:4010/oidc', 'UNREACHABLE');
      sync = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts, new FakeSecretSealer(false), withoutKey);
      expectErr(await run([DEV_OIDC]), SecretSealingNotConfiguredError); // DEV left the list: it would be retired
      expect(withoutKey.asked).toEqual([]);
      expect(await state()).toEqual([['dev-idp', 'ENVIRONMENT', true]]);
      expect(providers.outbox).toHaveLength(events);
    });

    it('serves bridges without a master key as before', async () => {
      sync = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts, new FakeSecretSealer(false), discovery);
      expectOk(await run([DEV]));
    });

    it('does not keep the boot down when the issuer cannot be discovered: a new entry waits for the next boot, a known one keeps the endpoints it had', async () => {
      discovery.failFor('http://localhost:4010/oidc', 'UNREACHABLE');
      expect(expectOk(await run([DEV, DEV_OIDC]))).toEqual({ created: 1, updated: 0, disabled: 0, undiscovered: [{ slug: 'dev-oidc', reason: 'UNREACHABLE', kept: false, disabled: false }] });
      expect((await providers.findBySlug('dev-oidc')).isNone()).toBe(true);
      discovery = new FakeProviderDiscovery();
      sync = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts, sealer, discovery);
      expectOk(await run([DEV, DEV_OIDC]));
      discovery.failFor('http://localhost:4010/oidc', 'INVALID_DOCUMENT');
      expect(expectOk(await run([DEV_OIDC, DEV]))).toEqual({ created: 0, updated: 0, disabled: 0, undiscovered: [{ slug: 'dev-oidc', reason: 'INVALID_DOCUMENT', kept: true, disabled: false }] });
      expect((await providers.findBySlug('dev-oidc')).unwrap().oidc()?.tokenEndpoint).toBe('http://localhost:4010/oidc/token');
    });

    // F55: sealing is not deterministic (a random nonce). Two replicas booting at once each seal the secret; the loser reads the winner's provider again and must find
    // the same secret in it, not a "changed" one: the decision compares the plaintext with what is stored, inside the round.
    it('records no secret change when another replica booting at the same time stored the same secret sealed differently', async () => {
      sealer = new FakeSecretSealer(true, true);
      sync = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts, sealer, discovery);
      const other = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts, sealer, discovery);
      const save = providers.save.bind(providers);
      let raced = false;
      providers.save = async (provider) => {
        if (!raced) {
          raced = true;
          expectOk(await other.execute({ tenantId: TEST_TENANT_ID, entries: [DEV_OIDC] }));
          return Err(new ConcurrencyError('AgentIdentityProvider', provider.id));
        }
        return save(provider);
      };
      expect(expectOk(await run([DEV_OIDC]))).toEqual({ created: 0, updated: 0, disabled: 0, undiscovered: [] });
      expect(providers.outbox.map((event) => event.type)).toEqual(['identity.identity-provider-created']);
    });

    // F55: an entry that now names another issuer, which cannot be discovered, must not leave the stored provider signing people in through the old issuer.
    it('disables a stored provider whose entry names another issuer that cannot be discovered, and brings it back once it can', async () => {
      await run([DEV_OIDC]);
      const moved = { ...DEV_OIDC, issuer: 'http://localhost:4011/oidc' };
      discovery.failFor('http://localhost:4011/oidc', 'UNREACHABLE');
      expect(expectOk(await run([moved]))).toEqual({ created: 0, updated: 0, disabled: 1, undiscovered: [{ slug: 'dev-oidc', reason: 'UNREACHABLE', kept: false, disabled: true }] });
      const stale = (await providers.findBySlug('dev-oidc')).unwrap();
      expect([stale.isUsable(), stale.oidc()?.issuer]).toEqual([false, 'http://localhost:4010/oidc']);
      discovery = new FakeProviderDiscovery();
      sync = new SyncEnvironmentIdentityProviders(providers, new InMemoryUnitOfWork(), contexts, sealer, discovery);
      expect(expectOk(await run([moved]))).toEqual({ created: 0, updated: 1, disabled: 0, undiscovered: [] });
      const back = (await providers.findBySlug('dev-oidc')).unwrap();
      expect([back.isUsable(), back.oidc()?.issuer]).toEqual([true, 'http://localhost:4011/oidc']);
    });

    it('refuses an entry that changes the kind of a provider of the environment', async () => {
      await run([{ ...DEV, slug: 'dev-oidc' }]);
      expect(expectErr(await run([DEV_OIDC]), InvalidIdentityProviderDataError).field).toBe('kind');
    });
  });
});
