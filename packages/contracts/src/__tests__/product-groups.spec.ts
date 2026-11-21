import { describe, expect, it } from 'vitest';
import {
  addProductGroupAliasRequestSchema,
  addProductGroupMemberRequestSchema,
  createProductGroupRequestSchema,
  productGroupAliasCreatedSchema,
  productGroupCreatedSchema,
  productGroupListSchema,
  productGroupSchema,
  productGroupTopicsSchema,
  productGroupWidgetAppearanceSchema,
  renameProductGroupAliasRequestSchema,
  renameProductGroupRequestSchema,
  reorderProductGroupAliasesRequestSchema,
} from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';

const aGroup = {
  id: ID,
  name: 'Acme suite',
  memberIds: [PRODUCT],
  customerIdentity: { issuer: 'https://login.acme.example', keySource: 'JWKS', jwksHost: 'keys.acme.example', publicKeyIds: [], algorithms: ['ES256'], allowedOrigins: ['https://app.acme.example'] },
  aliases: [{ id: ID, productId: PRODUCT, topicId: TOPIC, label: 'Billing', available: true }],
  createdAt: '2026-11-17T10:00:00.000Z',
  updatedAt: '2026-11-17T10:00:00.000Z',
};

describe('the product group requests (ADR-0116)', () => {
  it.each([
    ['create', createProductGroupRequestSchema],
    ['rename', renameProductGroupRequestSchema],
  ])('%s: keeps a trimmed name of 1 to 100 characters and refuses anything else', (_, schema) => {
    expect(schema.parse({ name: '  Acme suite ' })).toEqual({ name: 'Acme suite' });
    expect(schema.safeParse({ name: '   ' }).success).toBe(false);
    expect(schema.safeParse({ name: 'x'.repeat(101) }).success).toBe(false);
    expect(schema.safeParse({ name: 'Acme', members: [PRODUCT] }).success).toBe(false); // STRICT
  });

  it('adds a member by its product id only', () => {
    expect(addProductGroupMemberRequestSchema.parse({ productId: PRODUCT })).toEqual({ productId: PRODUCT });
    expect(addProductGroupMemberRequestSchema.safeParse({}).success).toBe(false);
    expect(addProductGroupMemberRequestSchema.safeParse({ productId: PRODUCT, role: 'X' }).success).toBe(false);
  });

  it('adds an alias with a product, a topic and an optional label', () => {
    expect(addProductGroupAliasRequestSchema.parse({ productId: PRODUCT, topicId: TOPIC })).toEqual({ productId: PRODUCT, topicId: TOPIC });
    expect(addProductGroupAliasRequestSchema.parse({ productId: PRODUCT, topicId: TOPIC, label: ' Billing ' }).label).toBe('Billing');
    expect(addProductGroupAliasRequestSchema.safeParse({ productId: PRODUCT, topicId: TOPIC, label: '' }).success).toBe(false);
    expect(addProductGroupAliasRequestSchema.safeParse({ productId: PRODUCT }).success).toBe(false);
    expect(addProductGroupAliasRequestSchema.safeParse({ productId: PRODUCT, topicId: TOPIC, order: 1 }).success).toBe(false);
  });

  it('renames an alias with a label of 1 to 100 characters', () => {
    expect(renameProductGroupAliasRequestSchema.parse({ label: 'Billing' })).toEqual({ label: 'Billing' });
    expect(renameProductGroupAliasRequestSchema.safeParse({ label: 'x'.repeat(101) }).success).toBe(false);
  });

  it('reorders the aliases with the whole order, at most fifty of them', () => {
    expect(reorderProductGroupAliasesRequestSchema.parse({ aliasIds: [ID] })).toEqual({ aliasIds: [ID] });
    expect(reorderProductGroupAliasesRequestSchema.safeParse({ aliasIds: Array.from({ length: 51 }, () => ID) }).success).toBe(false);
    expect(reorderProductGroupAliasesRequestSchema.safeParse({ aliasIds: [ID], extra: true }).success).toBe(false);
  });
});

describe('the product group responses (ADR-0116)', () => {
  it('answers a creation with the id', () => {
    expect(productGroupCreatedSchema.parse({ id: ID })).toEqual({ id: ID });
    expect(productGroupAliasCreatedSchema.parse({ id: ID })).toEqual({ id: ID });
  });

  it('reads a group with its identity and its aliases, each marked available or not', () => {
    expect(productGroupSchema.parse(aGroup)).toEqual(aGroup);
    expect(productGroupSchema.parse({ ...aGroup, customerIdentity: null }).customerIdentity).toBeNull();
  });

  // A response schema is an allowlist (golden rule 7): the key set URL and the key material never leave, even if a use case handed them over.
  it('strips the URL of the key set, the key material and bookkeeping', () => {
    const leaky = { ...aGroup, version: 3, widgetAppearance: {}, customerIdentity: { ...aGroup.customerIdentity, jwksUri: 'https://keys.acme.example/jwks?k=canary', publicKeys: [{ kid: 'k', x: 'canary' }] } };
    expect(JSON.stringify(productGroupSchema.parse(leaky))).not.toMatch(/canary|jwksUri|version|widgetAppearance|"publicKeys"/);
  });

  it('lists the groups as summaries', () => {
    const summary = { id: ID, name: 'Acme suite', memberIds: [PRODUCT], aliasCount: 1, customerIdentityConfigured: true };
    expect(productGroupListSchema.parse({ items: [summary] })).toEqual({ items: [summary] });
    expect(productGroupListSchema.safeParse({ items: [{ ...summary, aliasCount: -1 }] }).success).toBe(false);
  });

  it('reads the level-1 topics of each member product, archived ones flagged, nothing more', () => {
    const topics = { items: [{ productId: PRODUCT, topics: [{ id: TOPIC, name: 'Cobros', archived: false }] }, { productId: ID, topics: [] }] };
    expect(productGroupTopicsSchema.parse(topics)).toEqual(topics);
    const leaky = { items: [{ productId: PRODUCT, tree: 'x', topics: [{ id: TOPIC, name: 'Cobros', archived: true, parentTopicId: null, depth: 1 }] }] };
    expect(productGroupTopicsSchema.parse(leaky)).toEqual({ items: [{ productId: PRODUCT, topics: [{ id: TOPIC, name: 'Cobros', archived: true }] }] });
    expect(productGroupTopicsSchema.safeParse({ items: [{ productId: PRODUCT, topics: null }] }).success).toBe(false);
  });

  it('reads the widget appearance of a group as its options, the organization, the resolved appearance and its contrast warnings', () => {
    expect(productGroupWidgetAppearanceSchema.safeParse({ options: {}, organization: {} }).success).toBe(false);
    expect(productGroupWidgetAppearanceSchema.safeParse({ options: {}, organization: {}, resolved: {} }).success).toBe(false);
    expect(productGroupWidgetAppearanceSchema.shape.contrastWarnings).toBeDefined();
  });
});
