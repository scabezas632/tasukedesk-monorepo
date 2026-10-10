import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ActorRef } from '../../../kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import { TenantIsolationError } from '../../persistence/tenant-scoped-collection.js';
import { TenantCheckedDomainContextFactory } from '../tenant-checked-domain-context.factory.js';
import { TenantContext, TenantContextError } from '../tenant-context.js';

const agentOf = (tenantId: typeof TEST_TENANT_ID): ActorRef => ({ type: 'AGENT', tenantId, agentId: '00000000-0000-7000-8000-0000000000a1', platformAdmin: true, memberships: [], teamIds: [] });
const systemOf = (tenantId: typeof TEST_TENANT_ID): ActorRef => ({ type: 'SYSTEM', tenantId, reason: 'test' });

/**
 * ADR-0030, tenant before product: every use case builds its DomainContext here, so an actor whose tenant is not the one of the work in progress is refused before
 * any policy or aggregate runs. The policies compare product and team ids only; this is the check that makes those ids mean "of this tenant".
 */
describe('TenantCheckedDomainContextFactory', () => {
  const tenants = new TenantContext();
  const factory = new TenantCheckedDomainContextFactory(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()), tenants);

  it.each([
    ['an agent', agentOf],
    ['the system', systemOf],
  ])('builds the context of %s acting in its own tenant', (_, actorOf) => {
    const ctx = tenants.run(TEST_TENANT_ID, () => factory.create({ actor: actorOf(TEST_TENANT_ID) }));
    expect(ctx.tenantId).toBe(TEST_TENANT_ID);
  });

  it.each([
    ['an agent', agentOf],
    ['the system', systemOf],
  ])('refuses %s of one tenant inside another tenant’s work (fails closed, names no tenant)', (_, actorOf) => {
    const attempt = () => tenants.run(OTHER_TENANT_ID, () => factory.create({ actor: actorOf(TEST_TENANT_ID) }));
    expect(attempt).toThrow(TenantIsolationError);
    expect(attempt).not.toThrow(new RegExp(`${TEST_TENANT_ID}|${OTHER_TENANT_ID}`));
  });

  it('fails closed without a tenant in context: never a default', () => {
    expect(() => factory.create({ actor: agentOf(TEST_TENANT_ID) })).toThrow(TenantContextError);
  });
});
