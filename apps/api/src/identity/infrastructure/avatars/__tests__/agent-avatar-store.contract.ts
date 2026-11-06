import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentAvatarKey, AgentAvatarStore, NormalizedAvatar } from '../../../application/ports/agent-avatars.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const keyOf = (version: number, agentId = ADA, tenantId = TEST_TENANT_ID): AgentAvatarKey => ({ tenantId, agentId, version });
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
