import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../product.js';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] },
});
const product = (): Product => expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, ctx));

/** Nobody sets it since ADR-0192 §8: it is what a product stored before. */
describe('the minimum role that reads the figures of the time in status of a product (ADR-0114 decision 12)', () => {
  it('is PRODUCT_ADMIN for a new product, and for one stored before there was such a role', () => {
    expect(product().timeInStatusReport).toEqual({ minimumRole: 'PRODUCT_ADMIN' });
    expect(product().toSnapshot().timeInStatusReport).toBeNull();
    const before: Parameters<typeof Product.fromSnapshot>[0] = product().toSnapshot();
    delete (before as { timeInStatusReport?: unknown }).timeInStatusReport;
    expect(Product.fromSnapshot(before).timeInStatusReport).toEqual({ minimumRole: 'PRODUCT_ADMIN' });
  });

  it('is the one its PRODUCT_ADMIN set, and survives a round trip through its snapshot', () => {
    const stored = Product.fromSnapshot({ ...product().toSnapshot(), timeInStatusReport: { minimumRole: 'SUPERVISOR' } });
    expect(Product.fromSnapshot(stored.toSnapshot()).timeInStatusReport).toEqual({ minimumRole: 'SUPERVISOR' });
  });
});
