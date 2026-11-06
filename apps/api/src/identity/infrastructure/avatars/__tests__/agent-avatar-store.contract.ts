import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentAvatarStore, NewAvatarKey, NormalizedAvatar } from '../../../application/ports/agent-avatars.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
/** New writes always carry a storage id (R3-optional-storage-id-read-path-unproved). */
const keyOf = (version: number, agentId = ADA, tenantId = TEST_TENANT_ID): NewAvatarKey => ({ tenantId, agentId, version, storageId: '00000000-0000-7000-8000-0000000000e0' });
const avatarOf = (seed: number): NormalizedAvatar => ({ webp256: Uint8Array.of(0x52, 0x49, 0x46, 0x46, seed, 2, 5, 6), webp64: Uint8Array.of(0x52, 0x49, 0x46, 0x46, seed, 6, 4) });

/** What every adapter of `AgentAvatarStore` does (ADR-0102 §2.4), run against each one. */
export function agentAvatarStoreContract(make: () => Promise<AgentAvatarStore> | AgentAvatarStore): void {
  describe('the AgentAvatarStore contract', () => {
    it('keeps both variants of a version and answers each by its size', async () => {
      const store = await make();
      await store.put(keyOf(2), avatarOf(1));
      expect(Buffer.from((await store.open(keyOf(2), 256)).unwrap())).toEqual(Buffer.from(avatarOf(1).webp256));
      expect(Buffer.from((await store.open(keyOf(2), 64)).unwrap())).toEqual(Buffer.from(avatarOf(1).webp64));
    });

    it('answers None for a version, an agent or a tenant it does not hold', async () => {
      const store = await make();
      await store.put(keyOf(2), avatarOf(1));
      expect((await store.open(keyOf(3), 64)).isNone()).toBe(true);
      expect((await store.open(keyOf(2, '00000000-0000-7000-8000-0000000000a2'), 64)).isNone()).toBe(true);
      expect((await store.open(keyOf(2, ADA, OTHER_TENANT_ID), 64)).isNone()).toBe(true);
    });

    it('replaces a version written again (a re-run unit of work)', async () => {
      const store = await make();
      await store.put(keyOf(2), avatarOf(1));
      await store.put(keyOf(2), avatarOf(9));
      expect(Buffer.from((await store.open(keyOf(2), 256)).unwrap())).toEqual(Buffer.from(avatarOf(9).webp256));
    });

    // R3-sweep-version-reuse-race: a rolled-back attempt and the change committed later may share a version; their storage ids keep their bytes apart.
    it('keeps two attempts of one version apart by their storage id, and deletes one alone', async () => {
      const store = await make();
      const rolledBack = { ...keyOf(2), storageId: '00000000-0000-7000-8000-0000000000e1' };
      const committed = { ...keyOf(2), storageId: '00000000-0000-7000-8000-0000000000e2' };
      await store.put(rolledBack, avatarOf(1));
      await store.put(committed, avatarOf(2));
      await store.delete(rolledBack);
      expect((await store.open(rolledBack, 256)).isNone()).toBe(true);
      expect(Buffer.from((await store.open(committed, 256)).unwrap())).toEqual(Buffer.from(avatarOf(2).webp256));
      expect(Buffer.from((await store.open(committed, 64)).unwrap())).toEqual(Buffer.from(avatarOf(2).webp64));
    });

    it('deletes both variants of one version only, and deleting what is not there is no error', async () => {
      const store = await make();
      await store.put(keyOf(2), avatarOf(1));
      await store.put(keyOf(3), avatarOf(2));
      await store.delete(keyOf(2));
      await store.delete(keyOf(7));
      expect((await store.open(keyOf(2), 256)).isNone()).toBe(true);
      expect((await store.open(keyOf(2), 64)).isNone()).toBe(true);
      expect((await store.open(keyOf(3), 64)).isSome()).toBe(true);
    });
  });
}
