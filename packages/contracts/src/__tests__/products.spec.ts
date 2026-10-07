import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createProductRequestSchema, listProductsQuerySchema, productCreatedSchema, productListSchema, productSchema } from '../index.js';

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
