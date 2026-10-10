import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import type { Scope } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import type { ApiKeyReader } from '../../../application/ports/api-key.reader.js';
import { ApiKey } from '../../../domain/api-key.js';
import type { ApiKeyRepository } from '../../../domain/api-key.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface ApiKeyReaderWorld {
  readonly reader: ApiKeyReader;
  readonly repository: ApiKeyRepository;
  reset(): Promise<void>;
}

export const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
export const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
export const ADMIN = '00000000-0000-7000-8000-00000000ad01';
/** The hash of a secret the tests never print: the reader must not hand it over. */
export const SECRET_HASH = 'c0ffee'.repeat(10) + 'beef'; // 64 hex characters

interface Seed {
  readonly productId?: string;
  readonly label?: string;
  readonly scopes?: readonly Scope[];
  readonly revoked?: boolean;
}

/** The suite both the in-memory and the Mongo API key reader must pass (tdd-workflow, contract tests). */
export function apiKeyReaderContract(make: () => Promise<ApiKeyReaderWorld>): void {
  let world: ApiKeyReaderWorld;
  let ctx: DomainContext;
  let counter = 0;
  const clock = new FakeClock(new Date('2026-06-01T12:00:00.000Z'));
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });

  /** Stores a key; the ids the generator hands out grow, so each one is newer than the one before. Answers its id. */
  const seed = async (options: Seed = {}): Promise<string> => {
    counter += 1;
    const key = expectOk(
      ApiKey.issue(
        { productId: options.productId ?? PRODUCT_A, label: options.label ?? 'Backoffice', scopes: options.scopes ?? ['tickets:read'], prefix: counter.toString(16).padStart(16, '0'), secretHash: `${SECRET_HASH.slice(0, 48)}${counter.toString(16).padStart(16, '0')}`, createdBy: ADMIN }, // one hash per key, as the hash of a random secret is
        ctx,
      ),
    );
    if (options.revoked === true) expectOk(key.revoke(ctx));
    expectOk(await world.repository.save(key));
    return key.id;
  };
  const idsOf = async (criteria: { productId?: string; after?: string; limit: number }): Promise<string[]> => (await world.reader.page(criteria)).map((row) => row.id);

  describe('ApiKeyReader contract', () => {
    it('lists the keys newest first, a page at a time, each one once', async () => {
      const [a, b, c, d, e] = [await seed(), await seed(), await seed(), await seed(), await seed()];
      expect(await idsOf({ limit: 2 })).toEqual([e, d]);
      expect(await idsOf({ limit: 2, after: d })).toEqual([c, b]);
      expect(await idsOf({ limit: 2, after: b })).toEqual([a]);
      expect(await idsOf({ limit: 10, after: a })).toEqual([]);
    });

    it('answers the same page whatever is created between two pages: the order is the id, which no write changes', async () => {
      const [a, b, c] = [await seed(), await seed(), await seed()];
      const first = await idsOf({ limit: 1 });
      await seed();
      expect(first).toEqual([c]);
      expect(await idsOf({ limit: 5, after: c })).toEqual([b, a]);
    });

    it('narrows to the keys of a product and never widens the list', async () => {
      const a = await seed({ productId: PRODUCT_A });
      const b = await seed({ productId: PRODUCT_B });
      const c = await seed({ productId: PRODUCT_A });
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([c, a]);
      expect(await idsOf({ productId: PRODUCT_B, limit: 10 })).toEqual([b]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 1, after: c })).toEqual([a]);
      expect(await idsOf({ productId: '00000000-0000-7000-8000-0000000000cc', limit: 10 })).toEqual([]);
    });

    it('lists the revoked keys too, and says when they were revoked', async () => {
      const gone = await seed({ revoked: true });
      const live = await seed();
      const rows = await world.reader.page({ limit: 10 });
      expect(rows.find((row) => row.id === gone)?.revokedAt).toEqual(clock.now());
      expect(rows.find((row) => row.id === live)?.revokedAt).toBeNull();
    });

    it('says what the key is: product, label, scopes, prefix, who created it, when, and when it was last used; and nothing else', async () => {
      const id = await seed({ label: 'iBuilder backoffice', scopes: ['tickets:read', 'analytics:read'] });
      await world.repository.touchLastUsed(id, new Date('2026-06-01T12:30:00.000Z'), new Date('2026-06-01T12:29:00.000Z'));
      const [row] = await world.reader.page({ limit: 1 });
      expect(row).toEqual({
        id,
        productId: PRODUCT_A,
        label: 'iBuilder backoffice',
        scopes: ['tickets:read', 'analytics:read'],
        prefix: expect.stringMatching(/^[0-9a-f]{16}$/),
        createdBy: ADMIN,
        createdAt: new Date('2026-06-01T12:00:00.000Z'),
        lastUsedAt: new Date('2026-06-01T12:30:00.000Z'),
        revokedAt: null,
      });
      expect(Object.keys(row ?? {}).sort()).toEqual(['createdAt', 'createdBy', 'id', 'label', 'lastUsedAt', 'prefix', 'productId', 'revokedAt', 'scopes']);
    });

    it('never reads the hash of the secret (golden rule 10): it is nowhere in what comes back', async () => {
      await seed();
      expect(JSON.stringify(await world.reader.page({ limit: 5 }))).not.toContain(SECRET_HASH.slice(0, 48)); // no key's hash
    });

    it('answers nothing, instead of failing, for a product or a cursor that is not an id (the store has UUIDs and would throw)', async () => {
      await seed();
      expect(await idsOf({ productId: 'iBuilder', limit: 5 })).toEqual([]);
      expect(await idsOf({ after: 'not-an-id', limit: 5 })).toEqual([]);
    });

    it('lists only the keys of the tenant of the context: "all" means all in the tenant (ADR-0030)', async () => {
      const here = await seed();
      const there = await inTenant(OTHER_TENANT_ID, () => seed());
      expect(await idsOf({ limit: 10 })).toEqual([here]);
      expect(await idsOf({ productId: PRODUCT_A, limit: 10 })).toEqual([here]);
      expect(await inTenant(OTHER_TENANT_ID, () => idsOf({ limit: 10 }))).toEqual([there]);
    });
  });
}
