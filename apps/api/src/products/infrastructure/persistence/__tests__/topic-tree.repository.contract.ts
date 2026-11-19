import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { TopicTree } from '../../../domain/topic-tree.js';
import type { TopicTreeRepository } from '../../../domain/topic-tree.repository.js';
import { OTHER_TENANT_ID, inTenant, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface TopicTreeRepositoryWorld {
  readonly repository: TopicTreeRepository;
  reset(): Promise<void>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ff';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function topicTreeRepositoryContract(make: () => Promise<TopicTreeRepositoryWorld>): void {
  let world: TopicTreeRepositoryWorld;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const planted = (productId = PRODUCT): TopicTree => expectOk(TopicTree.plant(productId));
  const stored = async (productId = PRODUCT): Promise<TopicTree> => (await world.repository.findByProduct(productId)).unwrap();

  /** A stored tree "Mobile › Login" plus a root "Web"; answers the ids. */
  const aStoredTree = async (): Promise<{ mobile: string; login: string; web: string }> => {
    const tree = planted();
    const mobile = expectOk(tree.addTopic({ name: 'Aplicación Mobile', parentTopicId: null }, ctx));
    const login = expectOk(tree.addTopic({ name: 'Problema de Login', parentTopicId: mobile }, ctx));
    const web = expectOk(tree.addTopic({ name: 'Portal Web', parentTopicId: null }, ctx));
    expectOk(await world.repository.save(tree));
    return { mobile, login, web };
  };

  describe('TopicTreeRepository contract', () => {
    it('persists and reloads every topic with its parent, name, archived flag and order, and the version', async () => {
      const tree = planted();
      const mobile = expectOk(tree.addTopic({ name: 'Aplicación Mobile', parentTopicId: null }, ctx));
      const login = expectOk(tree.addTopic({ name: 'Problema de Login', parentTopicId: mobile }, ctx));
      expectOk(tree.addTopic({ name: 'Viejo', parentTopicId: null }, ctx));
      expectOk(tree.archiveTopic(login, ctx));
      expectOk(await world.repository.save(tree));
      expect((await stored()).toSnapshot()).toEqual({ ...tree.toSnapshot(), version: 1 });
    });

    it('persists the field rules of a topic (ADR-0118 §4) and keeps a topic without rules without any', async () => {
      const { mobile, login, web } = await aStoredTree();
      const tree = await stored();
      const FIELD = '00000000-0000-7000-8000-00000000f001';
      expectOk(tree.setFieldRule(mobile, FIELD, 'REQUIRED', ctx));
      expectOk(tree.setFieldRule(login, FIELD, 'HIDDEN', ctx));
      expectOk(await world.repository.save(tree));
      const again = await stored();
      expect([again.topic(mobile)?.fieldRules, again.topic(login)?.fieldRules, again.topic(web)?.fieldRules]).toEqual([[{ fieldId: FIELD, rule: 'REQUIRED' }], [{ fieldId: FIELD, rule: 'HIDDEN' }], undefined]);
      again.dropFieldRules(FIELD, ctx);
      expectOk(await world.repository.save(again));
      expect((await stored()).topics().every((t) => t.fieldRules === undefined)).toBe(true);
    });

    it('keeps a root\'s parent as null and a child\'s as the id of its parent, through findByProduct and findByTopic alike', async () => {
      const { mobile, login, web } = await aStoredTree();
      for (const tree of [await stored(), (await world.repository.findByTopic(login)).unwrap()]) {
        expect([tree.topic(mobile)?.parentTopicId, tree.topic(login)?.parentTopicId, tree.topic(web)?.parentTopicId]).toEqual([null, mobile, null]);
      }
    });

    it('finds the tree by the id of any of its topics, and answers None for an unknown product or topic', async () => {
      const { login, web } = await aStoredTree();
      expect((await world.repository.findByTopic(login)).unwrap().productId).toBe(PRODUCT);
      expect((await world.repository.findByTopic(web)).unwrap().productId).toBe(PRODUCT);
      expect((await world.repository.findByTopic(GHOST)).isNone()).toBe(true);
      expect((await world.repository.findByProduct(GHOST)).isNone()).toBe(true);
    });

    it('persists a later change on top of the stored version', async () => {
      const { login, web } = await aStoredTree();
      const tree = await stored();
      expectOk(tree.moveTopic(login, web, ctx));
      expectOk(await world.repository.save(tree));
      expect((await stored()).toSnapshot()).toMatchObject({ version: 2 });
      expect((await stored()).topic(login)?.parentTopicId).toBe(web);
    });

    it('keeps the trees of two products apart', async () => {
      await aStoredTree();
      const other = planted(OTHER_PRODUCT);
      const topic = expectOk(other.addTopic({ name: 'Aplicación Mobile', parentTopicId: null }, ctx));
      expectOk(await world.repository.save(other));
      expect((await world.repository.findByTopic(topic)).unwrap().productId).toBe(OTHER_PRODUCT);
      expect((await stored()).topics()).toHaveLength(3);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation for the same product', async () => {
      await aStoredTree();
      const [a, b] = [await stored(), await stored()];
      expectOk(a.addTopic({ name: 'A', parentTopicId: null }, ctx));
      expectOk(b.addTopic({ name: 'B', parentTopicId: null }, ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      const second = planted();
      expectOk(second.addTopic({ name: 'C', parentTopicId: null }, ctx));
      expectErr(await world.repository.save(second), ConcurrencyError); // version 0 again: a second tree for one product
    });

    // The reason the whole tree is one aggregate (ADR-0042): each move is valid against what its admin saw, both together would make a cycle. The
    // version decides: exactly one of them wins.
    it('does not let two admins move "A under B" and "B under A": the second write loses', async () => {
      const { mobile, web } = await aStoredTree();
      const [adminA, adminB] = [await stored(), await stored()];
      expectOk(adminA.moveTopic(mobile, web, ctx));
      expectOk(adminB.moveTopic(web, mobile, ctx));
      expectOk(await world.repository.save(adminA));
      expectErr(await world.repository.save(adminB), ConcurrencyError);
      expect((await stored()).topic(web)?.parentTopicId).toBeNull();
    });

    it('does not let two admins add the same name under one parent: the second write loses', async () => {
      const { mobile } = await aStoredTree();
      const [adminA, adminB] = [await stored(), await stored()];
      expectOk(adminA.addTopic({ name: 'Acceso', parentTopicId: mobile }, ctx));
      expectOk(adminB.addTopic({ name: 'ACCESO', parentTopicId: mobile }, ctx));
      expectOk(await world.repository.save(adminA));
      expectErr(await world.repository.save(adminB), ConcurrencyError);
    });

  describe('TopicTreeRepository isolation between tenants (ADR-0030)', () => {
    it('never reads, finds by a topic or updates the tree of a product of another tenant', async () => {
      const { mobile } = await aStoredTree();
      const tree = await stored();
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findByProduct(PRODUCT)).isNone()).toBe(true);
        expect((await world.repository.findByTopic(mobile)).isNone()).toBe(true);
        expectOk(tree.addTopic({ name: 'Robado', parentTopicId: null }, ctx));
        expectErr(await world.repository.save(tree), ConcurrencyError);
      });
      expect((await stored()).toSnapshot().version).toBe(1);
    });
  });
  });
}

export { describe };
