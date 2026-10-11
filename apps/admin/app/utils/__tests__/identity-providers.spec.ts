import { describe, expect, it } from 'vitest';
import type { IdentityProvider } from '@tasuke/sdk';
import { authMethodsOf, certificateState, draftOf, fieldsOf, providerRequest, providerRows } from '../identity-providers';

const NOW = Date.parse('2026-10-10T12:00:00.000Z');
const day = 86_400_000;
const at = (offsetDays: number): string => new Date(NOW + offsetDays * day).toISOString();

const provider = (overrides: Partial<IdentityProvider>): IdentityProvider => ({
  id: 'p1',
  slug: 'entra',
  kind: 'OIDC',
  displayName: 'Entra ID',
  managedBy: 'TENANT',
  enabled: true,
  issuer: 'https://login.example.com/v2.0',
  jwksUri: 'https://login.example.com/keys',
  ssoUrl: null,
  createdAt: at(-100),
  ...overrides,
});

describe('the fields of each kind (ADR-0046 §1, ADR-0047)', () => {
  it('asks a bridge for its issuer, key set and sign-in address only', () => {
    expect(fieldsOf('BRIDGE')).toEqual(['issuer', 'jwksUri', 'ssoUrl']);
  });

  it('asks a generic OIDC provider for its issuer, client, return addresses, optional domains and JIT', () => {
    expect(fieldsOf('OIDC')).toEqual(['issuer', 'clientId', 'clientAuthMethod', 'clientSecret', 'redirectUris', 'allowedDomains', 'jit']);
  });

  it('never asks a Google kind for an issuer: it is always Google', () => {
    expect(fieldsOf('GOOGLE_WORKSPACE')).not.toContain('issuer');
    expect(fieldsOf('GOOGLE')).not.toContain('issuer');
  });

  it('offers no domains and no JIT for personal Google accounts (ADR-0047)', () => {
    expect(fieldsOf('GOOGLE')).toEqual(['clientId', 'clientAuthMethod', 'clientSecret', 'redirectUris']);
  });

  it('offers private_key_jwt only where the provider can take it (not Google)', () => {
    expect(authMethodsOf('OIDC')).toEqual(['client_secret_basic', 'client_secret_post', 'private_key_jwt']);
    expect(authMethodsOf('GOOGLE_WORKSPACE')).toEqual(['client_secret_basic', 'client_secret_post']);
    expect(authMethodsOf('GOOGLE')).toEqual(['client_secret_basic', 'client_secret_post']);
  });
});

describe('the draft of the form', () => {
  it('starts empty for a new provider of a kind, JIT off and the secret methods first', () => {
    expect(draftOf(undefined, 'GOOGLE_WORKSPACE')).toMatchObject({ kind: 'GOOGLE_WORKSPACE', slug: '', clientAuthMethod: 'client_secret_basic', clientSecret: '', jitEnabled: false, redirectUris: '' });
  });

  it('fills an edit from the provider, one address or domain per line, and never a secret', () => {
    const draft = draftOf(
      provider({ clientId: 'tasuke', clientAuthMethod: 'client_secret_post', redirectUris: ['https://a.example.com/cb', 'https://b.example.com/cb'], allowedDomains: ['example.com'], jit: { enabled: true, allowedDomains: ['example.com', 'example.org'] } }),
    );
    expect(draft).toMatchObject({ kind: 'OIDC', slug: 'entra', displayName: 'Entra ID', clientId: 'tasuke', clientAuthMethod: 'client_secret_post', clientSecret: '', redirectUris: 'https://a.example.com/cb\nhttps://b.example.com/cb', allowedDomains: 'example.com', jitEnabled: true, jitDomains: 'example.com\nexample.org' });
  });
});

