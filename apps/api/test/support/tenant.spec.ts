import { describe, expect, it } from 'vitest';
import { TenantContext } from '../../src/shared/infrastructure/tenancy/tenant-context.js';
import { DefaultDomainContextFactory } from '../../src/shared/kernel/domain-context.js';
import type { TenantId } from '../../src/shared/kernel/tenant-id.js';
import { FakeClock } from '../fakes/fake-clock.js';
import { FakeIdGenerator } from '../fakes/fake-id-generator.js';
import { contextOfCurrentTenant, inTenant, inTestTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from './tenant.js';

describe('inTestTenant', () => {
  const tenants = new TenantContext();
  const probe = { tenant: (): TenantId => tenants.current(), label: 'probe' };

  it('runs a method called outside any tenant inside the test tenant', () => {
    expect(inTestTenant(probe, tenants).tenant()).toBe(TEST_TENANT_ID);
  });

  it('runs a method called in an open request that no guard stamped yet inside the test tenant', () => {
    expect(tenants.open(() => inTestTenant(probe, tenants).tenant())).toBe(TEST_TENANT_ID);
  });

  it('keeps a method called inside another tenant in that tenant', () => {
    expect(tenants.run(OTHER_TENANT_ID, () => inTestTenant(probe, tenants).tenant())).toBe(OTHER_TENANT_ID);
  });

  it('hands over properties that are not methods untouched', () => {
    expect(inTestTenant(probe, tenants).label).toBe('probe');
  });
});

describe('contextOfCurrentTenant', () => {
  const base = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({
    actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' },
    correlationId: 'correlation',
    causationId: 'causation',
  });

  it('reads the tenant and the actor from the tenant the test runs in, each time', () => {
    const ctx = contextOfCurrentTenant(base);
    expect([ctx.tenantId, ctx.actor.tenantId]).toEqual([TEST_TENANT_ID, TEST_TENANT_ID]);
    expect(inTenant(OTHER_TENANT_ID, () => [ctx.tenantId, ctx.actor.tenantId])).toEqual([OTHER_TENANT_ID, OTHER_TENANT_ID]);
  });

  // F8: a context copied with a spread (or serialized) keeps every field of the base, not only the two it reads from the tenant.
  it('keeps every field of the base as its own, so a spread or a JSON copy loses none', () => {
    const ctx = contextOfCurrentTenant(base);
    const expected = { actor: base.actor, tenantId: TEST_TENANT_ID, now: base.now, correlationId: 'correlation', causationId: 'causation' };
    expect({ ...ctx }).toMatchObject(expected);
    expect(typeof { ...ctx }.nextId).toBe('function');
    expect(JSON.parse(JSON.stringify(ctx))).toEqual({ ...expected, now: base.now.toISOString() });
  });
});
