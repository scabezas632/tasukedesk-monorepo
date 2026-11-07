import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import { AgentIdentityProvider, GOOGLE_ACCOUNT_MANAGEMENT_URL, isInstallationAccountManagementUrl, MAX_ACCOUNT_MANAGEMENT_URL_LENGTH } from '../agent-identity-provider.js';
import type { CreateOidcProviderInput, EnvironmentProviderInput } from '../agent-identity-provider.js';
import { IdentityProviderManagedByEnvironmentError, InvalidIdentityProviderDataError } from '../identity-provider.errors.js';
import { GOOGLE_ISSUER, NO_JIT } from '../oidc-settings.js';

const ISSUER = 'https://login.acme.example.com';
const ACCOUNT = 'https://account.acme.example.com/security';
const oidc = (overrides: Partial<CreateOidcProviderInput> = {}): CreateOidcProviderInput => ({
  kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme staff', issuer: ISSUER, clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 's' as SealedSecret },
  redirectUris: ['https://acme.desk.example.com/auth/callback'], allowedDomains: [], jit: NO_JIT,
  endpoints: { authorizationEndpoint: `${ISSUER}/a`, tokenEndpoint: `${ISSUER}/t`, jwksUri: `${ISSUER}/k` }, ...overrides,
});
const bridge = { slug: 'acme-sso', displayName: 'Acme', issuer: ISSUER, jwksUri: `${ISSUER}/jwks`, ssoUrl: `${ISSUER}/sso` };
const env = (overrides: Partial<EnvironmentProviderInput> = {}): EnvironmentProviderInput => ({
  slug: 'dev-idp', issuer: 'http://localhost:4010', jwksUri: 'http://localhost:4010/jwks', requireJti: true, maxTokenAgeSeconds: 60, ...overrides,
});

describe('the account management link of a provider (ADR-0102 §4.3)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] },
    });
  });

  it.each([
    ['Google Workspace', oidc({ kind: 'GOOGLE_WORKSPACE', slug: 'google', issuer: GOOGLE_ISSUER, allowedDomains: ['acme.example.com'] })],
    ['Google personal accounts', oidc({ kind: 'GOOGLE', slug: 'google', issuer: GOOGLE_ISSUER })],
  ])('is prefilled for %s', (_, input) => {
    expect(expectOk(AgentIdentityProvider.createOidc(input, ctx)).accountManagementUrl()).toBe(GOOGLE_ACCOUNT_MANAGEMENT_URL);
  });

  it('is absent for OIDC and the bridge until an administrator sets it', () => {
    expect(expectOk(AgentIdentityProvider.createOidc(oidc(), ctx)).accountManagementUrl()).toBeNull();
    expect(expectOk(AgentIdentityProvider.create(bridge, ctx)).accountManagementUrl()).toBeNull();
  });

  it('is set and cleared with the edit of an OIDC provider, recorded as an updated field', () => {
    const provider = expectOk(AgentIdentityProvider.createOidc(oidc(), ctx));
    provider.pullEvents();
    const { displayName, issuer, clientId, credentials, redirectUris, allowedDomains, jit, endpoints } = oidc();
    const edit = { displayName, issuer, clientId, credentials, redirectUris, allowedDomains, jit, endpoints };
    expectOk(provider.updateOidc({ ...edit, accountManagementUrl: `  ${ACCOUNT}  ` }, ctx));
    expect(provider.accountManagementUrl()).toBe(ACCOUNT);
    expect(provider.pullEvents().map((event) => event.payload['fields'])).toEqual([['accountManagementUrl']]);
    expectOk(provider.updateOidc(edit, ctx)); // left out: kept
    expect(provider.pullEvents()).toEqual([]);
    expectOk(provider.updateOidc({ ...edit, accountManagementUrl: null }, ctx));
    expect(provider.accountManagementUrl()).toBeNull();
  });

  it('is set with the edit of a bridge, and a Google one can be replaced', () => {
    const provider = expectOk(AgentIdentityProvider.create(bridge, ctx));
    expectOk(provider.update({ accountManagementUrl: ACCOUNT }, ctx));
    expect(provider.accountManagementUrl()).toBe(ACCOUNT);
    const google = expectOk(AgentIdentityProvider.createOidc(oidc({ kind: 'GOOGLE', slug: 'google', issuer: GOOGLE_ISSUER }), ctx));
    const { displayName, issuer, clientId, credentials, redirectUris, allowedDomains, jit, endpoints } = oidc({ kind: 'GOOGLE', issuer: GOOGLE_ISSUER });
    expectOk(google.updateOidc({ displayName, issuer, clientId, credentials, redirectUris, allowedDomains, jit, endpoints, accountManagementUrl: ACCOUNT }, ctx));
    expect(google.accountManagementUrl()).toBe(ACCOUNT);
  });

  it.each([['http, not https', 'http://account.acme.example.com'], ['not a URL', 'account settings'], ['a private address', 'https://10.0.0.8/account']])('refuses %s', (_, url) => {
    const provider = expectOk(AgentIdentityProvider.create(bridge, ctx));
    expect(expectErr(provider.update({ accountManagementUrl: url }, ctx), InvalidIdentityProviderDataError).field).toBe('accountManagementUrl');
    expect(provider.accountManagementUrl()).toBeNull();
  });

  it('comes from the entry of a provider of the environment, which an administrator cannot edit', () => {
    const provider = expectOk(AgentIdentityProvider.fromEnvironment(env({ accountManagementUrl: ACCOUNT }), ctx));
    expect(provider.accountManagementUrl()).toBe(ACCOUNT);
    expectErr(provider.update({ accountManagementUrl: null }, ctx), IdentityProviderManagedByEnvironmentError);
    provider.pullEvents();
    expect(expectOk(provider.syncFromEnvironment(env(), ctx))).toBe(true); // the entry no longer names it
    expect(provider.accountManagementUrl()).toBeNull();
    expect(provider.pullEvents().map((event) => event.payload['fields'])).toEqual([['accountManagementUrl']]);
  });

  it('refuses an entry of the environment whose link is not https', () => {
    expect(expectErr(AgentIdentityProvider.fromEnvironment(env({ accountManagementUrl: 'http://localhost:4010/account' }), ctx), InvalidIdentityProviderDataError).field).toBe('accountManagementUrl');
  });

  it.each([
    ['credentials', 'https://admin:s3cret@account.acme.example.com/security'],
    ['a user name', 'https://admin@account.acme.example.com/security'],
    ['more than the cap', `https://account.acme.example.com/${'a'.repeat(MAX_ACCOUNT_MANAGEMENT_URL_LENGTH)}`],
  ])('refuses an entry of the environment whose link has %s, the rule the environment schema shares', (_, url) => {
    expect(isInstallationAccountManagementUrl(url)).toBe(false);
    expect(expectErr(AgentIdentityProvider.fromEnvironment(env({ accountManagementUrl: url }), ctx), InvalidIdentityProviderDataError).field).toBe('accountManagementUrl');
  });

  it('takes an intranet page of the installation, and treats a blank link as none', () => {
    expect(isInstallationAccountManagementUrl('https://intranet/account')).toBe(true);
    expect(expectOk(AgentIdentityProvider.fromEnvironment(env({ accountManagementUrl: 'https://intranet/account' }), ctx)).accountManagementUrl()).toBe('https://intranet/account');
    expect(expectOk(AgentIdentityProvider.fromEnvironment(env({ accountManagementUrl: '  ' }), ctx)).accountManagementUrl()).toBeNull();
  });
});