describe('the request a form makes', () => {
  const oidc = { ...draftOf(undefined, 'OIDC'), slug: 'entra', displayName: ' Entra ID ', issuer: 'https://login.example.com/v2.0', clientId: 'tasuke', clientSecret: 's3cret', redirectUris: ' https://desk.example.com/auth/oidc/callback \n\n' };

  it('creates an OIDC provider with only its fields, trimmed, the secret included', () => {
    expect(providerRequest(oidc, 'create')).toEqual({
      ok: true,
      value: { kind: 'OIDC', slug: 'entra', displayName: 'Entra ID', issuer: 'https://login.example.com/v2.0', clientId: 'tasuke', clientAuthMethod: 'client_secret_basic', clientSecret: 's3cret', redirectUris: ['https://desk.example.com/auth/oidc/callback'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] } },
    });
  });

  it('creates a bridge with its three addresses and nothing of a client', () => {
    const bridge = { ...draftOf(undefined, 'BRIDGE'), slug: 'backoffice', displayName: 'Backoffice', issuer: 'https://app.example.com', jwksUri: 'https://app.example.com/jwks', ssoUrl: 'https://app.example.com/sso', clientId: 'ignored' };
    expect(providerRequest(bridge, 'create')).toEqual({ ok: true, value: { kind: 'BRIDGE', slug: 'backoffice', displayName: 'Backoffice', issuer: 'https://app.example.com', jwksUri: 'https://app.example.com/jwks', ssoUrl: 'https://app.example.com/sso' } });
  });

  it('keeps the stored secret on an edit when the field is left empty, and sends the issuer as it is (it does not change; the API checks it)', () => {
    const result = providerRequest({ ...oidc, clientSecret: '', storedClientAuthMethod: 'client_secret_basic' }, 'edit');
    expect(result.ok && result.value).toEqual({ displayName: 'Entra ID', issuer: 'https://login.example.com/v2.0', clientId: 'tasuke', clientAuthMethod: 'client_secret_basic', redirectUris: ['https://desk.example.com/auth/oidc/callback'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] } });
  });

  it('edits a bridge with its issuer and its two addresses, as the API requires', () => {
    const bridge = { ...draftOf(undefined, 'BRIDGE'), slug: 'backoffice', displayName: 'Backoffice 2', issuer: 'https://app.example.com', jwksUri: 'https://app.example.com/jwks', ssoUrl: 'https://app.example.com/sso' };
    expect(providerRequest(bridge, 'edit')).toEqual({ ok: true, value: { displayName: 'Backoffice 2', issuer: 'https://app.example.com', jwksUri: 'https://app.example.com/jwks', ssoUrl: 'https://app.example.com/sso' } });
  });

  it('asks for a secret on an edit that moves from private_key_jwt to a secret: there is no stored one to keep', () => {
    const stored = draftOf(provider({ clientId: 'tasuke', clientAuthMethod: 'private_key_jwt', redirectUris: ['https://desk.example.com/auth/oidc/callback'] }));
    expect(providerRequest({ ...stored, clientAuthMethod: 'client_secret_post' }, 'edit')).toEqual({ ok: false, field: 'clientSecret' });
    const typed = providerRequest({ ...stored, clientAuthMethod: 'client_secret_post', clientSecret: 's3cret' }, 'edit');
    expect(typed.ok && typed.value).toMatchObject({ clientAuthMethod: 'client_secret_post', clientSecret: 's3cret' });
  });

  it('keeps the stored secret on an edit between the two secret methods', () => {
    const stored = draftOf(provider({ clientId: 'tasuke', clientAuthMethod: 'client_secret_basic', redirectUris: ['https://desk.example.com/auth/oidc/callback'] }));
    const result = providerRequest({ ...stored, clientAuthMethod: 'client_secret_post' }, 'edit');
    expect(result.ok, 'the request is built, not refused').toBe(true);
    expect(result.ok && 'clientSecret' in result.value).toBe(false);
  });

  it('replaces the secret on an edit when a new one is typed', () => {
    const result = providerRequest({ ...oidc, clientSecret: 'n3w' }, 'edit');
    expect(result.ok && result.value).toMatchObject({ clientSecret: 'n3w' });
  });

  it('sends no secret for private_key_jwt: Tasuke signs with its own key', () => {
    const result = providerRequest({ ...oidc, clientAuthMethod: 'private_key_jwt' }, 'create');
    expect(result.ok, 'the request is built, not refused').toBe(true);
    expect(result.ok && 'clientSecret' in result.value).toBe(false);
  });

  it('sends JIT with its domains, and nothing of JIT for personal Google accounts', () => {
    const jit = providerRequest({ ...oidc, jitEnabled: true, jitDomains: 'example.com\n example.org ' }, 'create');
    expect(jit.ok && jit.value.jit).toEqual({ enabled: true, allowedDomains: ['example.com', 'example.org'] });
    const google = providerRequest({ ...draftOf(undefined, 'GOOGLE'), slug: 'gmail', displayName: 'Gmail', clientId: 'c', clientSecret: 's', redirectUris: 'https://desk.example.com/auth/oidc/callback', jitEnabled: true }, 'create');
    expect(google).toEqual({ ok: true, value: { kind: 'GOOGLE', slug: 'gmail', displayName: 'Gmail', clientId: 'c', clientAuthMethod: 'client_secret_basic', clientSecret: 's', redirectUris: ['https://desk.example.com/auth/oidc/callback'] } });
  });

  it.each([
    ['displayName', { displayName: '   ' }],
    ['displayName', { displayName: 'x'.repeat(101) }],
    ['slug', { slug: 'Entra ID' }],
    ['issuer', { issuer: '' }],
    ['clientId', { clientId: '' }],
    ['clientSecret', { clientSecret: '' }],
    ['redirectUris', { redirectUris: '\n ' }],
    ['redirectUris', { redirectUris: Array.from({ length: 11 }, (_, i) => `https://d${String(i)}.example.com/cb`).join('\n') }],
  ] as const)('points at %s when it is missing or out of bounds', (field, change) => {
    expect(providerRequest({ ...oidc, ...change }, 'create')).toEqual({ ok: false, field });
  });

  it('asks a Workspace provider for at least one domain (hd)', () => {
    const workspace = { ...draftOf(undefined, 'GOOGLE_WORKSPACE'), slug: 'ws', displayName: 'Workspace', clientId: 'c', clientSecret: 's', redirectUris: 'https://desk.example.com/auth/oidc/callback' };
    expect(providerRequest(workspace, 'create')).toEqual({ ok: false, field: 'allowedDomains' });
  });
});

