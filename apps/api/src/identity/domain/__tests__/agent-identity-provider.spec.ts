import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { AgentIdentityProvider, BRIDGE_AUDIENCE, BRIDGE_MAX_TOKEN_AGE_SECONDS, isGoogleKind, isOidcKind, ProviderKind } from '../agent-identity-provider.js';
import type { CreateBridgeProviderInput, EnvironmentProviderInput } from '../agent-identity-provider.js';
import { IdentityProviderIssuerImmutableError, IdentityProviderManagedByEnvironmentError, IdentityProviderNotFoundError, IdentityProviderSlugTakenError, InvalidIdentityProviderDataError } from '../identity-provider.errors.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';

const bridge = (overrides: Partial<CreateBridgeProviderInput> = {}): CreateBridgeProviderInput => ({
  slug: 'acme-sso',
  displayName: '  Acme staff  ',
  issuer: 'https://login.acme.example.com',
  jwksUri: 'https://login.acme.example.com/jwks.json',
  ssoUrl: 'https://login.acme.example.com/tasuke/sso',
  ...overrides,
});

const env = (overrides: Partial<EnvironmentProviderInput> = {}): EnvironmentProviderInput => ({
  slug: 'dev-idp',
  issuer: 'http://localhost:4010',
  jwksUri: 'http://localhost:4010/.well-known/jwks.json',
  requireJti: true,
  maxTokenAgeSeconds: 60,
  ...overrides,
});

// F62: one source for the families of the kinds, asked by the domain, the store and the installation's configuration.
describe('the kinds of a provider (ADR-0046 §1, ADR-0047)', () => {
  it('says which kinds are OIDC, and refuses anything else', () => {
    expect(Object.values(ProviderKind).filter(isOidcKind)).toEqual(['OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE']);
    for (const other of [undefined, null, 'oidc', 'toString', 'constructor', 42]) expect(isOidcKind(other)).toBe(false);
  });

  it('says which kinds are on Google\'s issuer', () => {
    expect(Object.values(ProviderKind).filter(isGoogleKind)).toEqual(['GOOGLE_WORKSPACE', 'GOOGLE']);
  });
});

