import { describe, expect, it } from 'vitest';
import { ResolveContact } from '../src/contacts/application/resolve-contact.js';
import { TenantIsolationError } from '../src/shared/infrastructure/persistence/tenant-scoped-collection.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { AddInternalNote } from '../src/ticketing/application/add-internal-note.js';
import { twoTenantWorld } from './support/two-tenant-world.js';
import type { Tenant } from './support/two-tenant-world.js';

/** Runs `work` in B's app inside B's tenant, with B's providers as they are (no test proxy). */
const inB = <T>(b: Tenant, work: () => Promise<T>): Promise<T> => b.app.app.get<TenantContext>(TENANT_CONTEXT, { strict: false }).run(b.tenantId, work);

/**
 * ADR-0030, tenant before product (user decision on S4 finding 1): the policies compare product and team ids only, so an actor of A forged with B's product and team,
 * executed INSIDE B's tenant with B's ids, would pass every policy. The tenant of the actor must be the tenant of the work: the DomainContext factory and the
 * AggregateWriter refuse it, fail closed, and nothing of B changes.
 */
describe('an actor of another tenant inside a tenant’s work (ADR-0030)', () => {
  const world = twoTenantWorld();
  const forgedOfA = (a: Tenant, b: Tenant): ActorRef => ({
    type: 'AGENT',
    tenantId: a.tenantId,
    agentId: a.bossId,
    tenantAdmin: true,
    memberships: [{ productId: b.productId, role: 'PRODUCT_ADMIN' }],
    teamIds: [b.helpDeskId],
  });

  it('a write: an agent of A with B’s role and team adds no note to B’s ticket', async () => {
    const { a, b } = world;
    const before = await world.snapshotOf(b.tenantId);
    await expect(inB(b, () => b.app.app.get(AddInternalNote, { strict: false }).execute({ bodyFormat: 'PLAIN', actor: forgedOfA(a, b), ticketId: b.ticketId, body: 'Smuggled note' }))).rejects.toThrow(TenantIsolationError);
    expect(await world.snapshotOf(b.tenantId)).toEqual(before);
  });

  it('the system of A resolves no contact of B (SYSTEM actors carry a tenant too)', async () => {
    const { a, b } = world;
    const before = await world.snapshotOf(b.tenantId);
    const command = { actor: { type: 'SYSTEM', tenantId: a.tenantId, reason: 'contact-authentication' } as const, systemUser: { productId: b.productId, externalUserId: 'smuggled', email: 'smuggled@customer.example.com', displayName: 'Smuggled' } };
    await expect(inB(b, () => b.app.app.get(ResolveContact, { strict: false }).execute(command))).rejects.toThrow(TenantIsolationError);
    expect(await world.snapshotOf(b.tenantId)).toEqual(before);
  });

  it('the same note by B’s own boss inside B is written: the refusal is the tenant, not the ids', async () => {
    const { b } = world;
    const actor: ActorRef = { type: 'AGENT', tenantId: b.tenantId, agentId: b.bossId, tenantAdmin: true, memberships: [{ productId: b.productId, role: 'PRODUCT_ADMIN' }], teamIds: [b.helpDeskId] };
    const result = await inB(b, () => b.app.app.get(AddInternalNote, { strict: false }).execute({ bodyFormat: 'PLAIN', actor, ticketId: b.ticketId, body: 'A note of B' }));
    expect(result.isOk()).toBe(true);
  });
});
