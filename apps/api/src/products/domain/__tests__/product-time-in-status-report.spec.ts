import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidProductDataError } from '../product.errors.js';
import { Product } from '../product.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] },
});
const product = (): Product => {
  const created = expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};

describe('the minimum role that reads the time in status report of a product (ADR-0114 decision 12)', () => {
  it('is PRODUCT_ADMIN for a new product, whatever the CSAT report role is', () => {
    expect(product().timeInStatusReport).toEqual({ minimumRole: 'PRODUCT_ADMIN' });
    expect(product().toSnapshot().timeInStatusReport).toBeNull();
  });

  it('is set, recording each change as the product id only', () => {
    const p = product();
    expectOk(p.configureTimeInStatusReport('SUPERVISOR', ctx));
    expect(p.timeInStatusReport).toEqual({ minimumRole: 'SUPERVISOR' });
    expectOk(p.configureTimeInStatusReport('AGENT', ctx));
    expect(p.timeInStatusReport).toEqual({ minimumRole: 'AGENT' });
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([
      ['products.time-in-status-report-configured', { productId: p.id }],
      ['products.time-in-status-report-configured', { productId: p.id }],
    ]);
  });

  it('does not touch the CSAT report role', () => {
    const p = product();
    const before = p.satisfactionSurvey.reportMinimumRole;
    expectOk(p.configureTimeInStatusReport('AGENT', ctx));
    expect(p.satisfactionSurvey.reportMinimumRole).toBe(before);
  });

  it('changes nothing and records nothing when the role is the same, the default included', () => {
    const p = product();
    expectOk(p.configureTimeInStatusReport('PRODUCT_ADMIN', ctx));
    expect(p.peekEvents()).toEqual([]);
    expectOk(p.configureTimeInStatusReport('SUPERVISOR', ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureTimeInStatusReport('SUPERVISOR', ctx));
    expect(p.peekEvents()).toEqual([]);
  });

  // ADR-0121 covers only the CSAT report: the read-only role is not a minimum role of this one.
  it('refuses VIEWER, the read-only role, changing nothing', () => {
    const p = product();
    const error = expectErr(p.configureTimeInStatusReport('VIEWER', ctx), InvalidProductDataError);
    expect(error.field).toBe('minimumRole');
    expect(p.timeInStatusReport).toEqual({ minimumRole: 'PRODUCT_ADMIN' });
    expect(p.peekEvents()).toEqual([]);
  });

  it('refuses a role that does not exist, changing nothing', () => {
    const p = product();
    const error = expectErr(p.configureTimeInStatusReport('OWNER', ctx), InvalidProductDataError);
    expect(error.field).toBe('minimumRole');
    expect(p.timeInStatusReport).toEqual({ minimumRole: 'PRODUCT_ADMIN' });
    expect(p.peekEvents()).toEqual([]);
  });

  it('survives a round trip through its snapshot, and reads a product stored before it as PRODUCT_ADMIN', () => {
    const p = product();
    expectOk(p.configureTimeInStatusReport('SUPERVISOR', ctx));
    expect(Product.fromSnapshot(p.toSnapshot()).timeInStatusReport).toEqual({ minimumRole: 'SUPERVISOR' });
    const before: Parameters<typeof Product.fromSnapshot>[0] = p.toSnapshot();
    delete (before as { timeInStatusReport?: unknown }).timeInStatusReport;
    expect(Product.fromSnapshot(before).timeInStatusReport).toEqual({ minimumRole: 'PRODUCT_ADMIN' });
  });
});
