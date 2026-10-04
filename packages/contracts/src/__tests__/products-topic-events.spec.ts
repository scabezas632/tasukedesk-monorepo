import { describe, expect, it } from 'vitest';
import { productsTopicEventSchemas } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TOPIC = '00000000-0000-7000-8000-0000000000bb';
const valid = { productId: PRODUCT, topicId: TOPIC };

describe('productsTopicEventSchemas (outbox payload contracts, ADR-0021)', () => {
  const types = ['products.topic-added', 'products.topic-renamed', 'products.topic-archived'] as const;

  it('declares exactly the topic events the products context records', () => {
    expect(Object.keys(productsTopicEventSchemas).sort()).toEqual([...types].sort());
  });

  it.each(types)('accepts a well-formed %s', (type) => {
    expect(productsTopicEventSchemas[type].safeParse(valid).success).toBe(true);
  });

  // Strict on purpose (golden rule 7): a topic name is free text and refuses the event instead of leaking.
  it.each(types)('refuses a %s that carries a key it does not declare, such as a name', (type) => {
    expect(productsTopicEventSchemas[type].safeParse({ ...valid, name: 'Facturación' }).success).toBe(false);
  });

  it.each(types)('refuses a %s with a missing key or an id that is not a UUID', (type) => {
    expect(productsTopicEventSchemas[type].safeParse({ productId: PRODUCT }).success).toBe(false);
    expect(productsTopicEventSchemas[type].safeParse({ ...valid, topicId: 'facturacion' }).success).toBe(false);
  });
});
