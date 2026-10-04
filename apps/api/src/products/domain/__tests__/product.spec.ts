import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Product, RESERVED_PREFIX } from '../product.js';
import { InvalidProductDataError } from '../product.errors.js';

const ADMIN = '00000000-0000-7000-8000-00000000ad01';

describe('Product (ADR-0017, ADR-0018, ADR-0020)', () => {
  let ctx: DomainContext;
  beforeEach(() => {
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
      actor: { type: 'AGENT', agentId: ADMIN, platformAdmin: true, memberships: [], teamIds: [] },
    });
  });

  describe('create', () => {
    it('starts active and unversioned, with the trimmed name and the prefix as given', () => {
      const product = expectOk(Product.create({ name: '  iBuilder  ', prefix: 'IBU' }, ctx));
      expect(product.toSnapshot()).toEqual({ id: product.id, version: 0, name: 'iBuilder', prefix: 'IBU', active: true });
    });

    it('records one event with the id and the prefix, and never the name (golden rule 7)', () => {
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU' }, ctx));
      const events = product.peekEvents();
      expect(events.map((e) => [e.type, e.payload, e.productId, e.aggregateType, e.actor])).toEqual([
        ['products.product-created', { productId: product.id, prefix: 'IBU' }, product.id, 'Product', { type: 'AGENT', id: ADMIN }],
      ]);
      expect(JSON.stringify(events)).not.toContain('iBuilder');
    });

    it.each(['AB', 'ABC', 'ABCD', 'ABCDE'])('accepts the %s prefix (2 to 5 uppercase letters)', (prefix) => {
      expect(expectOk(Product.create({ name: 'P', prefix }, ctx)).toSnapshot().prefix).toBe(prefix);
    });

    it.each([
      ['an empty name', { name: '   ' }, 'name'],
      ['a name over 100 characters', { name: 'x'.repeat(101) }, 'name'],
      ['a one letter prefix', { prefix: 'A' }, 'prefix'],
      ['a six letter prefix', { prefix: 'ABCDEF' }, 'prefix'],
      ['a lower case prefix', { prefix: 'ibu' }, 'prefix'],
      ['a prefix with digits', { prefix: 'IB1' }, 'prefix'],
      ['a prefix with a hyphen', { prefix: 'IB-U' }, 'prefix'],
      ['a prefix with surrounding spaces', { prefix: ' IBU ' }, 'prefix'],
      ['an empty prefix', { prefix: '' }, 'prefix'],
      ['a prefix with a trailing line break', { prefix: 'IBU\n' }, 'prefix'],
    ] as const)('rejects %s', (_, overrides, field) => {
      const error = expectErr(Product.create({ name: 'iBuilder', prefix: 'IBU', ...overrides }, ctx), InvalidProductDataError);
      expect(error.field).toBe(field);
    });

    it('reserves TRI for triage tickets: no product may take it', () => {
      expect(RESERVED_PREFIX).toBe('TRI');
      expect(expectErr(Product.create({ name: 'Triage', prefix: 'TRI' }, ctx), InvalidProductDataError).field).toBe('prefix');
    });

    it('never echoes the rejected value in the error', () => {
      const error = expectErr(Product.create({ name: 'iBuilder', prefix: 'secret!' }, ctx), InvalidProductDataError);
      expect(error.message).toBe('Invalid product data: prefix');
    });
  });

  describe('canOpenTickets (ADR-0020: a product takes tickets once it has its level-1 team)', () => {
    it.each([
      [true, true, true],
      [true, false, false],
      [false, true, false],
      [false, false, false],
    ])('active=%s, has a help desk=%s gives %s', (active, hasHelpDesk, expected) => {
      const product = Product.fromSnapshot({ id: 'p', version: 1, name: 'P', prefix: 'PP', active });
      expect(product.canOpenTickets(hasHelpDesk)).toBe(expected);
    });
  });

  it('rebuilds from a snapshot without recording events', () => {
    const product = Product.fromSnapshot({ id: 'p-1', version: 3, name: 'P', prefix: 'PP', active: true });
    expect(product.toSnapshot()).toEqual({ id: 'p-1', version: 3, name: 'P', prefix: 'PP', active: true });
    expect(product.peekEvents()).toEqual([]);
  });
});
