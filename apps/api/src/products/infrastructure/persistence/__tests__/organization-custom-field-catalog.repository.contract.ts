import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant, inTenant } from '../../../../../test/support/tenant.js';
import { TenantIsolationError } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { OrganizationCustomFieldCatalog } from '../../../domain/organization-custom-field-catalog.js';
import type { OrganizationCustomFieldCatalogRepository } from '../../../domain/organization-custom-field-catalog.repository.js';

export interface OrganizationCustomFieldCatalogRepositoryWorld {
  readonly repository: OrganizationCustomFieldCatalogRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function organizationCustomFieldCatalogRepositoryContract(make: () => Promise<OrganizationCustomFieldCatalogRepositoryWorld>): void {
  let world: OrganizationCustomFieldCatalogRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const opened = (): OrganizationCustomFieldCatalog => expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
  const stored = async (): Promise<OrganizationCustomFieldCatalog> => (await world.repository.findByTenant(TEST_TENANT_ID)).unwrap();

  /** A catalog with every kind of member: a static SELECT with help, a HOST SELECT, a CONTEXT field and an archived one. */
  const aFullCatalog = (): OrganizationCustomFieldCatalog => {
    const catalog = opened();
    expectOk(catalog.addField({ key: 'plan', label: 'Plan', help: 'Lo contratado', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'enterprise', label: 'Enterprise' }] }, ctx));
    expectOk(catalog.addField({ key: 'project', label: 'Obra', type: 'SELECT', source: 'HOST' }, ctx));
    expectOk(catalog.addField({ key: 'companyId', label: 'Empresa', type: 'NUMBER', fill: 'CONTEXT', trust: 'TOKEN' }, ctx));
    expectOk(catalog.archiveField(expectOk(catalog.addField({ key: 'legacy', label: 'Antiguo', type: 'DATE' }, ctx)), ctx));
    return catalog;
  };

  describe('OrganizationCustomFieldCatalogRepository contract', () => {
    it('persists and reloads every field with its options, fixed parts and archive flag, and the version', async () => {
      const catalog = aFullCatalog();
      expectOk(await world.repository.save(catalog));
      expect((await stored()).toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
    });

    // ADR-0143 §2: the file configuration is shared with every product that adopts the field.
    it('persists and reloads a FILE field with its maxFiles and accepts', async () => {
      const catalog = aFullCatalog();
      const plans = expectOk(catalog.addField({ key: 'plans', label: 'Planos', type: 'FILE', maxFiles: 5, accepts: ['VIDEO', 'IMAGE'] }, ctx));
      expectOk(await world.repository.save(catalog));
      const again = await stored();
      expect(again.toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
      expect(again.field(plans)).toMatchObject({ type: 'FILE', maxFiles: 5, accepts: ['IMAGE', 'VIDEO'] });
      expect(again.fields().find((f) => f.key === 'plan')).not.toHaveProperty('maxFiles');
    });

    // ADR-0120 §2: what every read of a product catalog composes its adopted fields with: the definitions of the tenant of the work in progress.
    it('reads the shared definitions of the current tenant, archived ones included, and none for an organization without a catalog', async () => {
      expect(await world.repository.currentDefinitions()).toEqual([]);
      const catalog = aFullCatalog();
      expectOk(await world.repository.save(catalog));
      expect(await world.repository.currentDefinitions()).toEqual(catalog.fields());
      expect(await inTenant(OTHER_TENANT_ID, () => world.repository.currentDefinitions())).toEqual([]);
    });

    it('answers None for an organization without a catalog', async () => {
      expect((await world.repository.findByTenant(TEST_TENANT_ID)).isNone()).toBe(true);
    });

    it('persists a later change on top of the stored version', async () => {
      expectOk(await world.repository.save(aFullCatalog()));
      const catalog = await stored();
      const plan = catalog.fields()[0];
      expectOk(catalog.changeField(plan?.id ?? '', { label: 'Plan contratado', options: plan?.options ?? [] }, ctx));
      expectOk(await world.repository.save(catalog));
      const again = await stored();
      expect(again.toSnapshot().version).toBe(2);
      expect(again.fields()[0]?.label).toBe('Plan contratado');
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation for the same organization', async () => {
      expectOk(await world.repository.save(aFullCatalog()));
      const [a, b] = [await stored(), await stored()];
      expectOk(a.addField({ key: 'a', label: 'A', type: 'TEXT' }, ctx));
      expectOk(b.addField({ key: 'b', label: 'B', type: 'TEXT' }, ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expectErr(await world.repository.save(aFullCatalog()), ConcurrencyError); // version 0 again: a second catalog for one organization
    });

    // The reason the catalog is one aggregate: each admin's key is free in what they saw; both together would repeat it. The version decides.
    it('does not let two admins add the same key: the second write loses', async () => {
      expectOk(await world.repository.save(opened()));
      const [adminA, adminB] = [await stored(), await stored()];
      expectOk(adminA.addField({ key: 'plan', label: 'Plan', type: 'TEXT' }, ctx));
      expectOk(adminB.addField({ key: 'PLAN', label: 'Plan', type: 'TEXT' }, ctx));
      expectOk(await world.repository.save(adminA));
      expectErr(await world.repository.save(adminB), ConcurrencyError);
      expect((await stored()).fields()).toHaveLength(1);
    });

    it('never reads or updates the catalog of another tenant (ADR-0030)', async () => {
      expectOk(await world.repository.save(aFullCatalog()));
      const catalog = await stored();
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findByTenant(TEST_TENANT_ID))).isNone()).toBe(true);
      await expect(
        inTenant(OTHER_TENANT_ID, () => {
          expectOk(catalog.addField({ key: 'stolen', label: 'X', type: 'TEXT' }, ctx));
          return world.repository.save(catalog);
        }),
      ).rejects.toThrow(TenantIsolationError);
      expect((await stored()).toSnapshot().version).toBe(1);
    });

    // The id of the catalog is the tenant's: a catalog named after another organization is a bug of the caller, refused before anything is written, even a first creation.
    it('refuses a catalog whose id is not the current tenant, a first creation included, writing nothing', async () => {
      const foreign = expectOk(OrganizationCustomFieldCatalog.open(OTHER_TENANT_ID));
      expectOk(foreign.addField({ key: 'plan', label: 'Plan', type: 'TEXT' }, ctx));
      await expect(world.repository.save(foreign)).rejects.toThrow(TenantIsolationError);
      expect((await world.repository.findByTenant(OTHER_TENANT_ID)).isNone()).toBe(true);
      expect((await inTenant(OTHER_TENANT_ID, () => world.repository.findByTenant(OTHER_TENANT_ID))).isNone()).toBe(true);
    });
  });
}

export { describe };
