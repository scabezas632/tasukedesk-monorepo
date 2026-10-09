import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { addTopicRequestSchema, listTopicsQuerySchema, renameTopicRequestSchema, topicCreatedSchema, topicListSchema, topicSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

const PARENT = '00000000-0000-7000-8000-0000000000a2';
const aTopic = { id: ID, productId: PRODUCT, parentTopicId: null, depth: 1, name: 'Facturación', archived: false };

describe('topicSchema (what an agent with a role in the product reads of a topic)', () => {
  it('accepts a topic with its name, where it hangs in the tree and whether it is archived (ADR-0042)', () => {
    expect(topicSchema.parse(aTopic)).toEqual(aTopic);
    expect(topicSchema.parse({ ...aTopic, archived: true }).archived).toBe(true);
    expect(topicSchema.parse({ ...aTopic, parentTopicId: PARENT, depth: 3 })).toMatchObject({ parentTopicId: PARENT, depth: 3 });
  });

  // A response schema is an allowlist (golden rule 7): bookkeeping never leaves, even if a use case handed it over by mistake.
  it('strips what it does not declare', () => {
    expect(JSON.stringify(topicSchema.parse({ ...aTopic, version: 3, nameKey: 'facturación' }))).not.toMatch(/version|nameKey/);
  });

  it.each([
    ['an id that is not a UUID', { id: 'topic' }],
    ['a product that is not a UUID', { productId: 'product' }],
    ['no archived flag', { archived: undefined }],
    ['no parent (a root says null)', { parentTopicId: undefined }],
    ['a parent that is a name', { parentTopicId: 'Aplicación Mobile' }],
    ['a depth of zero', { depth: 0 }],
    ['a fourth level', { depth: 4 }],
    ['a fractional depth', { depth: 1.5 }],
  ])('refuses %s', (_, change) => {
    expect(topicSchema.safeParse({ ...aTopic, ...change }).success).toBe(false);
  });

  it('declares named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(topicSchema)?.id).toBe('Topic');
    expect(z.globalRegistry.get(topicListSchema)?.id).toBe('TopicList');
    expect(z.globalRegistry.get(topicCreatedSchema)?.id).toBe('TopicCreated');
  });
});

describe('topicListSchema and listTopicsQuerySchema (GET /v1/products/:productId/topics)', () => {
  it('is a page: the topics, and where the next one begins (null on the last)', () => {
    expect(topicListSchema.parse({ items: [aTopic], nextCursor: null })).toEqual({ items: [aTopic], nextCursor: null });
    expect(topicListSchema.safeParse({ items: [aTopic] }).success).toBe(false);
  });

  it('reads the page from the query string (text) and refuses what nobody declared: the product is the path\'s', () => {
    expect(listTopicsQuerySchema.parse({ limit: '10', cursor: 'abc' })).toEqual({ limit: 10, cursor: 'abc' });
    for (const query of [{ limit: '0' }, { limit: '101' }, { cursor: '' }, { productId: PRODUCT }]) expect(listTopicsQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
  });
});

describe('addTopicRequestSchema and renameTopicRequestSchema (POST /v1/products/:productId/topics, PUT /v1/topics/:topicId/name, ADR-0020)', () => {
  it('take a name, trimmed and in one Unicode form as the domain keeps it', () => {
    for (const schema of [addTopicRequestSchema, renameTopicRequestSchema]) {
      expect(schema.parse({ name: 'Facturación' })).toEqual({ name: 'Facturación' });
      expect(schema.parse({ name: '  Revisión  ' }).name).toBe('Revisión');
      expect(schema.parse({ name: 'Revisión' }).name).toBe('Revisión');
    }
  });

  // STRICT: the product is the path's and archiving is its own route, so nothing else rides along.
  it.each([
    ['no name', {}],
    ['a blank name', { name: '   ' }],
    ['a name over 100 characters', { name: 'x'.repeat(101) }],
    ['a name that is not text', { name: 7 }],
    ['an archived flag in the body', { name: 'Acceso', archived: true }],
    ['a product in the body', { name: 'Acceso', productId: PRODUCT }],
  ])('refuse %s', (_, request) => {
    expect(addTopicRequestSchema.safeParse(request).success).toBe(false);
    expect(renameTopicRequestSchema.safeParse(request).success).toBe(false);
  });

  it('declare named component ids for OpenAPI generation', () => {
    expect(z.globalRegistry.get(addTopicRequestSchema)?.id).toBe('AddTopicRequest');
    expect(z.globalRegistry.get(renameTopicRequestSchema)?.id).toBe('RenameTopicRequest');
  });
});