describe('certificateState: the certificate of a client key (730 days, docs/09)', () => {
  it.each([
    ['none', undefined],
    ['ok', at(31)],
    ['expiring', at(30)],
    ['expiring', at(1)],
    ['expired', at(0)],
    ['expired', at(-3)],
  ] as const)('is %s when it expires at %s', (state, expiresAt) => {
    expect(certificateState(expiresAt, NOW)).toBe(state);
  });
});

describe('providerRows', () => {
  it('says whether each one is the environment’s, its JIT, and warns when the certificate of the key that signs expires within 30 days', () => {
    const rows = providerRows(
      [
        provider({ id: 'env', managedBy: 'ENVIRONMENT', kind: 'BRIDGE', slug: 'dev-idp', displayName: 'Dev' }),
        provider({ id: 'jit', jit: { enabled: true, allowedDomains: ['example.com'] } }),
        provider({ id: 'old', clientAuthMethod: 'private_key_jwt', clientKeys: [{ kid: 'a', createdAt: at(-700), certificateExpiresAt: at(30), signing: true, signsFrom: at(-700) }, { kid: 'b', createdAt: at(-1), certificateExpiresAt: at(729), signing: false, signsFrom: at(0) }] }),
        provider({ id: 'due', clientAuthMethod: 'private_key_jwt', clientKeys: [{ kid: 'c', createdAt: at(-710), certificateExpiresAt: at(20), signing: true, signsFrom: at(-710) }] }),
        provider({ id: 'fine', clientAuthMethod: 'private_key_jwt', clientKeys: [{ kid: 'd', createdAt: at(-1), certificateExpiresAt: at(10), signing: false, signsFrom: at(0) }, { kid: 'e', createdAt: at(-300), certificateExpiresAt: at(400), signing: true, signsFrom: at(-300) }] }),
        provider({ id: 'none-signs', clientAuthMethod: 'private_key_jwt', clientKeys: [{ kid: 'f', createdAt: at(-1), certificateExpiresAt: at(10), signing: false, signsFrom: at(0) }] }),
      ],
      NOW,
    );
    expect(rows.map((row) => [row.id, row.managedByEnvironment, row.jit, row.certificate])).toEqual([
      ['env', true, 'none', 'none'],
      ['jit', false, 'on', 'none'],
      ['old', false, 'off', 'expiring'],
      ['due', false, 'off', 'expiring'],
      ['fine', false, 'off', 'ok'],
      ['none-signs', false, 'off', 'none'],
    ]);
  });
});
