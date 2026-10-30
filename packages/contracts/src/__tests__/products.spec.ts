import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { configureCustomerIdentityRequestSchema, configureReplySettingsRequestSchema, createProductRequestSchema, listProductsQuerySchema, MAX_SIGNATURE_ATTACHMENTS, MAX_SIGNATURE_ATTACHMENT_BYTES, MAX_SIGNATURE_LENGTH, productCreatedSchema, productListSchema, productSchema, renameProductRequestSchema, replySettingsSchema, signatureAttachmentListSchema, signatureAttachmentSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';

const aProduct = {
  id: ID,
  name: 'Billing',
  prefix: 'BIL',
  active: true,
  customerIdentity: { issuer: 'https://login.billing.example', keySource: 'JWKS', jwksHost: 'keys.billing.example', publicKeyIds: [], algorithms: ['ES256'], allowedOrigins: ['https://app.billing.example'] },
};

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

  // ADR-0044: a product that configured its keys is read by their ids; their material never leaves, even if handed over.
  it('reads configured keys by their ids and strips their material', () => {
    const keyed = { ...aProduct, customerIdentity: { ...aProduct.customerIdentity, keySource: 'PUBLIC_KEYS', jwksHost: '', publicKeyIds: ['ed-1'], publicKeys: [{ kid: 'ed-1', x: 'canary' }] } };
    expect(JSON.stringify(productSchema.parse(keyed))).not.toMatch(/canary|"publicKeys"/);
    expect(productSchema.safeParse({ ...aProduct, customerIdentity: { ...aProduct.customerIdentity, keySource: 'STATIC' } }).success).toBe(false);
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
  const request = { name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' };

  it('takes a name, trimmed as the domain keeps it, and a prefix of two to five capital letters', () => {
    expect(createProductRequestSchema.parse(request)).toEqual(request);
    expect(createProductRequestSchema.parse({ ...request, name: '  Billing  ', prefix: 'AB' }).name).toBe('Billing');
    expect(createProductRequestSchema.parse({ ...request, name: 'x', prefix: 'ABCDE' }).prefix).toBe('ABCDE');
  });

  // ADR-0030 section 4: the creator owns the product (PRODUCT_ADMIN and member of the seeded help desk) unless the request opts out.
  it('takes an optional owner membership flag, a boolean, absent by default', () => {
    expect(createProductRequestSchema.parse({ ...request, ownerMembership: false })).toEqual({ ...request, ownerMembership: false });
    expect(createProductRequestSchema.parse({ ...request, ownerMembership: true }).ownerMembership).toBe(true);
    expect(createProductRequestSchema.parse(request).ownerMembership).toBeUndefined();
    for (const value of ['false', 0, null]) expect(createProductRequestSchema.safeParse({ ...request, ownerMembership: value }).success).toBe(false);
  });

  // ADR-0058 §8: the zone of the product's SLA calendar is chosen at creation; whether it is a known IANA zone is the domain's to say (INVALID_PRODUCT_DATA).
  it('requires the time zone of the SLA calendar, as text of a bounded length', () => {
    const withoutZone = { name: request.name, prefix: request.prefix };
    expect(createProductRequestSchema.safeParse(withoutZone).success).toBe(false);
    for (const timeZone of ['', 'x'.repeat(65), 3, null]) expect(createProductRequestSchema.safeParse({ ...request, timeZone }).success).toBe(false);
    expect(createProductRequestSchema.parse({ ...request, timeZone: 'America/Argentina/ComodRivadavia' }).timeZone).toBe('America/Argentina/ComodRivadavia');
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
    ['more than five public keys', { jwksUri: undefined, publicKeys: Array.from({ length: 6 }, (_, i) => ({ kid: `k${i}`, kty: 'OKP' })) }],
    ['an empty list of public keys', { jwksUri: undefined, publicKeys: [] }],
    ['a public key without a kid', { jwksUri: undefined, publicKeys: [{ kty: 'OKP', crv: 'Ed25519', x: 'abc' }] }],
    ['no algorithms', { algorithms: [] }],
    ['an algorithm that is not asymmetric', { algorithms: ['HS256'] }],
    ['none as an algorithm', { algorithms: ['none'] }],
    ['a key of one\'s choosing', { publicKey: 'MIIB...' }],
    ['more than twenty allowed origins (ADR-0044)', { allowedOrigins: Array.from({ length: 21 }, (_, i) => `https://a${i}.example`) }],
    ['allowed origins that are not text', { allowedOrigins: [42] }],
  ])('refuses %s', (_, change) => {
    expect(configureCustomerIdentityRequestSchema.safeParse({ ...request, ...change }).success).toBe(false);
  });

  // ADR-0044: which key source, and whether a key is public and usable, is the domain's to say (INVALID_CUSTOMER_IDENTITY naming `keySource` or `publicKeys`).
  it('takes public keys instead of a URL as a tool exports them, and lets the domain judge the key source and the keys', () => {
    const key = { kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: 'abc', alg: 'EdDSA', use: 'sig', key_ops: ['verify'] };
    expect(configureCustomerIdentityRequestSchema.parse({ issuer: request.issuer, publicKeys: [key] }).publicKeys).toEqual([key]);
    expect(configureCustomerIdentityRequestSchema.safeParse({ issuer: request.issuer }).success).toBe(true); // no source: the domain answers keySource
    expect(configureCustomerIdentityRequestSchema.safeParse({ ...request, publicKeys: [key] }).success).toBe(true); // both: the domain answers keySource
  });

  it('lets a text that is not a URL through to the domain, which refuses it naming the field', () => {
    expect(configureCustomerIdentityRequestSchema.safeParse({ ...request, jwksUri: 'not a url' }).success).toBe(true);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(configureCustomerIdentityRequestSchema)?.id).toBe('ConfigureCustomerIdentityRequest');
  });
});

describe('renameProductRequestSchema (PUT /v1/products/:productId/name)', () => {
  it('takes a name, trimmed and in one Unicode form as the domain keeps it', () => {
    expect(renameProductRequestSchema.parse({ name: '  iBuilder Cloud ' })).toEqual({ name: 'iBuilder Cloud' });
    expect(renameProductRequestSchema.parse({ name: 'e\u0301' }).name).toBe('\u00e9');
  });

  it.each([
    ['no name', {}],
    ['a blank name', { name: '   ' }],
    ['a name of 101 characters', { name: 'x'.repeat(101) }],
    ['the prefix, which never changes (ADR-0018)', { name: 'iBuilder', prefix: 'IBC' }],
  ])('refuses %s (strict)', (_, request) => {
    expect(renameProductRequestSchema.safeParse(request).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(renameProductRequestSchema)?.id).toBe('RenameProductRequest');
  });
});

describe('the reply settings of a product (ADR-0048 §8, ADR-0073 §3)', () => {
  const replies = { undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: null, customerLanguage: 'es' } as const;

  it('reads the quote mode with the rest of the settings', () => {
    expect(replySettingsSchema.parse({ ...replies, quoteMode: 'NONE' }).quoteMode).toBe('NONE');
    expect(replySettingsSchema.parse({ ...replies, quoteMode: 'LAST_CUSTOMER_MESSAGE' }).quoteMode).toBe('LAST_CUSTOMER_MESSAGE');
    expect(replySettingsSchema.safeParse(replies).success).toBe(false);
  });

  it('takes the quote mode in a request, and accepts a request without it (an older client keeps the current mode)', () => {
    expect(configureReplySettingsRequestSchema.parse({ ...replies, quoteMode: 'LAST_CUSTOMER_MESSAGE' }).quoteMode).toBe('LAST_CUSTOMER_MESSAGE');
    expect(configureReplySettingsRequestSchema.parse(replies)).not.toHaveProperty('quoteMode');
  });

  it('refuses an unknown quote mode, and stays strict', () => {
    expect(configureReplySettingsRequestSchema.safeParse({ ...replies, quoteMode: 'EVERYTHING' }).success).toBe(false);
    expect(configureReplySettingsRequestSchema.safeParse({ ...replies, quoteMode: null }).success).toBe(false);
    expect(configureReplySettingsRequestSchema.safeParse({ ...replies, quote: 'NONE' }).success).toBe(false);
  });
});

/** ADR-0087 §5, assumptions A3 and A6: the signature is markdown of the subset, with its own images. */
describe('the markdown signature and its files', () => {
  const replies = { undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', customerLanguage: 'es' } as const;

  it('bounds the stored markdown at 2,000 characters, as the domain counts them; the domain checks the subset (422 INVALID_REPLY_SETTINGS with its reason)', () => {
    expect(MAX_SIGNATURE_LENGTH).toBe(2000);
    expect(configureReplySettingsRequestSchema.safeParse({ ...replies, signature: 'x'.repeat(2000) }).success).toBe(true);
    expect(configureReplySettingsRequestSchema.safeParse({ ...replies, signature: 'x'.repeat(2001) }).success).toBe(false);
    expect(configureReplySettingsRequestSchema.parse({ ...replies, signature: '**{{agent.displayName}}**' }).signature).toBe('**{{agent.displayName}}**');
  });

  it('says how many files a signature takes and how big each may be', () => {
    expect([MAX_SIGNATURE_ATTACHMENTS, MAX_SIGNATURE_ATTACHMENT_BYTES]).toEqual([3, 1024 * 1024]);
  });

  it('reads a file of the signature by its id, name, size and scan, and never its hash nor where its bytes are', () => {
    const file = { id: ID, fileName: 'Logo Acme.png', size: 2048, scanStatus: 'NOT_SCANNED' };
    expect(signatureAttachmentSchema.parse({ ...file, sha256: 'canary', storageKey: 'canary' })).toEqual(file);
    expect(signatureAttachmentListSchema.parse({ items: [file] })).toEqual({ items: [file] });
    expect(signatureAttachmentSchema.safeParse({ ...file, id: 'not-an-id' }).success).toBe(false);
    expect(z.toJSONSchema(signatureAttachmentListSchema)).toBeTruthy();
  });
});
