import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createIdentityProviderRequestSchema, identityProviderCreatedSchema, identityProviderListSchema, identityProviderSchema, updateIdentityProviderRequestSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000c1';
const BRIDGE = { kind: 'BRIDGE', slug: 'acme-sso', displayName: 'Acme staff', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' } as const;
const OIDC = {
  kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme staff', issuer: 'https://login.acme.example.com', clientId: 'tasuke-staff', clientAuthMethod: 'private_key_jwt',
  redirectUris: ['https://acme.desk.example.com/cb'], jit: { enabled: true, allowedDomains: ['acme.example.com'] },
} as const;
const ROW = { id: ID, slug: 'acme-sso', kind: 'BRIDGE', displayName: 'Acme staff', managedBy: 'TENANT', enabled: true, issuer: BRIDGE.issuer, jwksUri: BRIDGE.jwksUri, ssoUrl: BRIDGE.ssoUrl, createdAt: '2026-06-01T12:00:00.000Z', accountManagementUrl: null } as const;

/** ADR-0046 §11: the agent identity providers of an organization, administered by its TENANT_ADMIN. */
describe('createIdentityProviderRequestSchema', () => {
  it('takes a BRIDGE provider, trimming its display name', () => {
    expect(createIdentityProviderRequestSchema.parse({ ...BRIDGE, displayName: '  Acme staff ' })).toEqual(BRIDGE);
  });

  it.each([
    ['another kind', { ...BRIDGE, kind: 'SAML' }],
    ['a key the API does not take', { ...BRIDGE, requireJti: false }],
    ['the management (only the environment manages a provider of its own)', { ...BRIDGE, managedBy: 'ENVIRONMENT' }],
    ['a client authentication OIDC does not define', { ...OIDC, clientAuthMethod: 'tls_client_auth' }],
    ['no redirect URI in a list of them', { ...OIDC, redirectUris: [] }],
    ['eleven redirect URIs', { ...OIDC, redirectUris: Array.from({ length: 11 }, (_, i) => `https://acme.desk.example.com/cb${i}`) }],
    ['a JIT setting with a key it does not take', { ...OIDC, jit: { enabled: true, allowedDomains: ['acme.example.com'], roles: ['AGENT'] } }],
    ['a slug longer than a slug can be', { ...BRIDGE, slug: 'x'.repeat(33) }],
    ['a blank display name', { ...BRIDGE, displayName: '   ' }],
    ['a display name over 100 characters', { ...BRIDGE, displayName: 'x'.repeat(101) }],
    ['a url over 2048 characters', { ...BRIDGE, jwksUri: `https://x.example.com/${'x'.repeat(2048)}` }],
  ])('refuses %s', (_, input) => {
    expect(createIdentityProviderRequestSchema.safeParse(input).success).toBe(false);
  });

  // ADR-0046 §1: the fields each kind requires are checked by the API, which answers 422 naming the missing or foreign field; the schema is the union of them.
  it('takes an OIDC and a Google Workspace provider, the client secret included (write-only)', () => {
    expect(createIdentityProviderRequestSchema.parse(OIDC)).toEqual(OIDC);
    const google = { kind: 'GOOGLE_WORKSPACE', slug: 'google', displayName: 'Google', clientId: '1.apps.googleusercontent.com', clientSecret: 's', redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: ['acme.example.com'] };
    expect(createIdentityProviderRequestSchema.parse(google)).toEqual(google);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(createIdentityProviderRequestSchema)?.id).toBe('CreateIdentityProviderRequest');
  });
});

describe('updateIdentityProviderRequestSchema', () => {
  it('replaces the editable settings: never the slug or the kind', () => {
    const editable = { displayName: BRIDGE.displayName, issuer: BRIDGE.issuer, jwksUri: BRIDGE.jwksUri, ssoUrl: BRIDGE.ssoUrl };
    expect(updateIdentityProviderRequestSchema.parse(editable)).toEqual(editable);
    expect(updateIdentityProviderRequestSchema.safeParse({ ...editable, slug: 'other' }).success).toBe(false);
    expect(updateIdentityProviderRequestSchema.safeParse({ ...editable, kind: 'OIDC' }).success).toBe(false);
  });

  it('replaces an OIDC provider\'s settings without a secret (the stored one is kept)', () => {
    const settings = { displayName: OIDC.displayName, issuer: OIDC.issuer, clientId: OIDC.clientId, clientAuthMethod: OIDC.clientAuthMethod, redirectUris: OIDC.redirectUris, jit: OIDC.jit };
    expect(updateIdentityProviderRequestSchema.parse(settings)).toEqual(settings);
  });
});

// ADR-0102 §4.3: the account management link, set or cleared with the edit of any kind.
describe('the account management link of a provider', () => {
  it('is taken by the edit, null clearing it, and answered with the provider', () => {
    expect(updateIdentityProviderRequestSchema.parse({ displayName: 'Acme', accountManagementUrl: 'https://account.acme.example.com' })).toMatchObject({ accountManagementUrl: 'https://account.acme.example.com' });
    expect(updateIdentityProviderRequestSchema.parse({ displayName: 'Acme', accountManagementUrl: null })).toMatchObject({ accountManagementUrl: null });
    expect(identityProviderSchema.parse({ ...ROW, accountManagementUrl: 'https://myaccount.google.com' }).accountManagementUrl).toBe('https://myaccount.google.com');
  });
});

describe('identityProviderSchema', () => {
  it('is the configuration of a provider, undeclared keys stripped', () => {
    expect(identityProviderSchema.parse({ ...ROW, tenantId: ID, clientSecret: 'x' })).toEqual(ROW);
    expect(identityProviderSchema.parse({ ...ROW, managedBy: 'ENVIRONMENT', ssoUrl: null })).toMatchObject({ managedBy: 'ENVIRONMENT', ssoUrl: null });
  });

  it('is the configuration of an OIDC provider, never a secret, and takes a kind it does not know yet (an extensible list)', () => {
    const oidc = { ...ROW, kind: 'OIDC', ssoUrl: null, clientId: 'c', clientAuthMethod: 'client_secret_basic', redirectUris: ['https://a.example.com/cb'], allowedDomains: [], jit: { enabled: false, allowedDomains: [] }, authorizationEndpoint: 'https://a.example.com/a', tokenEndpoint: 'https://a.example.com/t' } as const;
    expect(identityProviderSchema.parse({ ...oidc, clientSecret: 'x', privateKey: 'y' })).toEqual(oidc);
    expect(identityProviderSchema.parse({ ...ROW, kind: 'SAML' }).kind).toBe('SAML');
  });

  it('lists them in one page and answers the id of a new one', () => {
    expect(identityProviderListSchema.parse({ items: [ROW] })).toEqual({ items: [ROW] });
    expect(identityProviderCreatedSchema.parse({ id: ID })).toEqual({ id: ID });
  });
});
