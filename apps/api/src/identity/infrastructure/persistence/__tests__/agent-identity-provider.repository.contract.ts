import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { TenantIsolationError } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { AgentIdentityProvider } from '../../../domain/agent-identity-provider.js';
import type { CreateBridgeProviderInput } from '../../../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../../../domain/agent-identity-provider.repository.js';
import { IdentityProviderIssuerTakenError, IdentityProviderSlugTakenError } from '../../../domain/identity-provider.errors.js';
import { GOOGLE_ISSUER, NO_JIT } from '../../../domain/oidc-settings.js';
import type { SealedSecret } from '../../../../shared/application/secret-sealer.js';

export interface AgentIdentityProviderRepositoryWorld {
  readonly repository: AgentIdentityProviderRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function agentIdentityProviderRepositoryContract(make: () => Promise<AgentIdentityProviderRepositoryWorld>): void {
  let world: AgentIdentityProviderRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aProvider = (overrides: Partial<CreateBridgeProviderInput> = {}): AgentIdentityProvider =>
    expectOk(
      AgentIdentityProvider.create(
        { slug: 'acme-sso', displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso', ...overrides },
        ctx,
      ),
    );
  const anEnvironmentProvider = (): AgentIdentityProvider =>
    expectOk(AgentIdentityProvider.fromEnvironment({ slug: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: false, maxTokenAgeSeconds: 3600 }, ctx));
  const stored = async (provider: AgentIdentityProvider): Promise<AgentIdentityProvider> => (await world.repository.findById(provider.id)).unwrap();

  describe('AgentIdentityProviderRepository contract', () => {
    it('persists and reloads every field of both kinds of management, with the version', async () => {
      for (const provider of [aProvider(), anEnvironmentProvider()]) {
        expectOk(await world.repository.save(provider));
        expect((await stored(provider)).toSnapshot()).toEqual({ ...provider.toSnapshot(), version: 1 });
      }
    });

    it('persists and reloads the account management link (ADR-0102 §4.3), set or cleared', async () => {
      const provider = aProvider();
      expectOk(provider.update({ accountManagementUrl: 'https://account.acme.example.com' }, ctx));
      expectOk(await world.repository.save(provider));
      expect((await stored(provider)).accountManagementUrl()).toBe('https://account.acme.example.com/'); // normalized as the other URLs
      const reloaded = await stored(provider);
      expectOk(reloaded.update({ accountManagementUrl: null }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(provider)).accountManagementUrl()).toBeNull();
    });

    it('persists and reloads every setting of the OIDC kinds, their credentials sealed as they came (ADR-0046 §4)', async () => {
      const issuer = 'https://login.acme.example.com';
      const endpoints = { authorizationEndpoint: `${issuer}/authorize`, tokenEndpoint: `${issuer}/token`, jwksUri: `${issuer}/keys` };
      const oidc = expectOk(AgentIdentityProvider.createOidc({
        kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme', issuer, clientId: 'tasuke-staff', credentials: { method: 'client_secret_post', secret: 'v1.k.sealed.secret' as SealedSecret },
        redirectUris: ['https://acme.desk.example.com/cb', 'https://acme.desk.example.com/cb2'], allowedDomains: [], jit: { enabled: true, allowedDomains: ['acme.example.com'] }, endpoints,
      }, ctx));
      const google = expectOk(AgentIdentityProvider.createOidc({
        kind: 'GOOGLE_WORKSPACE', slug: 'google', displayName: 'Google', issuer: GOOGLE_ISSUER, clientId: '1.apps.googleusercontent.com', credentials: { method: 'client_secret_basic', secret: 'v1.k.sealed.other' as SealedSecret },
        redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: ['acme.example.com'], jit: NO_JIT,
        endpoints: { authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', tokenEndpoint: 'https://oauth2.googleapis.com/token', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs' },
      }, ctx));
      // F39: a client key with its certificate, and one made before certificates (none is made up for it).
      const createdAt = new Date('2036-06-01T12:00:00.000Z');
      const certificate = { der: 'MIIBcert', notBefore: createdAt, notAfter: new Date('2038-06-01T12:00:00.000Z') };
      const pkj = expectOk(AgentIdentityProvider.createOidc({
        kind: 'OIDC', slug: 'acme-okta', displayName: 'Okta', issuer: 'https://login.okta.example.com', clientId: 'tasuke',
        credentials: { method: 'private_key_jwt', keys: [
          { kid: 'k2', publicJwk: { kty: 'RSA', n: 'n2', e: 'AQAB', kid: 'k2', alg: 'RS256', use: 'sig', 'x5t#S256': 'thumb' }, privateKey: 'v1.k.sealed.k2' as SealedSecret, createdAt, certificate },
          { kid: 'k1', publicJwk: { kty: 'RSA', n: 'n1', e: 'AQAB', kid: 'k1', alg: 'RS256', use: 'sig' }, privateKey: 'v1.k.sealed.k1' as SealedSecret, createdAt },
        ] },
        redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT,
        endpoints: { authorizationEndpoint: 'https://login.okta.example.com/a', tokenEndpoint: 'https://login.okta.example.com/t', jwksUri: 'https://login.okta.example.com/k' },
      }, ctx));
      for (const provider of [oidc, google, pkj]) {
        expectOk(await world.repository.save(provider));
        expect((await stored(provider)).toSnapshot()).toEqual({ ...provider.toSnapshot(), version: 1 });
      }
      expect((await stored(pkj)).publishedClientKeys().map((key) => key['x5c'])).toEqual([['MIIBcert'], undefined]);
    });

    it('finds a provider by its slug, and answers None for an unknown id or slug', async () => {
      const provider = aProvider();
      expectOk(await world.repository.save(provider));
      expect((await world.repository.findBySlug('acme-sso')).unwrap().id).toBe(provider.id);
      expect((await world.repository.findBySlug('other')).isNone()).toBe(true);
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and keeps the stored state', async () => {
      const provider = aProvider();
      expectOk(await world.repository.save(provider));
      const [a, b] = [await stored(provider), await stored(provider)];
      expectOk(a.disable(ctx));
      expectOk(await world.repository.save(a));
      expectOk(b.update({ displayName: 'Late' }, ctx));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(provider)).toSnapshot()).toMatchObject({ enabled: false, displayName: 'Acme' });
    });

    it('lists the providers that are not deleted, and reads the enabled ones apart', async () => {
      const [enabled, disabled, deleted] = [aProvider(), aProvider({ slug: 'second', issuer: 'https://second.example.com' }), aProvider({ slug: 'third', issuer: 'https://third.example.com' })];
      expectOk(disabled.disable(ctx));
      expectOk(deleted.delete(ctx));
      for (const provider of [enabled, disabled, deleted]) expectOk(await world.repository.save(provider));
      expect((await world.repository.list()).map((p) => p.slug).sort()).toEqual(['acme-sso', 'second']);
      expect((await world.repository.findEnabled()).map((p) => p.slug)).toEqual(['acme-sso']);
      expect((await world.repository.findBySlug('third')).unwrap().isDeleted()).toBe(true); // the finders tell a deleted provider from one that never existed
    });

    it('keeps a slug for ever: a second provider with it is refused, even after the first was deleted (ADR-0046 §6)', async () => {
      const first = aProvider();
      expectOk(await world.repository.save(first));
      expectErr(await world.repository.save(aProvider({ issuer: 'https://other.example.com' })), IdentityProviderSlugTakenError);
      const loaded = await stored(first);
      expectOk(loaded.delete(ctx));
      expectOk(await world.repository.save(loaded));
      expectErr(await world.repository.save(aProvider({ issuer: 'https://other.example.com' })), IdentityProviderSlugTakenError);
    });

    it('keeps an issuer unique among the providers that are not deleted: deleting one frees it', async () => {
      const first = aProvider();
      expectOk(await world.repository.save(first));
      expectErr(await world.repository.save(aProvider({ slug: 'second' })), IdentityProviderIssuerTakenError);
      const loaded = await stored(first);
      expectOk(loaded.delete(ctx));
      expectOk(await world.repository.save(loaded));
      expectOk(await world.repository.save(aProvider({ slug: 'second' })));
    });

    it('lets a provider the environment retired (disabled) free its issuer, but not one the organization disabled (F26)', async () => {
      const env = anEnvironmentProvider();
      expect(env.retireFromEnvironment(ctx)).toBe(true);
      expectOk(await world.repository.save(env));
      const successor = expectOk(AgentIdentityProvider.fromEnvironment({ slug: 'local-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: true, maxTokenAgeSeconds: 60 }, ctx));
      expectOk(await world.repository.save(successor));
      const own = aProvider();
      expectOk(own.disable(ctx));
      expectOk(await world.repository.save(own));
      expectErr(await world.repository.save(aProvider({ slug: 'second' })), IdentityProviderIssuerTakenError);
    });

    it('refuses a change of the environment that takes another provider\'s issuer', async () => {
      expectOk(await world.repository.save(aProvider()));
      const env = anEnvironmentProvider();
      expectOk(await world.repository.save(env));
      const loaded = await stored(env);
      expectOk(loaded.syncFromEnvironment({ slug: 'dev-idp', issuer: 'https://login.acme.example.com', jwksUri: 'http://localhost:4010/jwks', requireJti: false, maxTokenAgeSeconds: 3600 }, ctx));
      expectErr(await world.repository.save(loaded), IdentityProviderIssuerTakenError);
      expect((await stored(env)).settings.issuer).toBe('http://localhost:4010');
    });

    describe('AgentIdentityProviderRepository isolation between tenants (ADR-0030)', () => {
      it('reads the enabled providers of a named tenant only when it is the tenant of the work in progress: anything else fails closed (F28)', async () => {
        expectOk(await world.repository.save(aProvider()));
        expect((await world.repository.findEnabledOf(TEST_TENANT_ID)).map((p) => p.slug)).toEqual(['acme-sso']);
        await expect(world.repository.findEnabledOf(OTHER_TENANT_ID)).rejects.toBeInstanceOf(TenantIsolationError);
        await expect(inTenant(OTHER_TENANT_ID, () => world.repository.findEnabledOf(TEST_TENANT_ID))).rejects.toBeInstanceOf(TenantIsolationError);
        // F49: the same rule for one provider by its slug (the public key set of a URL that names its organization).
        expect((await world.repository.findBySlugOf(TEST_TENANT_ID, 'acme-sso')).isSome()).toBe(true);
        await expect(world.repository.findBySlugOf(OTHER_TENANT_ID, 'acme-sso')).rejects.toBeInstanceOf(TenantIsolationError);
      });

      it('never finds, lists or updates a provider of another tenant, which may use the same slug and issuer (Q2)', async () => {
        const provider = aProvider();
        expectOk(await world.repository.save(provider));
        const loaded = await stored(provider);
        await inTenant(OTHER_TENANT_ID, async () => {
          expect((await world.repository.findById(provider.id)).isNone()).toBe(true);
          expect((await world.repository.findBySlug('acme-sso')).isNone()).toBe(true);
          expect(await world.repository.list()).toEqual([]);
          expect(await world.repository.findEnabled()).toEqual([]);
          expectOk(await world.repository.save(aProvider()));
          expectOk(loaded.disable(ctx));
          expectErr(await world.repository.save(loaded), ConcurrencyError);
        });
        expect((await stored(provider)).toSnapshot()).toMatchObject({ enabled: true, version: 1 });
      });
    });
  });
}
