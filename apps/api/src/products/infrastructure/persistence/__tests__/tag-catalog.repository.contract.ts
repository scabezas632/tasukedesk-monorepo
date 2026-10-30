import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant, inTenant } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { TagCatalog } from '../../../domain/tag-catalog.js';
import type { TagCatalogRepository } from '../../../domain/tag-catalog.repository.js';

export interface TagCatalogRepositoryWorld {
  readonly repository: TagCatalogRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ff';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function tagCatalogRepositoryContract(make: () => Promise<TagCatalogRepositoryWorld>): void {
  let world: TagCatalogRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const opened = (productId = PRODUCT): TagCatalog => expectOk(TagCatalog.open(productId));
  const stored = async (productId = PRODUCT): Promise<TagCatalog> => (await world.repository.findByProduct(productId)).unwrap();

  /** A stored catalog with "Churn" (red) and "Migración" (no color); answers the ids. */
  const aStoredCatalog = async (): Promise<{ churn: string; migration: string }> => {
    const catalog = opened();
    const churn = expectOk(catalog.addTag({ name: 'Churn', color: 'red' }, ctx));
    const migration = expectOk(catalog.addTag({ name: 'Migración', color: null }, ctx));
    expectOk(await world.repository.save(catalog));
    return { churn, migration };
  };

  describe('TagCatalogRepository contract', () => {
    it('persists and reloads every tag with its name, color, archived flag and order, and the version', async () => {
      const catalog = opened();
      expectOk(catalog.addTag({ name: 'Churn', color: 'red' }, ctx));
      const old = expectOk(catalog.addTag({ name: 'Viejo', color: null }, ctx));
      expectOk(catalog.archiveTag(old, ctx));
      expectOk(await world.repository.save(catalog));
      expect((await stored()).toSnapshot()).toEqual({ ...catalog.toSnapshot(), version: 1 });
    });

    it('finds the catalog by the id of any of its tags, and answers None for an unknown product or tag', async () => {
      const { churn, migration } = await aStoredCatalog();
      expect((await world.repository.findByTag(churn)).unwrap().productId).toBe(PRODUCT);
      expect((await world.repository.findByTag(migration)).unwrap().tag(migration)?.color).toBeNull();
      expect((await world.repository.findByTag(GHOST)).isNone()).toBe(true);
      expect((await world.repository.findByProduct(GHOST)).isNone()).toBe(true);
    });

    it('persists a later change on top of the stored version', async () => {
      const { churn } = await aStoredCatalog();
      const catalog = await stored();
      expectOk(catalog.recolorTag(churn, 'blue', ctx));
      expectOk(await world.repository.save(catalog));
      expect((await stored()).toSnapshot()).toMatchObject({ version: 2 });
      expect((await stored()).tag(churn)?.color).toBe('blue');
    });

    it('keeps the catalogs of two products apart', async () => {
      await aStoredCatalog();
      const other = opened(OTHER_PRODUCT);
      const tag = expectOk(other.addTag({ name: 'Churn', color: null }, ctx));
      expectOk(await world.repository.save(other));
      expect((await world.repository.findByTag(tag)).unwrap().productId).toBe(OTHER_PRODUCT);
      expect((await stored()).tags()).toHaveLength(2);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation for the same product', async () => {
      await aStoredCatalog();
      const [a, b] = [await stored(), await stored()];
      expectOk(a.addTag({ name: 'A', color: null }, ctx));
      expectOk(b.addTag({ name: 'B', color: null }, ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      const second = opened();
      expectOk(second.addTag({ name: 'C', color: null }, ctx));
      expectErr(await world.repository.save(second), ConcurrencyError);
    });

    // The reason the catalog is one aggregate (ADR-0091 §1): each name is free against what its admin saw; both together would be "Ventas" and "VENTAS".
    it('does not let two admins add the same name: the second write loses', async () => {
      await aStoredCatalog();
      const [adminA, adminB] = [await stored(), await stored()];
      expectOk(adminA.addTag({ name: 'Ventas', color: null }, ctx));
      expectOk(adminB.addTag({ name: 'VENTAS', color: null }, ctx));
      expectOk(await world.repository.save(adminA));
      expectErr(await world.repository.save(adminB), ConcurrencyError);
    });
  });

  describe('TagCatalogRepository isolation between tenants (ADR-0030)', () => {
    it('never reads, finds by a tag or updates the catalog of a product of another tenant', async () => {
      const { churn } = await aStoredCatalog();
      const catalog = await stored();
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findByProduct(PRODUCT)).isNone()).toBe(true);
        expect((await world.repository.findByTag(churn)).isNone()).toBe(true);
        expectOk(catalog.addTag({ name: 'Robado', color: null }, ctx));
        expectErr(await world.repository.save(catalog), ConcurrencyError);
      });
      expect((await stored()).toSnapshot().version).toBe(1);
    });
  });
}

export { describe };
