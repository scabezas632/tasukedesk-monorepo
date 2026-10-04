import { describe, expect, it } from 'vitest';
import { productsStatusEventSchemas } from '../index.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const STATUS = '00000000-0000-7000-8000-0000000000bb';
const OTHER = '00000000-0000-7000-8000-0000000000cc';

const valid = {
  'products.status-catalog-seeded': { productId: PRODUCT, count: 7 },
  'products.status-added': { productId: PRODUCT, statusId: STATUS, statusCategory: 'WAITING_CUSTOMER' },
  'products.status-renamed': { productId: PRODUCT, statusId: STATUS },
  'products.status-archived': { productId: PRODUCT, statusId: STATUS, statusCategory: 'OPEN' },
  'products.default-new-status-changed': { productId: PRODUCT, from: STATUS, to: OTHER },
} as const;

describe('productsStatusEventSchemas (outbox payload contracts, ADR-0021)', () => {
  it('declares exactly the status events the products context records', () => {
    expect(Object.keys(productsStatusEventSchemas).sort()).toEqual(Object.keys(valid).sort());
  });

  it.each(Object.entries(valid))('accepts a well-formed %s', (type, payload) => {
    expect(productsStatusEventSchemas[type as keyof typeof productsStatusEventSchemas].safeParse(payload).success).toBe(true);
  });

  // Strict on purpose (golden rule 7): the name of a status is free text and refuses the event instead of leaking.
  it.each(Object.entries(valid))('refuses a %s that carries a key it does not declare, such as a name', (type, payload) => {
    expect(productsStatusEventSchemas[type as keyof typeof productsStatusEventSchemas].safeParse({ ...payload, name: 'Resuelto' }).success).toBe(false);
  });

  it.each([
    ['a category outside the fixed set', 'products.status-added', { productId: PRODUCT, statusId: STATUS, statusCategory: 'PENDING_TRIAGE' }],
    ['a lower case category', 'products.status-archived', { productId: PRODUCT, statusId: STATUS, statusCategory: 'open' }],
    ['a seeded count of zero', 'products.status-catalog-seeded', { productId: PRODUCT, count: 0 }],
    ['a default change without its previous status', 'products.default-new-status-changed', { productId: PRODUCT, to: OTHER }],
    ['a status id that is not a UUID', 'products.status-renamed', { productId: PRODUCT, statusId: 'nuevo' }],
  ] as const)('refuses %s', (_, type, payload) => {
    expect(productsStatusEventSchemas[type].safeParse(payload).success).toBe(false);
  });
});
