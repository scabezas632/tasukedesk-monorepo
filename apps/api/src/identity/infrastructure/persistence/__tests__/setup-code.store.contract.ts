import { beforeEach, describe, expect, it } from 'vitest';
import { TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { TenantId } from '../../../../shared/kernel/tenant-id.js';
import type { SetupCodeEntry, SetupCodeStore } from '../../../application/ports/setup-codes.js';

export interface SetupCodeStoreWorld {
  readonly store: SetupCodeStore;
  reset(): Promise<void>;
}

const at = (seconds: number): Date => new Date(TTL_SAFE_EPOCH.getTime() + seconds * 1000);
const code = (hash: string, tenantId: TenantId = TEST_TENANT_ID): SetupCodeEntry => ({ hash, tenantId, createdAt: at(0), expiresAt: at(86_400) });

/** The suite both the in-memory and the Mongo store must pass (ADR-0052 §4: valid until it expires, a claim burns every code of the organization, once). */
export function setupCodeStoreContract(make: () => Promise<SetupCodeStoreWorld>): void {
  let world: SetupCodeStoreWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  describe('SetupCodeStore contract', () => {
    it('holds a code of its organization until it expires', async () => {
      await world.store.add(code('a'.repeat(64)));
      expect(await world.store.isValid('a'.repeat(64), TEST_TENANT_ID, at(1))).toBe(true);
      expect(await world.store.isValid('a'.repeat(64), OTHER_TENANT_ID, at(1))).toBe(false);
      expect(await world.store.isValid('a'.repeat(64), TEST_TENANT_ID, at(86_400))).toBe(false);
      expect(await world.store.isValid('b'.repeat(64), TEST_TENANT_ID, at(1))).toBe(false);
    });

    it('burns every code of the organization with one of them, and none of another organization', async () => {
      await world.store.add(code('a'.repeat(64)));
      await world.store.add(code('b'.repeat(64)));
      await world.store.add(code('c'.repeat(64), OTHER_TENANT_ID));
      expect(await world.store.consume('b'.repeat(64), TEST_TENANT_ID, at(1))).toBe(true);
      expect(await world.store.isValid('a'.repeat(64), TEST_TENANT_ID, at(1))).toBe(false);
      expect(await world.store.consume('b'.repeat(64), TEST_TENANT_ID, at(1))).toBe(false);
      expect(await world.store.isValid('c'.repeat(64), OTHER_TENANT_ID, at(1))).toBe(true);
    });

    it('burns nothing with an expired code, an unknown one or one of another organization', async () => {
      await world.store.add(code('a'.repeat(64)));
      expect(await world.store.consume('a'.repeat(64), TEST_TENANT_ID, at(86_400))).toBe(false);
      expect(await world.store.consume('z'.repeat(64), TEST_TENANT_ID, at(1))).toBe(false);
      expect(await world.store.consume('a'.repeat(64), OTHER_TENANT_ID, at(1))).toBe(false);
      expect(await world.store.isValid('a'.repeat(64), TEST_TENANT_ID, at(1))).toBe(true);
    });

    it('lets exactly one of two concurrent claims burn a code', async () => {
      await world.store.add(code('d'.repeat(64)));
      const outcomes = await Promise.all([world.store.consume('d'.repeat(64), TEST_TENANT_ID, at(1)), world.store.consume('d'.repeat(64), TEST_TENANT_ID, at(1))]);
      expect(outcomes.filter(Boolean)).toHaveLength(1);
    });

    it('forgets every code of the organization when it is cleared', async () => {
      await world.store.add(code('a'.repeat(64)));
      await world.store.add(code('c'.repeat(64), OTHER_TENANT_ID));
      await world.store.clear(TEST_TENANT_ID);
      expect(await world.store.isValid('a'.repeat(64), TEST_TENANT_ID, at(1))).toBe(false);
      expect(await world.store.isValid('c'.repeat(64), OTHER_TENANT_ID, at(1))).toBe(true);
    });
  });
}
