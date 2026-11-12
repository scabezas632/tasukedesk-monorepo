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
const product = (): Product => {
  const created = expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};

describe('whether a product receives internal requests (ADR-0110 §1)', () => {
  it('is off for a new product', () => {
    expect(product().receivesInternalRequests).toBe(false);
    expect(product().toSnapshot().receivesInternalRequests).toBe(false);
  });

  it('is turned on and off, recording each change', () => {
    const p = product();
    p.configureInternalRequests(true, ctx);
    expect(p.receivesInternalRequests).toBe(true);
    p.configureInternalRequests(false, ctx);
    expect(p.receivesInternalRequests).toBe(false);
    expect(p.peekEvents().map((e) => [e.type, e.payload])).toEqual([
      ['products.internal-requests-configured', { productId: p.id }],
      ['products.internal-requests-configured', { productId: p.id }],
    ]);
  });

  it('changes nothing and records nothing when the value is the same', () => {
    const p = product();
    p.configureInternalRequests(false, ctx);
    expect(p.peekEvents()).toEqual([]);
    p.configureInternalRequests(true, ctx);
    p.acknowledgeEvents(p.peekEvents());
    p.configureInternalRequests(true, ctx);
    expect(p.peekEvents()).toEqual([]);
  });

  it('survives a round trip through its snapshot, and reads a product stored before it as off', () => {
    const p = product();
    p.configureInternalRequests(true, ctx);
    expect(Product.fromSnapshot(p.toSnapshot()).receivesInternalRequests).toBe(true);
    const before: Parameters<typeof Product.fromSnapshot>[0] = p.toSnapshot();
    delete (before as { receivesInternalRequests?: unknown }).receivesInternalRequests; // a product stored before ADR-0110
    expect(Product.fromSnapshot(before).receivesInternalRequests).toBe(false);
  });
});
