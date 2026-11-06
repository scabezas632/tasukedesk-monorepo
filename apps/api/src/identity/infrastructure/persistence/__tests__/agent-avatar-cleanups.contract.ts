import { beforeEach, describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentAvatarCleanups, AgentAvatarKey } from '../../../application/ports/agent-avatars.js';

const ADA = '00000000-0000-7000-8000-0000000000a1';
const GRACE = '00000000-0000-7000-8000-0000000000a2';
const keyOf = (agentId: string, version: number): AgentAvatarKey => ({ tenantId: TEST_TENANT_ID, agentId, version });
const at = (minute: number): Date => new Date(Date.UTC(2026, 10, 6, 12, minute));

/** What every adapter of `AgentAvatarCleanups` does (ADR-0102 §9.3), run against each one. */
export function agentAvatarCleanupsContract(make: () => Promise<{ readonly cleanups: AgentAvatarCleanups; readonly reset: () => Promise<void> }>): void {
  describe('the AgentAvatarCleanups contract', () => {
    let cleanups: AgentAvatarCleanups;
    beforeEach(async () => {
      const made = await make();
      await made.reset();
      cleanups = made.cleanups;
    });

    it('answers the keys noted before a date, oldest first and at most the limit', async () => {
      await cleanups.note(keyOf(ADA, 3), at(5));
      await cleanups.note(keyOf(GRACE, 1), at(1));
      await cleanups.note(keyOf(ADA, 4), at(9));
      expect(await cleanups.due(at(9), 10)).toEqual([keyOf(GRACE, 1), keyOf(ADA, 3)]);
      expect(await cleanups.due(at(10), 1)).toEqual([keyOf(GRACE, 1)]);
    });

    it('keeps the earliest date of a key noted twice, once', async () => {
      await cleanups.note(keyOf(ADA, 3), at(5));
      await cleanups.note(keyOf(ADA, 3), at(8));
      await cleanups.note(keyOf(ADA, 3), at(2));
      expect(await cleanups.due(at(3), 10)).toEqual([keyOf(ADA, 3)]);
      expect((await cleanups.oldest()).unwrap()).toEqual(at(2));
    });

    it('keeps two attempts of one version apart by their storage id, and forgets one alone', async () => {
      const first = { ...keyOf(ADA, 3), storageId: '00000000-0000-7000-8000-0000000000e1' };
      const second = { ...keyOf(ADA, 3), storageId: '00000000-0000-7000-8000-0000000000e2' };
      await cleanups.note(first, at(1));
      await cleanups.note(second, at(2));
      await cleanups.note(keyOf(ADA, 3), at(3));
      expect(await cleanups.due(at(9), 10)).toEqual([first, second, keyOf(ADA, 3)]);
      await cleanups.forget(first);
      expect(await cleanups.due(at(9), 10)).toEqual([second, keyOf(ADA, 3)]);
    });

    it('forgets a key, and forgetting one that is not there is no error', async () => {
      await cleanups.note(keyOf(ADA, 3), at(5));
      await cleanups.forget(keyOf(ADA, 3));
      await cleanups.forget(keyOf(ADA, 9));
      expect(await cleanups.due(at(59), 10)).toEqual([]);
      expect((await cleanups.oldest()).isNone()).toBe(true);
    });
  });
}
