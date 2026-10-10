import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import { TenantSlugTakenError } from '../../../domain/tenant.errors.js';
import { ReservedTenantSlugs, Tenant } from '../../../domain/tenant.js';
import type { TenantRepository } from '../../../domain/tenant.repository.js';

export interface TenantRepositoryWorld {
  readonly repository: TenantRepository;
  reset(): Promise<void>;
}

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function tenantRepositoryContract(make: () => Promise<TenantRepositoryWorld>): void {
  let world: TenantRepositoryWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const aTenant = (slug = 'acme', id: TenantId = TEST_TENANT_ID): Tenant => expectOk(Tenant.create({ id, slug, name: 'Acme Corp' }, ReservedTenantSlugs.of([])));

  describe('TenantRepository contract', () => {
    it('persists and reloads every field with the version, by id and by slug', async () => {
      const tenant = aTenant();
      expectOk(await world.repository.save(tenant));
      const expected = { ...tenant.toSnapshot(), version: 1 };
      expect((await world.repository.findById(TEST_TENANT_ID)).unwrap().toSnapshot()).toEqual(expected);
      expect((await world.repository.findBySlug('acme')).unwrap().toSnapshot()).toEqual(expected);
    });

    it('persists and reloads the database of its own a tenant lives in (ADR-0030 §2)', async () => {
      const tenant = expectOk(Tenant.create({ id: OTHER_TENANT_ID, slug: 'globex', name: 'Globex', database: 'tenant_globex' }, ReservedTenantSlugs.of([])));
      expectOk(await world.repository.save(tenant));
      expect((await world.repository.findById(OTHER_TENANT_ID)).unwrap().location).toEqual({ kind: 'DATABASE', database: 'tenant_globex' });
      expectOk(await world.repository.save(aTenant()));
      expect((await world.repository.findById(TEST_TENANT_ID)).unwrap().location).toEqual({ kind: 'SHARED' });
    });

    it('answers None for an unknown id or slug', async () => {
      expectOk(await world.repository.save(aTenant()));
      expect((await world.repository.findById(OTHER_TENANT_ID)).isNone()).toBe(true);
      expect((await world.repository.findBySlug('globex')).isNone()).toBe(true);
    });

    it('refuses a second creation of the same id as a concurrency conflict', async () => {
      expectOk(await world.repository.save(aTenant('acme')));
      expectErr(await world.repository.save(aTenant('globex')), ConcurrencyError);
      expect((await world.repository.findBySlug('globex')).isNone()).toBe(true);
    });

    it('refuses a slug another tenant has, so a subdomain is never shared (ADR-0030 §7)', async () => {
      expectOk(await world.repository.save(aTenant('acme', TEST_TENANT_ID)));
      expectErr(await world.repository.save(aTenant('acme', OTHER_TENANT_ID)), TenantSlugTakenError);
      expect((await world.repository.findById(OTHER_TENANT_ID)).isNone()).toBe(true);
    });
  });
}

export { describe };
