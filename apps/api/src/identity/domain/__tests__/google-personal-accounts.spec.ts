import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { AgentIdentityProvider } from '../agent-identity-provider.js';
import type { CreateOidcProviderInput, EnvironmentOidcInput } from '../agent-identity-provider.js';
import { InvalidIdentityProviderDataError } from '../identity-provider.errors.js';
import { GOOGLE_ISSUER, NO_JIT, PUBLIC_EMAIL_DOMAINS } from '../oidc-settings.js';

const GOOGLE_ENDPOINTS = { authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', tokenEndpoint: 'https://oauth2.googleapis.com/token', jwksUri: 'https://www.googleapis.com/oauth2/v3/certs' };
const input = (overrides: Partial<CreateOidcProviderInput> = {}): CreateOidcProviderInput => ({
  kind: 'GOOGLE', slug: 'google', displayName: 'Google', issuer: GOOGLE_ISSUER, clientId: '1.apps.googleusercontent.com', credentials: { method: 'client_secret_basic', secret: 's' as SealedSecret },
  redirectUris: ['https://solo.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT, endpoints: GOOGLE_ENDPOINTS, ...overrides,
});

/**
 * F52, ADR-0047: personal Google accounts (`@gmail.com`) through the kind GOOGLE, apart from GOOGLE_WORKSPACE: Google's issuer, no `hd` restriction, a client secret. The
 * generic OIDC kind no longer takes Google's issuer, so `hd` cannot be bypassed; and JIT never provisions by a public consumer e-mail domain, whatever the kind.
 */
describe('personal Google accounts and public e-mail domains (F52, ADR-0047)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });

  it('creates a GOOGLE provider on Google\'s issuer with no domain restriction, its audience the client id', () => {
    const provider = expectOk(AgentIdentityProvider.createOidc(input(), ctx));
    expect([provider.kind, provider.audience(), provider.oidc()?.issuer, provider.oidc()?.allowedDomains]).toEqual(['GOOGLE', '1.apps.googleusercontent.com', GOOGLE_ISSUER, []]);
  });

  it.each<[string, Partial<CreateOidcProviderInput>, string]>([
    ['another issuer', { issuer: 'https://login.acme.example.com' }, 'issuer'],
    ['a Workspace domain restriction (that is GOOGLE_WORKSPACE)', { allowedDomains: ['acme.example.com'] }, 'allowedDomains'],
    ['private_key_jwt (Google takes a client secret only)', { credentials: { method: 'private_key_jwt', keys: [] } }, 'clientAuthMethod'],
  ])('refuses a GOOGLE provider with %s', (_, overrides, field) => {
    expect(expectErr(AgentIdentityProvider.createOidc(input(overrides), ctx), InvalidIdentityProviderDataError).field).toBe(field);
  });

  it.each(['https://accounts.google.com', 'accounts.google.com', 'https://accounts.google.com/', ' https://ACCOUNTS.google.com '])('refuses Google\'s issuer (%j) on a generic OIDC provider, pointing to the Google kinds', (issuer) => {
    const error = expectErr(AgentIdentityProvider.createOidc(input({ kind: 'OIDC', slug: 'sneaky', issuer, endpoints: GOOGLE_ENDPOINTS }), ctx), InvalidIdentityProviderDataError);
    expect([error.field, error.message]).toEqual(['issuer', expect.stringMatching(/GOOGLE.*GOOGLE_WORKSPACE/)]);
  });

  it('refuses Google\'s issuer on an OIDC entry of the environment too', () => {
    const entry: EnvironmentOidcInput = { ...input({ kind: 'OIDC' }), kind: 'OIDC', slug: 'sneaky', displayName: 'Sneaky' };
    expect(expectErr(AgentIdentityProvider.fromEnvironmentOidc(entry, ctx), InvalidIdentityProviderDataError).field).toBe('issuer');
  });

  it('keeps a named list of public consumer e-mail domains', () => {
    expect(PUBLIC_EMAIL_DOMAINS).toEqual(expect.arrayContaining(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'proton.me', 'protonmail.com']));
  });

  // F60: anybody can open a personal Google account on a corporate address, and it keeps `email_verified` after they leave: its domain proves no membership.
  it('refuses JIT on a GOOGLE provider at all, even for a corporate domain, from the API and from the environment', () => {
    const jit = { enabled: true, allowedDomains: ['acme.example.com'] };
    const error = expectErr(AgentIdentityProvider.createOidc(input({ jit }), ctx), InvalidIdentityProviderDataError);
    expect([error.field, error.message]).toEqual(['jit', expect.stringMatching(/GOOGLE/)]);
    const entry: EnvironmentOidcInput = { ...input({ jit }), kind: 'GOOGLE', slug: 'google', displayName: 'Google' };
    expect(expectErr(AgentIdentityProvider.fromEnvironmentOidc(entry, ctx), InvalidIdentityProviderDataError).field).toBe('jit');
    const provider = expectOk(AgentIdentityProvider.createOidc(input(), ctx));
    expect(expectErr(provider.updateOidc({ ...input({ jit }), displayName: 'Google' }, ctx), InvalidIdentityProviderDataError).field).toBe('jit');
  });

  it.each<[string, Partial<CreateOidcProviderInput>]>([
    ['OIDC', { kind: 'OIDC', issuer: 'https://login.acme.example.com', endpoints: { authorizationEndpoint: 'https://login.acme.example.com/a', tokenEndpoint: 'https://login.acme.example.com/t', jwksUri: 'https://login.acme.example.com/k' } }],
  ])('refuses JIT by a public e-mail domain on %s: such people enter only when an admin links them', (_, overrides) => {
    for (const domain of ['gmail.com', 'GMAIL.com', 'outlook.com', 'proton.me']) {
      expect(expectErr(AgentIdentityProvider.createOidc(input({ ...overrides, jit: { enabled: true, allowedDomains: ['acme.example.com', domain] } }), ctx), InvalidIdentityProviderDataError).field).toBe('jit');
    }
    expectOk(AgentIdentityProvider.createOidc(input({ ...overrides, jit: { enabled: true, allowedDomains: ['acme.example.com'] } }), ctx));
  });

  it('refuses JIT by a public e-mail domain on GOOGLE_WORKSPACE too', () => {
    const workspace = input({ kind: 'GOOGLE_WORKSPACE', allowedDomains: ['acme.example.com', 'gmail.com'], jit: { enabled: true, allowedDomains: ['gmail.com'] } });
    expect(expectErr(AgentIdentityProvider.createOidc(workspace, ctx), InvalidIdentityProviderDataError).field).toBe('jit');
  });
});