describe('AgentIdentityProvider (ADR-0046)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN, tenantAdmin: true, memberships: [], teamIds: [] },
    });
  });

  describe('a BRIDGE provider an organization creates', () => {
    it('is enabled, managed by the tenant, with the fixed token rules of its kind (§5) and the staff audience', () => {
      const provider = expectOk(AgentIdentityProvider.create(bridge(), ctx));
      expect(provider.toSnapshot()).toMatchObject({
        slug: 'acme-sso',
        displayName: 'Acme staff',
        managedBy: 'TENANT',
        enabled: true,
        deletedAt: null,
        settings: { kind: 'BRIDGE', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks.json', ssoUrl: 'https://login.acme.example.com/tasuke/sso', requireJti: true, maxTokenAgeSeconds: BRIDGE_MAX_TOKEN_AGE_SECONDS },
      });
      expect(provider.audience()).toBe(BRIDGE_AUDIENCE);
      expect(provider.pullEvents().map((event) => [event.type, event.payload])).toEqual([
        ['identity.identity-provider-created', { providerId: provider.id, slug: 'acme-sso', kind: 'BRIDGE', managedBy: 'TENANT' }],
      ]);
    });

    it.each<[string, Partial<CreateBridgeProviderInput>, string]>([
      ['a slug that is not one', { slug: 'Acme SSO' }, 'slug'],
      ['a blank display name', { displayName: '   ' }, 'displayName'],
      ['a display name over 100 characters', { displayName: 'x'.repeat(101) }, 'displayName'],
      ['an http issuer', { issuer: 'http://login.acme.example.com' }, 'issuer'],
      ['an issuer on loopback', { issuer: 'https://127.0.0.1' }, 'issuer'],
      ['a key set on loopback http', { jwksUri: 'http://localhost:4010/jwks' }, 'jwksUri'],
      ['a key set on a private address', { jwksUri: 'https://10.0.0.8/jwks' }, 'jwksUri'],
      ['a key set on an internal name', { jwksUri: 'https://idp.internal/jwks' }, 'jwksUri'],
      ['an sso url that is not https', { ssoUrl: 'http://login.acme.example.com/sso' }, 'ssoUrl'],
    ])('refuses %s, naming the field only', (_, overrides, field) => {
      const error = expectErr(AgentIdentityProvider.create(bridge(overrides), ctx), InvalidIdentityProviderDataError);
      expect(error.field).toBe(field);
      expect(error.message).not.toContain('acme');
    });

    it('keeps the issuer exactly as typed (it is compared with `iss`) and normalizes the urls it fetches or redirects to', () => {
      const provider = expectOk(AgentIdentityProvider.create(bridge({ issuer: ' https://login.acme.example.com ', jwksUri: 'https://LOGIN.acme.example.com/jwks.json' }), ctx));
      expect(provider.toSnapshot().settings).toMatchObject({ issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks.json' });
    });

    it('is edited, disabled, enabled and deleted by its organization, each change once and audited', () => {
      const provider = expectOk(AgentIdentityProvider.create(bridge(), ctx));
      provider.pullEvents();
      expectOk(provider.update({ displayName: 'Acme', jwksUri: 'https://keys.acme.example.com/jwks.json' }, ctx));
      expectOk(provider.update({ displayName: 'Acme' }, ctx)); // nothing changes: nothing is recorded
      expectOk(provider.disable(ctx));
      expectOk(provider.disable(ctx));
      expectOk(provider.enable(ctx));
      expectOk(provider.delete(ctx));
      expectOk(provider.delete(ctx));
      expect(provider.pullEvents().map((event) => [event.type, event.payload])).toEqual([
        ['identity.identity-provider-updated', { providerId: provider.id, slug: 'acme-sso', fields: ['displayName', 'jwksUri'] }],
        ['identity.identity-provider-disabled', { providerId: provider.id, slug: 'acme-sso' }],
        ['identity.identity-provider-enabled', { providerId: provider.id, slug: 'acme-sso' }],
        ['identity.identity-provider-deleted', { providerId: provider.id, slug: 'acme-sso' }],
      ]);
      expect(provider.toSnapshot()).toMatchObject({ enabled: false, deletedAt: ctx.now });
      expect(provider.isUsable()).toBe(false);
    });

    it('refuses an edit with a field that breaks the rules, and changes nothing', () => {
      const provider = expectOk(AgentIdentityProvider.create(bridge(), ctx));
      expect(expectErr(provider.update({ displayName: 'Acme', ssoUrl: 'javascript:alert(1)' }, ctx), InvalidIdentityProviderDataError).field).toBe('ssoUrl');
      expect(provider.toSnapshot().displayName).toBe('Acme staff');
    });

    // ADR-0046 §11: the identities linked through a provider were vouched for by ITS issuer; another issuer is another provider.
    it('keeps its issuer for ever: an edit that changes it is refused and changes nothing, the same issuer passes', () => {
      const provider = expectOk(AgentIdentityProvider.create(bridge(), ctx));
      provider.pullEvents();
      expectErr(provider.update({ displayName: 'Acme', issuer: 'https://other.example.com' }, ctx), IdentityProviderIssuerImmutableError);
      expect(provider.toSnapshot()).toMatchObject({ displayName: 'Acme staff', settings: { issuer: 'https://login.acme.example.com' } });
      expectOk(provider.update({ displayName: 'Acme', issuer: ' https://login.acme.example.com ' }, ctx));
      expect(provider.pullEvents().map((event) => event.payload['fields'])).toEqual([['displayName']]);
    });

    // F35: the issuer given in an edit goes through the rule of creation first. Any spelling creation stores the same way is the same issuer (a no-op); what creation
    // would refuse is invalid data, not an attempt to change the issuer.
    it.each([
      ['surrounding spaces', ' https://login.acme.example.com '],
      ['tabs and line breaks around it', '\thttps://login.acme.example.com\n'],
    ])('treats an issuer with %s as the same one: nothing changes, nothing is recorded', (_, issuer) => {
      const provider = expectOk(AgentIdentityProvider.create(bridge(), ctx));
      provider.pullEvents();
      expectOk(provider.update({ issuer }, ctx));
      expect(provider.pullEvents()).toEqual([]);
    });

    it.each([
      ['a number', 42],
      ['null', null],
      ['an object', { href: 'https://login.acme.example.com' }],
      ['an empty text', '  '],
      ['a text that is not a url', 'login.acme'],
      ['an http issuer', 'http://login.acme.example.com'],
      ['an issuer longer than 255 characters', `https://login.acme.example.com/${'a'.repeat(240)}`],
    ])('refuses %s as an issuer with invalid data on the issuer, not as a change of it, and changes nothing', (_, issuer) => {
      const provider = expectOk(AgentIdentityProvider.create(bridge(), ctx));
      provider.pullEvents();
      expect(expectErr(provider.update({ displayName: 'Acme', issuer: issuer as unknown as string }, ctx), InvalidIdentityProviderDataError).field).toBe('issuer');
      expect(provider.toSnapshot()).toMatchObject({ displayName: 'Acme staff', settings: { issuer: 'https://login.acme.example.com' } });
      expect(provider.pullEvents()).toEqual([]);
    });

    it('cannot be changed once deleted: it is gone for everybody', () => {
      const provider = expectOk(AgentIdentityProvider.create(bridge(), ctx));
      expectOk(provider.delete(ctx));
      expectErr(provider.enable(ctx), IdentityProviderNotFoundError);
      expectErr(provider.update({ displayName: 'Again' }, ctx), IdentityProviderNotFoundError);
      expectErr(provider.disable(ctx), IdentityProviderNotFoundError);
    });
  });

  describe('a provider of the environment (single mode, §10)', () => {
    it('keeps the url rule and the token rules of the installation, is enabled and named by its slug, with no sso url', () => {
      const provider = expectOk(AgentIdentityProvider.fromEnvironment(env({ requireJti: false, maxTokenAgeSeconds: 3600 }), ctx));
      expect(provider.toSnapshot()).toMatchObject({
        slug: 'dev-idp',
        displayName: 'dev-idp',
        managedBy: 'ENVIRONMENT',
        enabled: true,
        settings: { kind: 'BRIDGE', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/.well-known/jwks.json', ssoUrl: null, requireJti: false, maxTokenAgeSeconds: 3600 },
      });
    });

    // F77: the entry may name what the login page shows and where the button sends the browser; without them, the slug and no sso url, as before.
    it('takes the display name and the sso url of its entry, and follows them when they change', () => {
      const provider = expectOk(AgentIdentityProvider.fromEnvironment(env({ displayName: ' Desarrollo ', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }), ctx));
      expect(provider.toSnapshot()).toMatchObject({ displayName: 'Desarrollo', settings: { kind: 'BRIDGE', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' } });
      provider.pullEvents();
      expect(expectOk(provider.syncFromEnvironment(env({ displayName: 'Desarrollo', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }), ctx))).toBe(false);
      expect(expectOk(provider.syncFromEnvironment(env({ displayName: 'Dev', ssoUrl: 'https://sso.acme.example.com/go' }), ctx))).toBe(true);
      expect(provider.toSnapshot()).toMatchObject({ displayName: 'Dev', settings: { ssoUrl: 'https://sso.acme.example.com/go' } });
      expect(expectOk(provider.syncFromEnvironment(env(), ctx))).toBe(true);
      expect(provider.toSnapshot()).toMatchObject({ displayName: 'dev-idp', settings: { ssoUrl: null } });
      expect(provider.pullEvents().map((event) => event.payload)).toEqual([
        expect.objectContaining({ fields: ['displayName', 'ssoUrl'] }),
        expect.objectContaining({ fields: ['displayName', 'ssoUrl'] }),
      ]);
    });

    // F78: the sso url alone is a change of the entry: applied at the next boot and named in the update event.
    it.each([
      ['added', undefined, 'http://127.0.0.1:4010/tasuke/sso', 'http://127.0.0.1:4010/tasuke/sso'],
      ['changed', 'http://127.0.0.1:4010/tasuke/sso', 'https://sso.acme.example.com/go', 'https://sso.acme.example.com/go'],
      ['removed', 'http://127.0.0.1:4010/tasuke/sso', undefined, null],
    ])('follows an sso url %s alone, naming only it', (_, before, after, stored) => {
      const provider = expectOk(AgentIdentityProvider.fromEnvironment(env({ displayName: 'Desarrollo', ssoUrl: before }), ctx));
      provider.pullEvents();
      expect(expectOk(provider.syncFromEnvironment(env({ displayName: 'Desarrollo', ssoUrl: after }), ctx))).toBe(true);
      expect(provider.toSnapshot()).toMatchObject({ displayName: 'Desarrollo', settings: { ssoUrl: stored } });
      expect(provider.pullEvents().map((event) => [event.type, event.payload])).toEqual([['identity.identity-provider-updated', expect.objectContaining({ fields: ['ssoUrl'] })]]);
    });

    it('refuses a display name or an sso url its entry could not have had', () => {
      expect(expectErr(AgentIdentityProvider.fromEnvironment(env({ displayName: ' ' }), ctx), InvalidIdentityProviderDataError).field).toBe('displayName');
      expect(expectErr(AgentIdentityProvider.fromEnvironment(env({ displayName: 'x'.repeat(101) }), ctx), InvalidIdentityProviderDataError).field).toBe('displayName');
      expect(expectErr(AgentIdentityProvider.fromEnvironment(env({ ssoUrl: 'http://sso.acme.example.com/go' }), ctx), InvalidIdentityProviderDataError).field).toBe('ssoUrl');
      const provider = expectOk(AgentIdentityProvider.fromEnvironment(env(), ctx));
      expect(expectErr(provider.syncFromEnvironment(env({ ssoUrl: 'ftp://localhost/sso' }), ctx), InvalidIdentityProviderDataError).field).toBe('ssoUrl');
    });

    it('is read-only for the organization', () => {
      const provider = expectOk(AgentIdentityProvider.fromEnvironment(env(), ctx));
      expectErr(provider.update({ displayName: 'Mine' }, ctx), IdentityProviderManagedByEnvironmentError);
      expectErr(provider.disable(ctx), IdentityProviderManagedByEnvironmentError);
      expectErr(provider.enable(ctx), IdentityProviderManagedByEnvironmentError);
      expectErr(provider.delete(ctx), IdentityProviderManagedByEnvironmentError);
    });

    it('follows the environment: a changed entry updates it, a removed one disables it, and it comes back when the entry does', () => {
      const provider = expectOk(AgentIdentityProvider.fromEnvironment(env(), ctx));
      provider.pullEvents();
      expect(expectOk(provider.syncFromEnvironment(env(), ctx))).toBe(false);
      expect(expectOk(provider.syncFromEnvironment(env({ jwksUri: 'http://localhost:4010/keys' }), ctx))).toBe(true);
      expect(provider.retireFromEnvironment(ctx)).toBe(true);
      expect(provider.retireFromEnvironment(ctx)).toBe(false);
      expect(expectOk(provider.syncFromEnvironment(env({ jwksUri: 'http://localhost:4010/keys' }), ctx))).toBe(true);
      expect(provider.pullEvents().map((event) => event.type)).toEqual([
        'identity.identity-provider-updated',
        'identity.identity-provider-disabled',
        'identity.identity-provider-enabled',
      ]);
    });

    it('refuses an entry the environment schema would not have let through', () => {
      expect(expectErr(AgentIdentityProvider.fromEnvironment(env({ jwksUri: 'ftp://localhost/jwks' }), ctx), InvalidIdentityProviderDataError).field).toBe('jwksUri');
      expect(expectErr(AgentIdentityProvider.fromEnvironment(env({ maxTokenAgeSeconds: 0 }), ctx), InvalidIdentityProviderDataError).field).toBe('maxTokenAgeSeconds');
    });

    it('is never synchronized over a provider the organization manages', () => {
      const provider = expectOk(AgentIdentityProvider.create(bridge(), ctx));
      expectErr(provider.syncFromEnvironment(env({ slug: 'acme-sso' }), ctx), IdentityProviderSlugTakenError);
      expect(provider.retireFromEnvironment(ctx)).toBe(false);
    });
  });
});
