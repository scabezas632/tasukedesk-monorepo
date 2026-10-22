import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Product } from '../../domain/product.js';
import { Team } from '../../domain/team.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { ProductsCannedResponseProductDirectory, ProductsCannedResponseTeamDirectory, ProductsCannedResponseTopicDirectory } from '../canned-response-directories.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

/** What the canned-responses context asks of products (ADR-0078 §2, §3, §6), answered from the real aggregates over in-memory stores. */
describe('what the products context offers quick replies', () => {
  let teams: InMemoryTeamRepository;
  let topics: InMemoryTopicTreeRepository;

  beforeEach(() => {
    teams = new InMemoryTeamRepository();
    topics = new InMemoryTopicTreeRepository();
  });

  describe('ProductsCannedResponseTeamDirectory', () => {
    it('answers the product, the level and the name of a team, and None for an unknown team or a value that is not an id', async () => {
      const team = expectOk(Team.create({ productId: PRODUCT, name: 'Facturación', level: 2 }, ctx()));
      expectOk(await teams.save(team));
      const directory = new ProductsCannedResponseTeamDirectory(teams);
      expect((await directory.find(team.id.toUpperCase())).unwrap()).toEqual({ id: team.id, productId: PRODUCT, level: 2, name: 'Facturación' });
      expect((await directory.find('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      teams.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expect((await directory.find('not-an-id')).isNone()).toBe(true);
    });
  });

  describe('ProductsCannedResponseTopicDirectory', () => {
    const topic = async (productId: string, archived = false, parentTopicId: string | null = null): Promise<string> => {
      const found = await topics.findByProduct(productId);
      const tree = found.isSome() ? found.unwrap() : expectOk(TopicTree.plant(productId));
      const id = expectOk(tree.addTopic({ name: `Tema ${ctx().nextId()}`, parentTopicId }, ctx()));
      if (archived) expectOk(tree.archiveTopic(id, ctx()));
      expectOk(await topics.save(tree));
      return id;
    };

    it('says yes only when every topic is an active topic of the product', async () => {
      const [active, second, archived, foreign] = [await topic(PRODUCT), await topic(PRODUCT), await topic(PRODUCT, true), await topic(OTHER_PRODUCT)];
      const directory = new ProductsCannedResponseTopicDirectory(topics);
      expect(await directory.areActiveTopicsOf(PRODUCT, [active, second])).toBe(true);
      expect(await directory.areActiveTopicsOf(PRODUCT, [])).toBe(true);
      expect(await directory.areActiveTopicsOf(PRODUCT, [active, archived])).toBe(false);
      expect(await directory.areActiveTopicsOf(PRODUCT, [foreign])).toBe(false);
      expect(await directory.areActiveTopicsOf(PRODUCT, ['not-an-id'])).toBe(false);
      expect(await directory.areActiveTopicsOf('00000000-0000-7000-8000-0000000000ac', [active])).toBe(false);
    });

    it('answers a topic with its ancestors, the topic first, and nothing for an unknown topic or product', async () => {
      const root = await topic(PRODUCT);
      const child = await topic(PRODUCT, false, root);
      const grandchild = await topic(PRODUCT, false, child);
      const directory = new ProductsCannedResponseTopicDirectory(topics);
      expect(await directory.lineageOf(PRODUCT, grandchild.toUpperCase())).toEqual([grandchild, child, root]);
      expect(await directory.lineageOf(PRODUCT, root)).toEqual([root]);
      expect(await directory.lineageOf(PRODUCT, '00000000-0000-7000-8000-0000000000ff')).toEqual([]);
      expect(await directory.lineageOf(PRODUCT, 'not-an-id')).toEqual([]);
      expect(await directory.lineageOf(OTHER_PRODUCT, root)).toEqual([]);
    });
  });

  describe('ProductsCannedResponseProductDirectory', () => {
    it('answers the name of a product, and None for an unknown product or a value that is not an id', async () => {
      const products = new InMemoryProductRepository();
      const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, ctx()));
      expectOk(await products.save(product));
      const directory = new ProductsCannedResponseProductDirectory(products);
      expect((await directory.nameOf(product.id.toUpperCase())).unwrap()).toBe('iBuilder');
      expect((await directory.nameOf('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
      expect((await directory.nameOf('not-an-id')).isNone()).toBe(true);
    });
  });
});
