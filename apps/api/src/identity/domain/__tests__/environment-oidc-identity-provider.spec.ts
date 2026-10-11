import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { AgentIdentityProvider } from '../agent-identity-provider.js';
import type { EnvironmentOidcInput } from '../agent-identity-provider.js';
import { IdentityProviderManagedByEnvironmentError, IdentityProviderSlugTakenError, InvalidIdentityProviderDataError } from '../identity-provider.errors.js';
import { GOOGLE_ISSUER, NO_JIT } from '../oidc-settings.js';

const ISSUER = 'http://localhost:4010/oidc';
const SECRET = 'sealed-secret' as SealedSecret;

const entry = (overrides: Partial<EnvironmentOidcInput> = {}): EnvironmentOidcInput => ({
  kind: 'OIDC',
  slug: 'dev-oidc',
  displayName: 'Dev OIDC',
  issuer: ISSUER,
  clientId: 'tasuke-dev',
  credentials: { method: 'client_secret_basic', secret: SECRET },
  redirectUris: ['http://localhost:3001/auth/oidc/callback'],
  allowedDomains: [],
  jit: NO_JIT,
  endpoints: { authorizationEndpoint: 'http://localhost:4010/oidc/authorize', tokenEndpoint: 'http://localhost:4010/oidc/token', jwksUri: 'http://localhost:4010/.well-known/jwks.json' },
  ...overrides,
});

