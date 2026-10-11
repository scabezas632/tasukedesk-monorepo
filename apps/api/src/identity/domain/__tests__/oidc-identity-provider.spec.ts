import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { AgentIdentityProvider, IDENTITY_PROVIDER_UPDATED } from '../agent-identity-provider.js';
import type { CreateOidcProviderInput } from '../agent-identity-provider.js';
import { IdentityProviderIssuerImmutableError, InvalidIdentityProviderDataError } from '../identity-provider.errors.js';
import { GOOGLE_ISSUER, NO_JIT } from '../oidc-settings.js';

const ISSUER = 'https://login.acme.example.com';
const SECRET = 'sealed-secret' as SealedSecret;
const ENDPOINTS = { authorizationEndpoint: `${ISSUER}/authorize`, tokenEndpoint: `${ISSUER}/token`, jwksUri: `${ISSUER}/keys` };

const oidc = (overrides: Partial<CreateOidcProviderInput> = {}): CreateOidcProviderInput => ({
  kind: 'OIDC',
  slug: 'acme-entra',
  displayName: 'Acme staff',
  issuer: ISSUER,
  clientId: 'tasuke-staff',
  credentials: { method: 'client_secret_basic', secret: SECRET },
  redirectUris: ['https://acme.desk.example.com/auth/callback'],
  allowedDomains: [],
  jit: NO_JIT,
  endpoints: ENDPOINTS,
  ...overrides,
});

