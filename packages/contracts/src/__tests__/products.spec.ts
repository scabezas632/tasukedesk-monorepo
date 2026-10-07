import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { configureCustomerIdentityRequestSchema, createProductRequestSchema, listProductsQuerySchema, productCreatedSchema, productListSchema, productSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';

const aProduct = { id: ID, name: 'Billing', prefix: 'BIL', active: true, customerIdentity: { issuer: 'https://login.billing.example', jwksHost: 'keys.billing.example', algorithms: ['ES256'] } };

describe('productSchema (what an administrator reads of a product)', () => {
  it('accepts a product with or without the way it verifies its customers', () => {
    expect(productSchema.parse(aProduct)).toEqual(aProduct);
    expect(productSchema.parse({ ...aProduct, customerIdentity: null }).customerIdentity).toBeNull();
  });

  // A response schema is an allowlist (golden rule 7): the URL of the keys (its query string can hold a secret) never leaves, even if a use case handed it over by mistake.
  it('strips what it does not declare: the URL of the key set, and bookkeeping', () => {
    const parsed = productSchema.parse({ ...aProduct, version: 3, customerIdentity: { ...aProduct.customerIdentity, jwksUri: 'https://keys.billing.example/jwks?api_key=canary' } });
    expect(JSON.stringify(parsed)).not.toMatch(/canary|jwksUri|version/);
  });

  it.each([
    ['an id that is not a UUID', { id: 'billing' }],
    ['no prefix', { prefix: undefined }],
    ['an active flag that is not a boolean', { active: 'yes' }],
    ['a customer identity without its issuer', { customerIdentity: { jwksHost: 'keys.billing.example', algorithms: [] } }],
  ])('refuses %s', (_, change) => {
    expect(productSchema.safeParse({ ...aProduct, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(productSchema)?.id).toBe('Product');
    expect(z.globalRegistry.get(productListSchema)?.id).toBe('ProductList');
    expect(z.globalRegistry.get(productCreatedSchema)?.id).toBe('ProductCreated');
  });
});

describe('productListSchema and listProductsQuerySchema (GET /v1/products)', () => {
  it('is a page: the products, and where the next one begins (null on the last)', () => {
    expect(productListSchema.parse({ items: [aProduct], nextCursor: null })).toEqual({ items: [aProduct], nextCursor: null });
    expect(productListSchema.parse({ items: [], nextCursor: 'abc' }).nextCursor).toBe('abc');
    expect(productListSchema.safeParse({ items: [aProduct] }).success).toBe(false);
  });

  it('reads the page from the query string (text) and refuses what nobody declared', () => {
    expect(listProductsQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({ limit: 10, cursor: 'abc' });
    expect(listProductsQuerySchema.parse({})).toEqual({});
    for (const query of [{ limit: '0' }, { limit: '101' }, { limit: '1.5' }, { cursor: '' }, { productId: ID }]) expect(listProductsQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
  });
});

describe('createProductRequestSchema (POST /v1/products, ADR-0017, ADR-0018)', () => {
  const request = { name: 'Billing', prefix: 'BIL' };

  it('takes a name, trimmed as the domain keeps it, and a prefix of two to five capital letters', () => {
    expect(createProductRequestSchema.parse(request)).toEqual(request);
    expect(createProductRequestSchema.parse({ name: '  Billing  ', prefix: 'AB' }).name).toBe('Billing');
    expect(createProductRequestSchema.parse({ name: 'x', prefix: 'ABCDE' }).prefix).toBe('ABCDE');
  });

  // STRICT: a product is born with its statuses, workflow and ids from the system, so nothing else rides along (an id of one's choosing, an active flag).
  it.each([
    ['a blank name', { name: '   ' }],
    ['a name over 100 characters', { name: 'x'.repeat(101) }],
    ['a prefix of one letter', { prefix: 'A' }],
    ['a prefix of six letters', { prefix: 'ABCDEF' }],
    ['a prefix in lower case', { prefix: 'bil' }],
    ['a prefix with a digit', { prefix: 'B1L' }],
    ['an id of one\'s choosing', { id: ID }],
    ['an active flag', { active: false }],
  ])('refuses %s', (_, change) => {
    expect(createProductRequestSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(createProductRequestSchema)?.id).toBe('CreateProductRequest');
  });
});

describe('configureCustomerIdentityRequestSchema (PUT /v1/products/:productId/customer-identity, ADR-0023)', () => {
  const request = { issuer: 'https://login.billing.example', jwksUri: 'https://keys.billing.example/.well-known/jwks.json' };

  it('takes the issuer and the key set URL, with the algorithms optional', () => {
    expect(configureCustomerIdentityRequestSchema.parse(request)).toEqual(request);
    expect(configureCustomerIdentityRequestSchema.parse({ ...request, algorithms: ['ES256', 'RS256', 'EdDSA'] }).algorithms).toEqual(['ES256', 'RS256', 'EdDSA']);
  });

  // The wire only bounds what the domain judges (what an issuer or a URL IS is the domain's call: INVALID_CUSTOMER_IDENTITY naming the field), but the algorithms are a
  // closed catalog that a client is told in the document.
  it.each([
    ['a blank issuer', { issuer: '' }],
    ['an issuer over 255 characters', { issuer: 'x'.repeat(256) }],
    ['a URL over 2048 characters', { jwksUri: `https://keys.billing.example/${'x'.repeat(2048)}` }],
    ['no URL', { jwksUri: undefined }],
    ['no algorithms', { algorithms: [] }],
    ['an algorithm that is not asymmetric', { algorithms: ['HS256'] }],
    ['none as an algorithm', { algorithms: ['none'] }],
    ['a key of one\'s choosing', { publicKey: 'MIIB...' }],
  ])('refuses %s', (_, change) => {
    expect(configureCustomerIdentityRequestSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });

  it('lets a text that is not a URL through to the domain, which refuses it naming the field', () => {
    expect(configureCustomerIdentityRequestSchema.safeParse({ ...request, jwksUri: 'not a url' }).success).toBe(true);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(configureCustomerIdentityRequestSchema)?.id).toBe('ConfigureCustomerIdentityRequest');
  });
});
