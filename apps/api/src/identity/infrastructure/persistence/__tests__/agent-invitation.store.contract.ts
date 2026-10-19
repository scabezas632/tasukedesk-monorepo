import { beforeEach, describe, expect, it } from 'vitest';
import { TTL_SAFE_EPOCH } from '../../../../../test/fakes/fake-clock.js';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AgentInvitation, AgentInvitationStore } from '../../../application/ports/agent-invitations.js';

export interface AgentInvitationStoreWorld {
  readonly store: AgentInvitationStore;
  reset(): Promise<void>;
}

const at = (seconds: number): Date => new Date(TTL_SAFE_EPOCH.getTime() + seconds * 1000);
const LIFETIME = 72 * 3600;
const AGENT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_AGENT = '00000000-0000-7000-8000-0000000000a2';
const ADMIN = '00000000-0000-7000-8000-0000000000a9';
const PROVIDER = '00000000-0000-7000-8000-0000000000c1';
let next = 0x100;
const anId = (): string => `00000000-0000-7000-8000-${(next++).toString(16).padStart(12, '0')}`;

const invitation = (digest: string, agentId = AGENT, issuedAt = 0): AgentInvitation => ({
  digest,
  id: anId(),
  agentId,
  providerId: PROVIDER,
  issuedBy: ADMIN,
  createdAt: at(issuedAt),
  expiresAt: at(issuedAt + LIFETIME),
});

/** The suite both the in-memory and the Mongo store must pass (ADR-0069 §3-§5: one live invitation per agent, valid until it expires, burned once). */
export function agentInvitationStoreContract(make: () => Promise<AgentInvitationStoreWorld>): void {
  let world: AgentInvitationStoreWorld;
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  const issued = async (entry: AgentInvitation): Promise<AgentInvitation> => {
    expect((await world.store.issue(entry)).isOk()).toBe(true);
    return entry;
  };

  describe('AgentInvitationStore contract', () => {
    it('holds an invitation of its organization until it expires', async () => {
      const kept = await issued(invitation('a'.repeat(64)));
      expect((await world.store.findValid('a'.repeat(64), at(1))).unwrap()).toEqual(kept);
      expect((await world.store.findValid('a'.repeat(64), at(LIFETIME))).isNone()).toBe(true);
      expect((await world.store.findValid('b'.repeat(64), at(1))).isNone()).toBe(true);
      expect((await inTenant(OTHER_TENANT_ID, () => world.store.findValid('a'.repeat(64), at(1)))).isNone()).toBe(true);
    });

    it('keeps one invitation per agent: a new one replaces the live one and answers it', async () => {
      const first = await issued(invitation('a'.repeat(64)));
      const replaced = await world.store.issue(invitation('b'.repeat(64), AGENT, 60));
      expect(replaced.unwrap().unwrap()).toEqual(first);
      expect((await world.store.findValid('a'.repeat(64), at(61))).isNone()).toBe(true);
      expect((await world.store.findValid('b'.repeat(64), at(61))).isSome()).toBe(true);
    });

    it('answers nothing replaced for an agent without an invitation, or whose invitation had expired', async () => {
      expect((await world.store.issue(invitation('a'.repeat(64)))).unwrap().isNone()).toBe(true);
      expect((await world.store.issue(invitation('b'.repeat(64), AGENT, LIFETIME))).unwrap().isNone()).toBe(true);
      expect((await world.store.findValid('b'.repeat(64), at(LIFETIME + 1))).isSome()).toBe(true);
    });

    it('never replaces the invitation of another agent, nor of the same agent in another organization', async () => {
      await issued(invitation('a'.repeat(64)));
      await issued(invitation('b'.repeat(64), OTHER_AGENT));
      await inTenant(OTHER_TENANT_ID, () => issued(invitation('c'.repeat(64))));
      expect((await world.store.findValid('a'.repeat(64), at(1))).isSome()).toBe(true);
      expect((await world.store.findValid('b'.repeat(64), at(1))).isSome()).toBe(true);
    });

    it('leaves exactly one live invitation of an agent after two concurrent issues', async () => {
      await Promise.all([world.store.issue(invitation('a'.repeat(64))), world.store.issue(invitation('b'.repeat(64)))]);
      const live = await Promise.all(['a', 'b'].map(async (char) => (await world.store.findValid(char.repeat(64), at(1))).isSome()));
      expect(live.filter(Boolean)).toHaveLength(1);
    });

    it('burns an invitation once, and answers it', async () => {
      const kept = await issued(invitation('a'.repeat(64)));
      expect((await world.store.consume('a'.repeat(64), at(1))).unwrap()).toEqual(kept);
      expect((await world.store.consume('a'.repeat(64), at(1))).isNone()).toBe(true);
      expect((await world.store.findValid('a'.repeat(64), at(1))).isNone()).toBe(true);
    });

    it('burns nothing with an expired invitation, an unknown one or one of another organization', async () => {
      await issued(invitation('a'.repeat(64)));
      expect((await world.store.consume('a'.repeat(64), at(LIFETIME))).isNone()).toBe(true);
      expect((await world.store.consume('z'.repeat(64), at(1))).isNone()).toBe(true);
      expect((await inTenant(OTHER_TENANT_ID, () => world.store.consume('a'.repeat(64), at(1)))).isNone()).toBe(true);
      expect((await world.store.findValid('a'.repeat(64), at(1))).isSome()).toBe(true);
    });

    it('lets exactly one of two concurrent redeems burn an invitation', async () => {
      await issued(invitation('d'.repeat(64)));
      const outcomes = await Promise.all([world.store.consume('d'.repeat(64), at(1)), world.store.consume('d'.repeat(64), at(1))]);
      expect(outcomes.filter((outcome) => outcome.isSome())).toHaveLength(1);
    });

    it('removes the invitation of an agent and answers it while it was live', async () => {
      const kept = await issued(invitation('a'.repeat(64)));
      await issued(invitation('b'.repeat(64), OTHER_AGENT));
      expect((await world.store.removeOf(AGENT, at(1))).unwrap()).toEqual(kept);
      expect((await world.store.findValid('a'.repeat(64), at(1))).isNone()).toBe(true);
      expect((await world.store.removeOf(AGENT, at(1))).isNone()).toBe(true);
      expect((await world.store.findValid('b'.repeat(64), at(1))).isSome()).toBe(true);
    });

    it('answers nothing removed for an expired invitation, nor for an agent of another organization', async () => {
      await issued(invitation('a'.repeat(64)));
      expect((await inTenant(OTHER_TENANT_ID, () => world.store.removeOf(AGENT, at(1)))).isNone()).toBe(true);
      expect((await world.store.findValid('a'.repeat(64), at(1))).isSome()).toBe(true);
      expect((await world.store.removeOf(AGENT, at(LIFETIME))).isNone()).toBe(true);
    });

    it('tells when the live invitation of each agent expires, only for the agents asked and live at the time', async () => {
      const kept = await issued(invitation('a'.repeat(64)));
      await issued(invitation('b'.repeat(64), OTHER_AGENT, -LIFETIME));
      await issued(invitation('c'.repeat(64), anId()));
      await inTenant(OTHER_TENANT_ID, () => issued(invitation('e'.repeat(64), OTHER_AGENT)));
      const expiries = await world.store.expiriesOf([AGENT, OTHER_AGENT], at(1));
      expect([...expiries]).toEqual([[AGENT, kept.expiresAt]]);
      expect((await world.store.expiriesOf([], at(1))).size).toBe(0);
    });
  });
}
