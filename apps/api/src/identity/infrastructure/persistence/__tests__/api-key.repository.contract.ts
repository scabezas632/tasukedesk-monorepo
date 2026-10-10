import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { ApiKey } from '../../../domain/api-key.js';
import type { ApiKeyRepository } from '../../../domain/api-key.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface ApiKeyRepositoryWorld {
  readonly repository: ApiKeyRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADMIN = '00000000-0000-7000-8000-00000000ad01';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function apiKeyRepositoryContract(make: () => Promise<ApiKeyRepositoryWorld>): void {
  let world: ApiKeyRepositoryWorld;
  let ctx: DomainContext;
  let counter = 0;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aKey = (): ApiKey => {
    counter += 1;
    const prefix = counter.toString(16).padStart(16, '0');
    return expectOk(ApiKey.issue({ productId: PRODUCT, label: 'Backoffice', scopes: ['tickets:read', 'analytics:read'], prefix, secretHash: 'b'.repeat(64), createdBy: ADMIN }, ctx));
  };
  const stored = async (key: ApiKey): Promise<ApiKey> => (await world.repository.findById(key.id)).unwrap();

  describe('ApiKeyRepository contract', () => {
    it('persists and reloads every field with the version', async () => {
      const key = aKey();
      expectOk(await world.repository.save(key));
      expect((await stored(key)).toSnapshot()).toEqual({ ...key.toSnapshot(), version: 1 });
    });

    it('finds a key by its lookup prefix, and answers None for an unknown id or prefix', async () => {
      const key = aKey();
      await world.repository.save(key);
      expect((await world.repository.findByPrefix(key.toSnapshot().prefix)).unwrap().id).toBe(key.id);
      expect((await world.repository.findByPrefix('ffffffffffffffff')).isNone()).toBe(true);
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and keeps the stored state', async () => {
      const key = aKey();
      await world.repository.save(key);
      const [a, b] = [await stored(key), await stored(key)];
      expectOk(a.revoke(ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(key)).isActive()).toBe(false);
    });

    describe('touchLastUsed (no version, no event: a revocation is never lost to a use)', () => {
      const T0 = new Date('2026-06-01T12:00:00.000Z');
      const T1 = new Date('2026-06-01T12:05:00.000Z');

      it('sets lastUsedAt when it was never used', async () => {
        const key = aKey();
        await world.repository.save(key);
        await world.repository.touchLastUsed(key.id, T0, new Date(T0.getTime() - 60_000));
        expect((await stored(key)).toSnapshot()).toMatchObject({ lastUsedAt: T0, version: 1 });
      });

      it('moves it only when the stored value is older than the threshold', async () => {
        const key = aKey();
        await world.repository.save(key);
        await world.repository.touchLastUsed(key.id, T0, new Date(0));
        await world.repository.touchLastUsed(key.id, new Date(T0.getTime() + 30_000), new Date(T0.getTime() - 30_000)); // stored value is newer than the threshold
        expect((await stored(key)).toSnapshot().lastUsedAt).toEqual(T0);
        await world.repository.touchLastUsed(key.id, T1, new Date(T0.getTime() + 1));
        expect((await stored(key)).toSnapshot().lastUsedAt).toEqual(T1);
      });

      it('does not bump the version, so a concurrent revocation still saves', async () => {
        const key = aKey();
        await world.repository.save(key);
        const loaded = await stored(key);
        await world.repository.touchLastUsed(key.id, T0, new Date(0));
        expectOk(loaded.revoke(ctx));
        expectOk(await world.repository.save(loaded));
        expect((await stored(key)).toSnapshot()).toMatchObject({ lastUsedAt: T0, version: 2 });
        expect((await stored(key)).isActive()).toBe(false);
      });

      it('ignores an unknown key', async () => {
        await expect(world.repository.touchLastUsed('00000000-0000-7000-8000-0000000000ff', T0, T0)).resolves.toBeUndefined();
      });
    });

  describe('ApiKeyRepository isolation between tenants (ADR-0030)', () => {
    it('never finds, touches or updates a key of another tenant', async () => {
      const key = aKey();
      expectOk(await world.repository.save(key));
      const loaded = await stored(key);
      const prefix = key.toSnapshot().prefix;
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findById(key.id)).isNone()).toBe(true);
        expect((await world.repository.findByPrefix(prefix)).isNone()).toBe(true);
        await world.repository.touchLastUsed(key.id, new Date('2026-06-01T13:00:00.000Z'), new Date('2026-06-01T13:00:00.000Z'));
        expectOk(loaded.revoke(ctx));
        expectErr(await world.repository.save(loaded), ConcurrencyError);
      });
      expect((await stored(key)).toSnapshot()).toMatchObject({ lastUsedAt: null, revokedAt: null, version: 1 });
    });
  });
  });
}