/** F38: the OIDC providers of `AGENT_IDENTITY_PROVIDERS` (single mode, ADR-0046 §10): the installation's URL rule (https, or http on this machine), read-only through the API. */
describe('AgentIdentityProvider of the OIDC kinds from the environment (ADR-0046 §10)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });

  it('creates an enabled provider of the environment on loopback http, whose URLs follow the installation\'s rule', () => {
    const provider = expectOk(AgentIdentityProvider.fromEnvironmentOidc(entry(), ctx));
    expect([provider.kind, provider.managedBy, provider.isUsable(), provider.audience(), provider.urlRule()]).toEqual(['OIDC', 'ENVIRONMENT', true, 'tasuke-dev', 'INSTALLATION']);
    expect(provider.oidc()).toEqual(expect.objectContaining({ issuer: ISSUER, redirectUris: ['http://localhost:3001/auth/oidc/callback'], tokenEndpoint: 'http://localhost:4010/oidc/token' }));
    expect(provider.pullEvents().map((event) => [event.type, event.payload])).toEqual([['identity.identity-provider-created', { providerId: provider.id, slug: 'dev-oidc', kind: 'OIDC', managedBy: 'ENVIRONMENT' }]]);
  });

  // F53: a public issuer's endpoints come from a remote document: they are fetched under the strict rule even for a provider of the environment.
  it('fetches the endpoints of a public issuer under the strict rule, and those of an issuer on this machine under the installation\'s', () => {
    const local = expectOk(AgentIdentityProvider.fromEnvironmentOidc(entry(), ctx));
    const remote = expectOk(AgentIdentityProvider.fromEnvironmentOidc(entry({ slug: 'acme', issuer: 'https://login.acme.example.com', endpoints: { authorizationEndpoint: 'https://login.acme.example.com/a', tokenEndpoint: 'https://login.acme.example.com/t', jwksUri: 'https://login.acme.example.com/k' } }), ctx));
    expect([local.urlRule(), local.endpointRule(), remote.urlRule(), remote.endpointRule()]).toEqual(['INSTALLATION', 'INSTALLATION', 'INSTALLATION', 'STRICT']);
  });

  it('keeps the strict rule for the organization\'s providers', () => {
    const own = expectOk(AgentIdentityProvider.create({ slug: 'acme', displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' }, ctx));
    expect(own.urlRule()).toBe('STRICT');
  });

  it.each<[string, Partial<EnvironmentOidcInput>, string]>([
    ['an issuer on plain http that is not this machine', { issuer: 'http://login.acme.example.com' }, 'issuer'],
    ['a redirect URI on plain http that is not this machine', { redirectUris: ['http://panel.example.com/callback'] }, 'redirectUris'],
    ['an endpoint on plain http that is not this machine', { endpoints: { ...entry().endpoints, tokenEndpoint: 'http://10.0.0.1/token' } }, 'issuer'],
    // F53: the relaxed rule is for a provider on this machine; a public issuer's endpoints (read from its document) follow the strict rule.
    ['a loopback endpoint of a public issuer', { issuer: 'https://login.acme.example.com' }, 'issuer'],
    ['private_key_jwt (the environment holds secrets only)', { credentials: { method: 'private_key_jwt', keys: [] } }, 'clientAuthMethod'],
    ['a Google entry without a domain', { kind: 'GOOGLE_WORKSPACE', issuer: GOOGLE_ISSUER }, 'allowedDomains'],
    ['a bad slug', { slug: 'Dev OIDC' }, 'slug'],
  ])('refuses %s', (_, overrides, field) => {
    expect(expectErr(AgentIdentityProvider.fromEnvironmentOidc(entry(overrides), ctx), InvalidIdentityProviderDataError).field).toBe(field);
  });

  it('follows its entry at boot: nothing changed is no write, a change is one update naming the fields, a retired one comes back enabled', () => {
    const provider = expectOk(AgentIdentityProvider.fromEnvironmentOidc(entry(), ctx));
    provider.pullEvents();
    expect(expectOk(provider.syncFromEnvironment(entry(), ctx))).toBe(false);
    expect(expectOk(provider.syncFromEnvironment(entry({ clientId: 'tasuke-dev-2', displayName: 'Local OIDC' }), ctx))).toBe(true);
    expect(provider.pullEvents().map((event) => [event.type, event.payload['fields']])).toEqual([['identity.identity-provider-updated', ['displayName', 'clientId']]]);
    expect(provider.retireFromEnvironment(ctx)).toBe(true);
    expect(expectOk(provider.syncFromEnvironment(entry({ clientId: 'tasuke-dev-2', displayName: 'Local OIDC' }), ctx))).toBe(true);
    expect(provider.isUsable()).toBe(true);
  });

  it('refuses to change the kind of a provider of the environment, both ways: identities linked through one kind are not the other\'s', () => {
    const oidc = expectOk(AgentIdentityProvider.fromEnvironmentOidc(entry(), ctx));
    expect(expectErr(oidc.syncFromEnvironment({ slug: 'dev-oidc', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, requireJti: true, maxTokenAgeSeconds: 60 }, ctx), InvalidIdentityProviderDataError).field).toBe('kind');
    const bridge = expectOk(AgentIdentityProvider.fromEnvironment({ slug: 'dev-oidc', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, requireJti: true, maxTokenAgeSeconds: 60 }, ctx));
    expect(expectErr(bridge.syncFromEnvironment(entry(), ctx), InvalidIdentityProviderDataError).field).toBe('kind');
  });

  it('is read-only for the organization and never takes over one of its providers', () => {
    const provider = expectOk(AgentIdentityProvider.fromEnvironmentOidc(entry(), ctx));
    expectErr(provider.updateOidc({ ...entry(), displayName: 'Mine' }, ctx), IdentityProviderManagedByEnvironmentError);
    const own = expectOk(AgentIdentityProvider.createOidc({ ...entry(), issuer: 'https://login.acme.example.com', redirectUris: ['https://acme.desk.example.com/cb'], endpoints: { authorizationEndpoint: 'https://login.acme.example.com/a', tokenEndpoint: 'https://login.acme.example.com/t', jwksUri: 'https://login.acme.example.com/k' } }, ctx));
    expectErr(own.syncFromEnvironment(entry(), ctx), IdentityProviderSlugTakenError);
  });
});
