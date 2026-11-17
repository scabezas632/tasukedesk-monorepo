import { describe, expect, it } from 'vitest';
import { productsTopicEventSchemas } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TOPIC = '00000000-0000-7000-8000-0000000000bb';
const PARENT = '00000000-0000-7000-8000-0000000000cc';

/** A well-formed payload of each topic event (ADR-0042: ids only, the parents included). */
const valid = {
  'products.topic-added': { productId: PRODUCT, topicId: TOPIC, parentTopicId: PARENT },
  'products.topic-renamed': { productId: PRODUCT, topicId: TOPIC },
  'products.topic-moved': { productId: PRODUCT, topicId: TOPIC, fromParentTopicId: PARENT, toParentTopicId: null },
  'products.topic-archived': { productId: PRODUCT, topicId: TOPIC },
  'products.topic-restored': { productId: PRODUCT, topicId: TOPIC },
  'products.topic-deleted': { productId: PRODUCT, topicId: TOPIC, parentTopicId: PARENT },
} as const;
type TopicEvent = keyof typeof valid;
const types = Object.keys(valid) as TopicEvent[];

describe('productsTopicEventSchemas (outbox payload contracts, ADR-0021)', () => {
  it('declares exactly the topic events the products context records', () => {
    expect(Object.keys(productsTopicEventSchemas).sort()).toEqual([...types].sort());
  });

  it.each(types)('accepts a well-formed %s', (type) => {
    expect(productsTopicEventSchemas[type].safeParse(valid[type]).success).toBe(true);
  });

  it('accepts a root topic: a null parent when added, and a move from or to the root', () => {
    expect(productsTopicEventSchemas['products.topic-added'].safeParse({ productId: PRODUCT, topicId: TOPIC, parentTopicId: null }).success).toBe(true);
    expect(productsTopicEventSchemas['products.topic-moved'].safeParse({ productId: PRODUCT, topicId: TOPIC, fromParentTopicId: null, toParentTopicId: PARENT }).success).toBe(true);
  });

  // Strict on purpose (golden rule 7): a topic name is free text and refuses the event instead of leaking.
  it.each(types)('refuses a %s that carries a key it does not declare, such as a name', (type) => {
    expect(productsTopicEventSchemas[type].safeParse({ ...valid[type], name: 'Facturación' }).success).toBe(false);
  });

  it.each(types)('refuses a %s with a missing key or an id that is not a UUID', (type) => {
    expect(productsTopicEventSchemas[type].safeParse({ productId: PRODUCT }).success).toBe(false);
    expect(productsTopicEventSchemas[type].safeParse({ ...valid[type], topicId: 'facturacion' }).success).toBe(false);
  });

  it('refuses a parent that is a name instead of an id', () => {
    expect(productsTopicEventSchemas['products.topic-added'].safeParse({ ...valid['products.topic-added'], parentTopicId: 'Aplicación Mobile' }).success).toBe(false);
    expect(productsTopicEventSchemas['products.topic-moved'].safeParse({ ...valid['products.topic-moved'], toParentTopicId: 'Portal Web' }).success).toBe(false);
  });
});
