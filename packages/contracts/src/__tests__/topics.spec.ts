import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { addTopicRequestSchema, customerAliasListSchema, productAliasListSchema, customerTopicListSchema, listTopicsQuerySchema, moveTopicRequestSchema, renameTopicRequestSchema, topicCreatedSchema, topicListSchema, topicSchema } from '../index.js';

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

describe('the parent of a topic (ADR-0042): adding under a parent and moving', () => {
  it('adds a root topic without a parent, or with a null one, and a child with the id of its parent', () => {
    expect(addTopicRequestSchema.parse({ name: 'Acceso' })).toEqual({ name: 'Acceso' });
    expect(addTopicRequestSchema.parse({ name: 'Acceso', parentTopicId: null })).toEqual({ name: 'Acceso', parentTopicId: null });
    expect(addTopicRequestSchema.parse({ name: 'Acceso', parentTopicId: PARENT })).toEqual({ name: 'Acceso', parentTopicId: PARENT });
  });

  it('moves a topic under a parent, or to the root with null; the parent is required', () => {
    expect(moveTopicRequestSchema.parse({ parentTopicId: PARENT })).toEqual({ parentTopicId: PARENT });
    expect(moveTopicRequestSchema.parse({ parentTopicId: null })).toEqual({ parentTopicId: null });
    for (const request of [{}, { parentTopicId: 'Aplicación Mobile' }, { parentTopicId: PARENT, name: 'Acceso' }]) {
      expect(moveTopicRequestSchema.safeParse(request).success, JSON.stringify(request)).toBe(false);
    }
    expect(addTopicRequestSchema.safeParse({ name: 'Acceso', parentTopicId: 'Aplicación Mobile' }).success).toBe(false);
  });

  it('declares a named component id for OpenAPI generation', () => {
    expect(z.globalRegistry.get(moveTopicRequestSchema)?.id).toBe('MoveTopicRequest');
  });
});

// The customer topics (GET /v1/me/topics, ADR-0042): what a customer may choose from, with nothing an administrator reads.
describe('customerTopicListSchema (GET /v1/me/topics)', () => {
  const root = { id: '00000000-0000-7000-8000-0000000000a1', name: 'Aplicación móvil', parentTopicId: null, depth: 1 };

  it('is the tree: id, name, parent and depth of each topic', () => {
    const child = { id: '00000000-0000-7000-8000-0000000000a2', name: 'Inicio de sesión', parentTopicId: root.id, depth: 2 };
    expect(customerTopicListSchema.parse({ items: [root, child] })).toEqual({ items: [root, child] });
  });

  it('strips what a customer does not read: the product and whether it was archived', () => {
    expect(customerTopicListSchema.parse({ items: [{ ...root, productId: root.id, archived: false }] })).toEqual({ items: [root] });
  });

  it('refuses a level beyond the third', () => {
    expect(customerTopicListSchema.safeParse({ items: [{ ...root, depth: 4 }] }).success).toBe(false);
  });
});

// ADR-0116 §9: GET /v1/me/aliases, what the first selector of a group's widget offers, with the topics under each alias in the shape of GET /v1/me/topics.
describe('customerAliasListSchema (GET /v1/me/aliases)', () => {
  const root = { id: ID, name: 'Anomalía en el sistema', parentTopicId: null, depth: 1 };
  const alias = { id: PARENT, label: 'Algo no funciona', topics: [root, { id: PRODUCT, name: 'Reportes', parentTopicId: ID, depth: 2 }] };

  it('is the aliases in order, each with its id, its label and its topics', () => {
    expect(customerAliasListSchema.parse({ items: [alias] })).toEqual({ items: [alias] });
    expect(z.globalRegistry.get(customerAliasListSchema)?.id).toBe('CustomerAliasList');
  });

  it('strips what a customer never reads: the product of the alias and of its topics', () => {
    expect(customerAliasListSchema.parse({ items: [{ ...alias, productId: PRODUCT, topics: [{ ...root, productId: PRODUCT, archived: false }] }] })).toEqual({ items: [{ ...alias, topics: [root] }] });
  });
});

// ADR-0116 §14, §15: GET /v1/products/:productId/aliases, the aliases that point at a product, for its rule editor and its report filters.
describe('productAliasListSchema (GET /v1/products/:productId/aliases)', () => {
  const alias = { id: PARENT, label: 'Algo no funciona', groupId: ID, groupName: 'Portal', available: true };

  it('is the aliases, each with its id, its label, its group and whether the group offers it now', () => {
    expect(productAliasListSchema.parse({ items: [alias, { ...alias, available: false }] })).toEqual({ items: [alias, { ...alias, available: false }] });
    expect(z.globalRegistry.get(productAliasListSchema)?.id).toBe('ProductAliasList');
  });

  it('strips what the route never answers (the topic and the product of the alias) and refuses a row without its group', () => {
    expect(productAliasListSchema.parse({ items: [{ ...alias, productId: PRODUCT, topicId: ID }] })).toEqual({ items: [alias] });
    expect(productAliasListSchema.safeParse({ items: [{ ...alias, groupName: undefined }] }).success).toBe(false);
    expect(productAliasListSchema.safeParse({ items: [{ ...alias, groupId: 'Portal' }] }).success).toBe(false);
  });
});
