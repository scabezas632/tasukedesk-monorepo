import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { PersonalAccessTokenReader } from '../../../application/ports/personal-access-token.reader.js';
import type { PersonalAccessTokenRepository } from '../../../domain/personal-access-token.repository.js';
import { AGENT_A, AGENT_B, NOW, tokenFactory } from './personal-access-token.repository.contract.js';
import type { TokenSeed } from './personal-access-token.repository.contract.js';

export interface PersonalAccessTokenReaderWorld {
  readonly reader: PersonalAccessTokenReader;
  readonly repository: PersonalAccessTokenRepository;
  reset(): Promise<void>;
}

/** The hash of a secret the tests never print: the reader must not hand it over. */
export const HASH_STEM = 'b'.repeat(48);

/** The suite both the in-memory and the Mongo reader of personal access tokens must pass (tdd-workflow, contract tests). */
export function personalAccessTokenReaderContract(make: () => Promise<PersonalAccessTokenReaderWorld>): void {
  let world: PersonalAccessTokenReaderWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aToken = tokenFactory(() => ctx);

  /** Stores a token; the ids the generator hands out grow, so each one is newer than the one before. Answers its id. */
  const seed = async (options: TokenSeed & { readonly revoked?: boolean } = {}): Promise<string> => {
    const token = aToken(options);
    if (options.revoked === true) expectOk(token.revoke(ctx));
    expectOk(await world.repository.save(token));
    return token.id;
  };
  const idsOf = async (criteria: { agentId?: string; after?: string; limit: number }): Promise<string[]> => (await world.reader.page(criteria)).map((row) => row.id);

  describe('PersonalAccessTokenReader contract', () => {
    it('lists the tokens newest first, a page at a time, each one once', async () => {
      const [a, b, c, d, e] = [await seed(), await seed(), await seed(), await seed(), await seed()];
      expect(await idsOf({ limit: 2 })).toEqual([e, d]);
      expect(await idsOf({ limit: 2, after: d })).toEqual([c, b]);
      expect(await idsOf({ limit: 2, after: b })).toEqual([a]);
      expect(await idsOf({ limit: 10, after: a })).toEqual([]);
    });

    it('narrows to the tokens of one agent and never widens the list', async () => {
      const a1 = await seed({ agentId: AGENT_A });
      const b1 = await seed({ agentId: AGENT_B });
      const a2 = await seed({ agentId: AGENT_A });
      expect(await idsOf({ agentId: AGENT_A, limit: 10 })).toEqual([a2, a1]);
      expect(await idsOf({ agentId: AGENT_B, limit: 10 })).toEqual([b1]);
      expect(await idsOf({ agentId: AGENT_A, limit: 1, after: a2 })).toEqual([a1]);
      expect(await idsOf({ agentId: '00000000-0000-7000-8000-00000000a999', limit: 10 })).toEqual([]);
      expect(await idsOf({ limit: 10 })).toEqual([a2, b1, a1]);
    });

    it('lists the revoked and the expired tokens too, with the instant they were revoked', async () => {
      const gone = await seed({ revoked: true });
      const live = await seed();
      const rows = await world.reader.page({ limit: 10 });
      expect(rows.find((row) => row.id === gone)?.revokedAt).toEqual(NOW);
      expect(rows.find((row) => row.id === live)?.revokedAt).toBeNull();
    });

    it('says what the token is: owner, name, prefix, when it was created, when it expires, when it was last used; and nothing else', async () => {
      const id = await seed({ name: 'deploy script', expiresAt: new Date('2026-09-01T00:00:00.000Z') });
      await world.repository.touchLastUsed(id, new Date('2026-06-01T12:30:00.000Z'), new Date('2026-06-01T12:29:00.000Z'));
      const [row] = await world.reader.page({ limit: 1 });
      expect(row).toEqual({
        id,
        agentId: AGENT_A,
        name: 'deploy script',
        prefix: expect.stringMatching(/^[0-9a-f]{16}$/),
        createdAt: NOW,
        expiresAt: new Date('2026-09-01T00:00:00.000Z'),
        lastUsedAt: new Date('2026-06-01T12:30:00.000Z'),
        revokedAt: null,
      });
      expect(Object.keys(row ?? {}).sort()).toEqual(['agentId', 'createdAt', 'expiresAt', 'id', 'lastUsedAt', 'name', 'prefix', 'revokedAt']);
    });

    it('reads a token with no expiry and no use as null, not undefined', async () => {
      await seed({ expiresAt: null });
      const [row] = await world.reader.page({ limit: 1 });
      expect([row?.expiresAt, row?.lastUsedAt]).toEqual([null, null]);
    });

    it('never reads the hash of the secret (golden rule 10): it is nowhere in what comes back', async () => {
      await seed();
      expect(JSON.stringify(await world.reader.page({ limit: 5 }))).not.toContain(HASH_STEM);
    });

    it('answers nothing, instead of failing, for an agent or a cursor that is not an id (the store has UUIDs and would throw)', async () => {
      await seed();
      expect(await idsOf({ agentId: 'someone', limit: 5 })).toEqual([]);
      expect(await idsOf({ after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    it('lists only the tokens of the tenant of the context: "all" means all in the tenant (ADR-0030)', async () => {
      const here = await seed();
      const there = await inTenant(OTHER_TENANT_ID, () => seed());
      expect(await idsOf({ limit: 10 })).toEqual([here]);
      expect(await idsOf({ agentId: AGENT_A, limit: 10 })).toEqual([here]);
      expect(await inTenant(OTHER_TENANT_ID, () => idsOf({ limit: 10 }))).toEqual([there]);
    });
  });
}
