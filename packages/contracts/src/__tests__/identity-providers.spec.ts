import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createIdentityProviderRequestSchema, identityProviderCreatedSchema, identityProviderListSchema, identityProviderSchema, updateIdentityProviderRequestSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000c1';
const BRIDGE = { kind: 'BRIDGE', slug: 'acme-sso', displayName: 'Acme staff', issuer: 'https://login.acme.example.com', jwksUri: 'https://login.acme.example.com/jwks', ssoUrl: 'https://login.acme.example.com/sso' } as const;
const ROW = { id: ID, slug: 'acme-sso', kind: 'BRIDGE', displayName: 'Acme staff', managedBy: 'TENANT', enabled: true, issuer: BRIDGE.issuer, jwksUri: BRIDGE.jwksUri, ssoUrl: BRIDGE.ssoUrl, createdAt: '2026-06-01T12:00:00.000Z' } as const;

/** ADR-0046 §11: the agent identity providers of an organization, administered by its TENANT_ADMIN. */
describe('createIdentityProviderRequestSchema', () => {
  it('takes a BRIDGE provider, trimming its display name', () => {
    expect(createIdentityProviderRequestSchema.parse({ ...BRIDGE, displayName: '  Acme staff ' })).toEqual(BRIDGE);
  });

  it.each([
    ['another kind', { ...BRIDGE, kind: 'SAML' }],
    ['a key the API does not take (a secret, for one)', { ...BRIDGE, clientSecret: 's3cr3t' }],
    ['the management (only the environment manages a provider of its own)', { ...BRIDGE, managedBy: 'ENVIRONMENT' }],
    ['no sso url', { ...BRIDGE, ssoUrl: undefined }],
    ['a slug longer than a slug can be', { ...BRIDGE, slug: 'x'.repeat(33) }],
    ['a blank display name', { ...BRIDGE, displayName: '   ' }],
    ['a display name over 100 characters', { ...BRIDGE, displayName: 'x'.repeat(101) }],
    ['a url over 2048 characters', { ...BRIDGE, jwksUri: `https://x.example.com/${'x'.repeat(2048)}` }],
  ])('refuses %s', (_, input) => {
    expect(createIdentityProviderRequestSchema.safeParse(input).success).toBe(false);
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
    expect(updateIdentityProviderRequestSchema.safeParse({ ...editable, ssoUrl: undefined }).success).toBe(false);
  });
});

describe('identityProviderSchema', () => {
  it('is the configuration of a provider, undeclared keys stripped', () => {
    expect(identityProviderSchema.parse({ ...ROW, tenantId: ID, clientSecret: 'x' })).toEqual(ROW);
    expect(identityProviderSchema.parse({ ...ROW, managedBy: 'ENVIRONMENT', ssoUrl: null })).toMatchObject({ managedBy: 'ENVIRONMENT', ssoUrl: null });
  });

  it('lists them in one page and answers the id of a new one', () => {
    expect(identityProviderListSchema.parse({ items: [ROW] })).toEqual({ items: [ROW] });
    expect(identityProviderCreatedSchema.parse({ id: ID })).toEqual({ id: ID });
  });
});
