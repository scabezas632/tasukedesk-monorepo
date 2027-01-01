import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { cutsOf, DataRetention } from '../data-retention.js';
import type { RetentionTerms } from '../data-retention.js';

const ADA = '019a0000-0000-7000-8000-0000000000f1';
const IBUILDER = '019a0000-0000-7000-8000-0000000000a1';
const LEX = '019a0000-0000-7000-8000-0000000000a2';
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] };
const NOW = new Date('2027-03-10T15:00:00.000Z');
const ctx = () => new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: admin });
const terms = (over: Partial<RetentionTerms> = {}): RetentionTerms => ({ ticketMonths: 24, auditMonths: 24, products: [], ...over });
const configured = (over: Partial<RetentionTerms> = {}): DataRetention => {
  const retention = DataRetention.none(TEST_TENANT_ID);
  expect(retention.configure(terms(over), 0, ctx()).unwrap()).toBe(true);
  return retention;
};
const facts = (retention: DataRetention) => retention.pullEvents().map(({ type, productId, payload }) => ({ type, productId, payload }));

describe('DataRetention', () => {
  it('proposes 24 months and rules nothing until somebody saves it', () => {
    const retention = DataRetention.none(TEST_TENANT_ID);
    expect(retention.terms).toEqual({ ticketMonths: 24, auditMonths: 24, products: [] });
    expect(retention.configuredAt).toBeNull();
    expect(retention.version).toBe(0);
  });

  it('is saved with the values it proposed too, because saving is what lets it delete', () => {
    const retention = configured();
    expect(retention.toSnapshot()).toMatchObject({ id: TEST_TENANT_ID, ticketMonths: 24, auditMonths: 24, products: [], configuredAt: NOW, configuredBy: ADA });
    expect(facts(retention)).toEqual([{ type: 'privacy.retention-configured', productId: null, payload: { ticketMonths: 24, auditMonths: 24, tickets: 0 } }]);
  });

  it.each([1, 120])('takes %i months', (months) => {
    expect(DataRetention.none(TEST_TENANT_ID).configure(terms({ ticketMonths: months, auditMonths: 120 }), 0, ctx()).isOk()).toBe(true);
  });

  it.each([0, 121, 1.5, Number.NaN])('refuses %d months for the tickets, those of a product and the audit trail', (months) => {
    const refused = (over: Partial<RetentionTerms>) => {
      const retention = DataRetention.none(TEST_TENANT_ID);
      const field = retention.configure(terms(over), 0, ctx()).unwrapErr().field;
      expect(retention.configuredAt).toBeNull();
      expect(retention.pullEvents()).toEqual([]);
      return field;
    };
    expect(refused({ ticketMonths: months })).toBe('ticketMonths');
    expect(refused({ auditMonths: months })).toBe('auditMonths');
    expect(refused({ auditMonths: 120, products: [{ productId: IBUILDER, ticketMonths: months }] })).toBe('products');
  });

  it('never keeps the audit trail less than the tickets, those of any product included', () => {
    const fieldOf = (over: Partial<RetentionTerms>) => DataRetention.none(TEST_TENANT_ID).configure(terms(over), 0, ctx()).unwrapErr().field;
    expect(fieldOf({ ticketMonths: 25 })).toBe('auditMonths');
    expect(fieldOf({ products: [{ productId: IBUILDER, ticketMonths: 60 }] })).toBe('auditMonths');
    expect(DataRetention.none(TEST_TENANT_ID).configure(terms({ auditMonths: 60, products: [{ productId: IBUILDER, ticketMonths: 60 }] }), 0, ctx()).isOk()).toBe(true);
  });

  it('takes one period for each product', () => {
    const twice = [{ productId: IBUILDER, ticketMonths: 6 }, { productId: IBUILDER.toUpperCase(), ticketMonths: 12 }];
    expect(DataRetention.none(TEST_TENANT_ID).configure(terms({ products: twice }), 0, ctx()).unwrapErr().field).toBe('products');
    expect(DataRetention.none(TEST_TENANT_ID).configure(terms({ products: [{ productId: 'ibuilder', ticketMonths: 6 }] }), 0, ctx()).unwrapErr().field).toBe('products');
  });

  it('records how many tickets were confirmed, and each product whose period changed', () => {
    const retention = configured({ auditMonths: 36, products: [{ productId: LEX, ticketMonths: 36 }, { productId: IBUILDER, ticketMonths: 6 }] });
    expect(facts(retention).slice(1)).toEqual([
      { type: 'privacy.product-retention-configured', productId: IBUILDER, payload: { productId: IBUILDER, ticketMonths: 6 } },
      { type: 'privacy.product-retention-configured', productId: LEX, payload: { productId: LEX, ticketMonths: 36 } },
    ]);
    expect(retention.configure(terms({ auditMonths: 36, products: [{ productId: LEX, ticketMonths: 36 }] }), 7, ctx()).unwrap()).toBe(true);
    expect(facts(retention)).toEqual([
      { type: 'privacy.retention-configured', productId: null, payload: { ticketMonths: 24, auditMonths: 36, tickets: 7 } },
      { type: 'privacy.product-retention-configured', productId: IBUILDER, payload: { productId: IBUILDER, ticketMonths: null } }, // as the organization again
    ]);
  });

  it('changes nothing when it is saved as it was', () => {
    const products = [{ productId: IBUILDER, ticketMonths: 6 }, { productId: LEX, ticketMonths: 12 }];
    const retention = configured({ products });
    retention.pullEvents();
    expect(retention.configure(terms({ products: [...products].reverse() }), 3, ctx()).unwrap()).toBe(false);
    expect(retention.pullEvents()).toEqual([]);
  });
});

describe('cutsOf', () => {
  it('says from when each kind of data is over', () => {
    expect(cutsOf(terms({ ticketMonths: 24, auditMonths: 36, products: [{ productId: IBUILDER, ticketMonths: 6 }] }), NOW)).toEqual({
      tickets: { solvedBefore: new Date('2025-03-10T15:00:00.000Z'), discardedBefore: new Date('2026-12-10T15:00:00.000Z'), products: [{ productId: IBUILDER, solvedBefore: new Date('2026-09-10T15:00:00.000Z') }] },
      contactsBefore: new Date('2025-03-10T15:00:00.000Z'),
      eventsBefore: new Date('2026-12-10T15:00:00.000Z'),
      auditBefore: new Date('2024-03-10T15:00:00.000Z'),
    });
  });

  it('ends a period on the last day of a shorter month', () => {
    expect(cutsOf(terms({ ticketMonths: 1 }), new Date('2027-03-31T10:00:00.000Z')).tickets.solvedBefore).toEqual(new Date('2027-02-28T10:00:00.000Z'));
  });
});