const google = (overrides: Partial<CreateOidcProviderInput> = {}): CreateOidcProviderInput =>
  oidc({ kind: 'GOOGLE_WORKSPACE', slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com'], endpoints: { authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', tokenEndpoint: 'https://oauth2.googleapis.com/token', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs' }, ...overrides });

describe('AgentIdentityProvider of the OIDC kinds (ADR-0046 §1-§4, §13)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] },
    });
  });

  it('creates an enabled OIDC provider whose audience is its client id (§2), recording the creation with its kind and nothing configured', () => {
    const provider = expectOk(AgentIdentityProvider.createOidc(oidc({ redirectUris: ['https://Acme.Desk.example.com/auth/callback'] }), ctx));
    expect([provider.kind, provider.audience(), provider.isUsable(), provider.managedBy]).toEqual(['OIDC', 'tasuke-staff', true, 'TENANT']);
    expect(provider.oidc()).toEqual(expect.objectContaining({ issuer: ISSUER, clientId: 'tasuke-staff', redirectUris: ['https://acme.desk.example.com/auth/callback'], jwksUri: `${ISSUER}/keys`, tokenEndpoint: `${ISSUER}/token` }));
    const events = provider.pullEvents();
    expect(events.map((event) => [event.type, event.payload])).toEqual([['identity.identity-provider-created', { providerId: provider.id, slug: 'acme-entra', kind: 'OIDC', managedBy: 'TENANT' }]]);
    expect(JSON.stringify(events)).not.toContain('sealed-secret');
  });

  it('creates a Google Workspace provider on Google\'s issuer, with its domains lowercased', () => {
    const provider = expectOk(AgentIdentityProvider.createOidc(google({ allowedDomains: ['Acme.Example.com', 'acme.example.org'], jit: { enabled: true, allowedDomains: ['ACME.example.com'] } }), ctx));
    expect(provider.oidc()).toEqual(expect.objectContaining({ kind: 'GOOGLE_WORKSPACE', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com', 'acme.example.org'], jit: { enabled: true, allowedDomains: ['acme.example.com'] } }));
  });

  it.each<[string, Partial<CreateOidcProviderInput>, string]>([
    ['an issuer on plain http', { issuer: 'http://login.acme.example.com' }, 'issuer'],
    ['an issuer on an internal name', { issuer: 'https://login.internal' }, 'issuer'],
    ['no client id', { clientId: '' }, 'clientId'],
    ['a client id with spaces', { clientId: 'tasuke staff' }, 'clientId'],
    ['no redirect URI', { redirectUris: [] }, 'redirectUris'],
    ['a redirect URI on plain http', { redirectUris: ['http://acme.desk.example.com/cb'] }, 'redirectUris'],
    ['a redirect URI with a fragment', { redirectUris: ['https://acme.desk.example.com/cb#x'] }, 'redirectUris'],
    ['a redirect URI twice', { redirectUris: ['https://acme.desk.example.com/cb', 'https://acme.desk.example.com/cb'] }, 'redirectUris'],
    ['eleven redirect URIs', { redirectUris: Array.from({ length: 11 }, (_, i) => `https://acme.desk.example.com/cb${i}`) }, 'redirectUris'],
    ['allowed domains on a generic OIDC provider (its issuer is the organization\'s own)', { allowedDomains: ['acme.example.com'] }, 'allowedDomains'],
    ['JIT on without a domain', { jit: { enabled: true, allowedDomains: [] } }, 'jit'],
    ['a JIT domain that is not a DNS name', { jit: { enabled: true, allowedDomains: ['acme'] } }, 'jit'],
    ['private_key_jwt without a key', { credentials: { method: 'private_key_jwt', keys: [] } }, 'clientAuthMethod'],
    ['an endpoint that is not https on a public name', { endpoints: { ...ENDPOINTS, tokenEndpoint: 'https://10.0.0.1/token' } }, 'issuer'],
    ['a slug that is not one', { slug: 'Acme' }, 'slug'],
  ])('refuses an OIDC provider with %s', (_, overrides, field) => {
    expect(expectErr(AgentIdentityProvider.createOidc(oidc(overrides), ctx), InvalidIdentityProviderDataError).field).toBe(field);
  });

  it.each<[string, Partial<CreateOidcProviderInput>, string]>([
    ['another issuer than Google\'s', { issuer: 'https://login.acme.example.com' }, 'issuer'],
    ['no Workspace domain (the `hd` of every sign-in must be one)', { allowedDomains: [] }, 'allowedDomains'],
    ['private_key_jwt (Google takes a client secret only)', { credentials: { method: 'private_key_jwt', keys: [{ kid: 'k', publicJwk: {}, privateKey: SECRET, createdAt: new Date() }] } }, 'clientAuthMethod'],
    ['a JIT domain that can never sign in', { jit: { enabled: true, allowedDomains: ['other.example.com'] } }, 'jit'],
  ])('refuses a Google Workspace provider with %s', (_, overrides, field) => {
    expect(expectErr(AgentIdentityProvider.createOidc(google(overrides), ctx), InvalidIdentityProviderDataError).field).toBe(field);
  });

  it('is never edited as a bridge, nor a bridge as an OIDC provider', () => {
    const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
    expect(expectErr(provider.update({ displayName: 'x' }, ctx), InvalidIdentityProviderDataError).field).toBe('kind');
    const bridge = expectOk(AgentIdentityProvider.create({ slug: 'acme-sso', displayName: 'Acme', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` }, ctx));
    expect(expectErr(bridge.updateOidc({ ...oidc(), displayName: 'x' }, ctx), InvalidIdentityProviderDataError).field).toBe('kind');
  });

  describe('updateOidc', () => {
    it('replaces the settings and records the names of the fields that changed, never their values', () => {
      const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
      provider.pullEvents();
      const input = oidc();
      expectOk(provider.updateOidc({ ...input, displayName: 'Acme people', clientId: 'tasuke-2', credentials: { method: 'client_secret_post', secret: 'sealed-other' as SealedSecret }, jit: { enabled: true, allowedDomains: ['acme.example.com'] }, endpoints: { ...ENDPOINTS, tokenEndpoint: `${ISSUER}/oauth/token` } }, ctx));
      const [event] = provider.pullEvents();
      expect([event?.type, event?.payload['fields']]).toEqual([IDENTITY_PROVIDER_UPDATED, ['displayName', 'clientId', 'clientAuthMethod', 'clientSecret', 'jit', 'tokenEndpoint']]);
      expect(provider.audience()).toBe('tasuke-2');
    });

    it('records nothing when nothing changed (the same credentials kept)', () => {
      const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
      provider.pullEvents();
      const { credentials } = provider.oidc() ?? oidc();
      expectOk(provider.updateOidc({ ...oidc(), credentials }, ctx));
      expect(provider.pullEvents()).toEqual([]);
    });

    it('switches between the two client secret methods keeping the secret: only the method changed', () => {
      const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
      provider.pullEvents();
      expectOk(provider.updateOidc({ ...oidc(), credentials: { method: 'client_secret_post', secret: SECRET } }, ctx));
      expect(provider.pullEvents()[0]?.payload['fields']).toEqual(['clientAuthMethod']);
    });

    it('keeps the issuer for ever (§11): another one is 409', () => {
      const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
      expectErr(provider.updateOidc({ ...oidc(), issuer: 'https://login.other.example.com' }, ctx), IdentityProviderIssuerImmutableError);
    });
  });

  // F41: the discovery metadata is read again when stale or after a failure; what changed is recorded like any edit (by the system), and the refresh time always.
  describe('refreshDiscovery (F41)', () => {
    const at = new Date('2026-06-02T12:00:00.000Z');

    it('keeps the time it was discovered at creation, the time of the creation when none is given', () => {
      const provider = expectOk(AgentIdentityProvider.createOidc(oidc({ discoveredAt: new Date('2026-06-01T11:59:00.000Z') }), ctx));
      expect(provider.oidc()?.discoveredAt).toEqual(new Date('2026-06-01T11:59:00.000Z'));
      expect(expectOk(AgentIdentityProvider.createOidc(oidc(), ctx)).oidc()?.discoveredAt).toEqual(ctx.now);
    });

    it('records the refresh time and nothing else when the endpoints did not move', () => {
      const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
      provider.pullEvents();
      expect(expectOk(provider.refreshDiscovery(ENDPOINTS, at, ctx))).toEqual([]);
      expect([provider.oidc()?.discoveredAt, provider.pullEvents()]).toEqual([at, []]);
    });

    it('takes moved endpoints and records an update naming them (never the URLs)', () => {
      const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
      provider.pullEvents();
      const moved = { ...ENDPOINTS, tokenEndpoint: `${ISSUER}/oauth2/token`, jwksUri: `${ISSUER}/oauth2/keys` };
      expect(expectOk(provider.refreshDiscovery(moved, at, ctx))).toEqual(['tokenEndpoint', 'jwksUri']);
      expect(provider.oidc()).toEqual(expect.objectContaining({ tokenEndpoint: `${ISSUER}/oauth2/token`, jwksUri: `${ISSUER}/oauth2/keys`, discoveredAt: at }));
      const events = provider.pullEvents();
      expect(events.map((event) => [event.type, event.payload['fields']])).toEqual([[IDENTITY_PROVIDER_UPDATED, ['tokenEndpoint', 'jwksUri']]]);
      expect(JSON.stringify(events)).not.toContain('oauth2');
    });

    it('refuses endpoints its URL rule refuses, and changes nothing', () => {
      const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
      expect(expectErr(provider.refreshDiscovery({ ...ENDPOINTS, tokenEndpoint: 'http://localhost:4010/token' }, at, ctx), InvalidIdentityProviderDataError).field).toBe('issuer');
      expect(provider.oidc()?.tokenEndpoint).toBe(`${ISSUER}/token`);
    });
  });
});
