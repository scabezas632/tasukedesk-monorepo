import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { PersonalAccessToken } from '../../../domain/personal-access-token.js';
import type { PersonalAccessTokenRepository } from '../../../domain/personal-access-token.repository.js';

export interface PersonalAccessTokenRepositoryWorld {
  readonly repository: PersonalAccessTokenRepository;
  reset(): Promise<void>;
}

export const AGENT_A = '00000000-0000-7000-8000-00000000a901';
export const AGENT_B = '00000000-0000-7000-8000-00000000a902';
export const NOW = new Date('2026-06-01T12:00:00.000Z');

export interface TokenSeed {
  readonly agentId?: string;
  readonly name?: string;
  readonly expiresAt?: Date | null;
  readonly secretHash?: string;
}

/** Builds tokens with a distinct prefix and hash each, as random secrets are (the hash is unique in the directory). */
export function tokenFactory(ctx: () => DomainContext): (seed?: TokenSeed) => PersonalAccessToken {
  let counter = 0;
  return (seed = {}) => {
    counter += 1;
    const unique = counter.toString(16).padStart(16, '0');
    return expectOk(
      PersonalAccessToken.issue(
        { agentId: seed.agentId ?? AGENT_A, name: seed.name ?? 'deploy script', prefix: unique, secretHash: seed.secretHash ?? `${'b'.repeat(48)}${unique}`, expiresAt: seed.expiresAt === undefined ? new Date('2026-09-01T00:00:00.000Z') : seed.expiresAt },
        ctx(),
      ),
    );
  };
}

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function personalAccessTokenRepositoryContract(make: () => Promise<PersonalAccessTokenRepositoryWorld>): void {
  let world: PersonalAccessTokenRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aToken = tokenFactory(() => ctx);
  const stored = async (token: PersonalAccessToken): Promise<PersonalAccessToken> => (await world.repository.findById(token.id)).unwrap();

  describe('PersonalAccessTokenRepository contract', () => {
    it('persists and reloads every field with the version', async () => {
      const token = aToken();
      expectOk(await world.repository.save(token));
      expect((await stored(token)).toSnapshot()).toEqual({ ...token.toSnapshot(), version: 1 });
    });

    it('persists a token with no expiry as no expiry', async () => {
      const token = aToken({ expiresAt: null });
      expectOk(await world.repository.save(token));
      expect((await stored(token)).toSnapshot().expiresAt).toBeNull();
    });

    it('finds a token by its lookup prefix, and answers None for an unknown id or prefix', async () => {
      const token = aToken();
      await world.repository.save(token);
      expect((await world.repository.findByPrefix(token.toSnapshot().prefix)).unwrap().id).toBe(token.id);
      expect((await world.repository.findByPrefix('ffffffffffffffff')).isNone()).toBe(true);
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and keeps the stored state', async () => {
      const token = aToken();
      await world.repository.save(token);
      const [a, b] = [await stored(token), await stored(token)];
      expectOk(a.revoke(ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(token)).isRevoked()).toBe(true);
    });

    describe('touchLastUsed (no version, no event: a revocation is never lost to a use)', () => {
      const T0 = new Date('2026-06-01T12:00:00.000Z');
      const T1 = new Date('2026-06-01T12:05:00.000Z');

      it('sets lastUsedAt when it was never used', async () => {
        const token = aToken();
        await world.repository.save(token);
        await world.repository.touchLastUsed(token.id, T0, new Date(T0.getTime() - 60_000));
        expect((await stored(token)).toSnapshot()).toMatchObject({ lastUsedAt: T0, version: 1 });
      });

      it('moves it only when the stored value is older than the threshold', async () => {
        const token = aToken();
        await world.repository.save(token);
        await world.repository.touchLastUsed(token.id, T0, new Date(0));
        await world.repository.touchLastUsed(token.id, new Date(T0.getTime() + 30_000), new Date(T0.getTime() - 30_000)); // stored value is newer than the threshold
        expect((await stored(token)).toSnapshot().lastUsedAt).toEqual(T0);
        await world.repository.touchLastUsed(token.id, T1, new Date(T0.getTime() + 1));
        expect((await stored(token)).toSnapshot().lastUsedAt).toEqual(T1);
      });

      it('does not bump the version, so a concurrent revocation still saves', async () => {
        const token = aToken();
        await world.repository.save(token);
        const loaded = await stored(token);
        await world.repository.touchLastUsed(token.id, T0, new Date(0));
        expectOk(loaded.revoke(ctx));
        expectOk(await world.repository.save(loaded));
        expect((await stored(token)).toSnapshot()).toMatchObject({ lastUsedAt: T0, version: 2 });
        expect((await stored(token)).isRevoked()).toBe(true);
      });

      it('ignores an unknown token', async () => {
        await expect(world.repository.touchLastUsed('00000000-0000-7000-8000-0000000000ff', T0, T0)).resolves.toBeUndefined();
      });
    });

    describe('countActiveOfAgent (the limit per agent)', () => {
      it('counts the tokens of the agent that are neither revoked nor expired at the given instant', async () => {
        const live = aToken();
        const forever = aToken({ expiresAt: null });
        const revoked = aToken();
        expectOk(revoked.revoke(ctx));
        const expiring = aToken({ expiresAt: new Date('2026-06-02T00:00:00.000Z') });
        const other = aToken({ agentId: AGENT_B });
        for (const token of [live, forever, revoked, expiring, other]) expectOk(await world.repository.save(token));
        expect(await world.repository.countActiveOfAgent(AGENT_A, NOW)).toBe(3);
        expect(await world.repository.countActiveOfAgent(AGENT_A, new Date('2026-06-02T00:00:00.000Z'))).toBe(2); // the expiry instant itself is over
        expect(await world.repository.countActiveOfAgent(AGENT_B, NOW)).toBe(1);
        expect(await world.repository.countActiveOfAgent('00000000-0000-7000-8000-00000000a999', NOW)).toBe(0);
      });
    });

    describe('findUnrevokedOfAgent (what the deactivation revokes)', () => {
      it('finds every token of the agent that is not revoked, expired ones included, and nobody else\'s', async () => {
        const live = aToken();
        const expired = aToken({ expiresAt: new Date('2026-06-01T12:00:01.000Z') });
        const revoked = aToken();
        expectOk(revoked.revoke(ctx));
        const other = aToken({ agentId: AGENT_B });
        for (const token of [live, expired, revoked, other]) expectOk(await world.repository.save(token));
        const found = await world.repository.findUnrevokedOfAgent(AGENT_A);
        expect(found.map((token) => token.id).sort()).toEqual([live.id, expired.id].sort());
        expect(await world.repository.findUnrevokedOfAgent('00000000-0000-7000-8000-00000000a999')).toEqual([]);
      });
    });
  });

  describe('PersonalAccessTokenRepository isolation between tenants (ADR-0030)', () => {
    it('never finds, counts, touches or updates a token of another tenant', async () => {
      const token = aToken();
      expectOk(await world.repository.save(token));
      const loaded = await stored(token);
      const prefix = token.toSnapshot().prefix;
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findById(token.id)).isNone()).toBe(true);
        expect((await world.repository.findByPrefix(prefix)).isNone()).toBe(true);
        expect(await world.repository.countActiveOfAgent(AGENT_A, NOW)).toBe(0);
        expect(await world.repository.findUnrevokedOfAgent(AGENT_A)).toEqual([]);
        await world.repository.touchLastUsed(token.id, new Date('2026-06-01T13:00:00.000Z'), new Date('2026-06-01T13:00:00.000Z'));
        expectOk(loaded.revoke(ctx));
        expectErr(await world.repository.save(loaded), ConcurrencyError);
      });
      expect((await stored(token)).toSnapshot()).toMatchObject({ lastUsedAt: null, revokedAt: null, version: 1 });
    });
  });
}
