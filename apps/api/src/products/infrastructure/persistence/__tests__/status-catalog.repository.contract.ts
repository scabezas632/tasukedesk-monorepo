import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { StatusCatalog } from '../../../domain/status-catalog.js';
import type { StatusCatalogRepository } from '../../../domain/status-catalog.repository.js';
import { OTHER_TENANT_ID, inTenant, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface StatusCatalogRepositoryWorld {
  readonly repository: StatusCatalogRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function statusCatalogRepositoryContract(make: () => Promise<StatusCatalogRepositoryWorld>): void {
  let world: StatusCatalogRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const seeded = (productId = PRODUCT): StatusCatalog => StatusCatalog.seed(productId, ctx).catalog;
  const stored = async (productId = PRODUCT): Promise<StatusCatalog> => (await world.repository.findByProduct(productId)).unwrap();

  describe('StatusCatalogRepository contract', () => {
    it('persists and reloads every status with its category, role, archived flag and order, and the default', async () => {
      const catalog = seeded();
      const extra = expectOk(catalog.addStatus({ name: 'Esperando proveedor', category: 'WAITING_CUSTOMER' }, ctx));
      expectOk(catalog.archiveStatus(extra, ctx));
      expectOk(await world.repository.save(catalog));
      expect((await stored()).toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
    });

    it('answers None for a product without a catalog', async () => {
      expect((await world.repository.findByProduct('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('persists a later change on top of the stored version', async () => {
      expectOk(await world.repository.save(seeded()));
      const catalog = await stored();
      const next = expectOk(catalog.addStatus({ name: 'Recibido', category: 'NEW' }, ctx));
      expectOk(catalog.setDefaultNewStatus(next, ctx));
      expectOk(await world.repository.save(catalog));
      expect((await stored()).toSnapshot()).toMatchObject({ version: 2, defaultNewStatusId: next });
    });

    it('keeps the catalogs of two products apart', async () => {
      const other = '00000000-0000-7000-8000-0000000000bb';
      expectOk(await world.repository.save(seeded()));
      expectOk(await world.repository.save(seeded(other)));
      expect((await stored(other)).productId).toBe(other);
      expect((await stored()).productId).toBe(PRODUCT);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation for the same product', async () => {
      const catalog = seeded();
      expectOk(await world.repository.save(catalog));
      const [a, b] = [await stored(), await stored()];
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expectErr(await world.repository.save(seeded()), ConcurrencyError); // version 0 again: a second catalog for one product
    });

    // The reason the whole catalog is one aggregate: each admin's change is valid against what they saw, both together
    // would leave WAITING_CUSTOMER without an active status. The version decides: exactly one of them wins.
    it('does not let two admins archive the last two statuses of a category: the second write loses', async () => {
      const first = seeded();
      const waiting = first.toSnapshot().statuses.find((s) => s.category === 'WAITING_CUSTOMER')!.id;
      const extra = expectOk(first.addStatus({ name: 'Esperando proveedor', category: 'WAITING_CUSTOMER' }, ctx));
      expectOk(await world.repository.save(first));
      const [adminA, adminB] = [await stored(), await stored()];
      expectOk(adminA.archiveStatus(waiting, ctx)); // valid for A: "Esperando proveedor" remains
      expectOk(adminB.archiveStatus(extra, ctx)); // valid for B: "Esperando cliente" remains
      expectOk(await world.repository.save(adminA));
      expectErr(await world.repository.save(adminB), ConcurrencyError);
      expect((await stored()).toSnapshot().statuses.filter((s) => s.category === 'WAITING_CUSTOMER' && !s.archived)).toHaveLength(1);
    });

  describe('StatusCatalogRepository isolation between tenants (ADR-0030)', () => {
    it('never reads or updates the catalog of a product of another tenant', async () => {
      expectOk(await world.repository.save(seeded()));
      const catalog = await stored();
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findByProduct(PRODUCT))).isNone()).toBe(true);
      expectErr(await inTenant(OTHER_TENANT_ID, () => { expectOk(catalog.addStatus({ name: 'Robado', category: 'NEW' }, ctx)); return world.repository.save(catalog); }), ConcurrencyError); // changed by an actor of that tenant
      expect((await stored()).toSnapshot().version).toBe(1);
    });
  });
  });
}

export { describe };
