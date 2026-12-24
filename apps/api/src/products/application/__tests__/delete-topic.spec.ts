import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductGroupRepository } from '../../../../test/in-memory/in-memory-product-group.repository.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext, DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { UnitOfWork } from '../../../shared/application/unit-of-work.js';
import { Product } from '../../domain/product.js';
import { ProductGroup } from '../../domain/product-group.js';
import type { TopicTree } from '../../domain/topic-tree.js';
import type { TopicTreeRepository } from '../../domain/topic-tree.repository.js';
import type { ProductGroupRepository } from '../../domain/product-group.repository.js';
import type { CustomerIssuerTakenError } from '../../domain/product.errors.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { TopicHasChildrenError, TopicHasTicketsError, TopicNotFoundError } from '../../domain/topic.errors.js';
import { AddTopic } from '../add-topic.js';
import { ArchiveTopic } from '../archive-topic.js';
import { DeleteTopic } from '../delete-topic.js';
import type { DeleteTopicReferences } from '../delete-topic.js';
import { GetTopicUsages, TOPIC_USAGE_TICKET_LIMIT } from '../get-topic-usages.js';
import type { TopicAutomationRuleAliasReference, TopicAutomationRuleReference, TopicAutomationRuleReferences } from '../ports/topic-automation-rule-references.js';
import type { TopicCannedResponseReference, TopicCannedResponseReferences } from '../ports/topic-canned-response-references.js';
import type { TopicTicketUsageReader } from '../ports/topic-ticket-usage.reader.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { TOPIC_TREE_ATTEMPTS } from '../retry-on-tree-conflict.js';
import { ConfigureSatisfactionSurvey } from '../satisfaction-survey-settings.js';

const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const REPLY = '00000000-0000-7000-8000-0000000000f1';
const RULE = '00000000-0000-7000-8000-0000000000f2';
const adminOf = (productId: string, role: 'PRODUCT_ADMIN' | 'SUPERVISOR' = 'PRODUCT_ADMIN'): ActorRef => ({
  type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [],
});

/** Tickets by topic, set by the test (the real reader is ticketing's, over the tickets index). */
class FakeTopicTickets implements TopicTicketUsageReader {
  readonly counts = new Map<string, number>();
  readonly asked: Array<{ productId: string; topicId: string; limit: number }> = [];

  countWithTopic(productId: string, topicId: string, limit: number): Promise<number> {
    this.asked.push({ productId, topicId, limit });
    return Promise.resolve(Math.min(this.counts.get(`${productId}|${topicId}`) ?? 0, limit));
  }
}

/** The references of another context, set by the test; `forget` records the call (the real cleanup is each context's, tested with its store). */
class FakeReferences<T> {
  readonly naming = new Map<string, T[]>();
  readonly forgotten: Array<{ productId: string; topicId: string; actor: ActorRef }> = [];
  /** How many of the next `forget` calls answer a conflict, as another admin writing the same quick reply or rule would. */
  conflicts = 0;

  listNaming(productId: string, topicId: string): Promise<readonly T[]> {
    return Promise.resolve(this.naming.get(`${productId}|${topicId}`) ?? []);
  }

  forget(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    this.forgotten.push({ productId, topicId, actor: ctx.actor });
    if (this.conflicts > 0) {
      this.conflicts -= 1;
      return Promise.resolve(Err(new ConcurrencyError('Reference', topicId)));
    }
    return Promise.resolve(Ok(undefined));
  }
}

/** The automation rules (ADR-0115 §2, ADR-0116 §14): those that name the topic, those that name its aliases, and each cleanup of aliases. */
class FakeAutomationRuleReferences extends FakeReferences<TopicAutomationRuleReference> implements TopicAutomationRuleReferences {
  readonly namingAliases = new Map<string, TopicAutomationRuleAliasReference[]>();
  readonly forgottenAliases: Array<{ productId: string; aliasIds: readonly string[] }> = [];

  listNamingAliases(productId: string, aliasIds: readonly string[]): Promise<readonly TopicAutomationRuleAliasReference[]> {
    const listed = aliasIds.flatMap((aliasId) => this.namingAliases.get(`${productId}|${aliasId}`) ?? []);
    return Promise.resolve(listed.filter((rule, index) => listed.findIndex((other) => other.id === rule.id) === index));
  }

  forgetAliases(productId: string, aliasIds: readonly string[], ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    void ctx;
    this.forgottenAliases.push({ productId, aliasIds: [...aliasIds] });
    return Promise.resolve(Ok(undefined));
  }
}

/** The quick replies of the canned-responses context: the shared ones it lists, and how many personal ones name a topic (ADR-0080: nobody but the owner sees one). */
class FakeCannedResponseReferences extends FakeReferences<TopicCannedResponseReference> {
  readonly personal = new Map<string, number>();

  countPersonalNaming(productId: string, topicId: string): Promise<number> {
    return Promise.resolve(this.personal.get(`${productId}|${topicId}`) ?? 0);
  }
}

/** The articles of the knowledge context (ADR-0170 §1): only how many name a topic. */
class FakeArticleReferences extends FakeReferences<never> {
  readonly counts = new Map<string, number>();

  countNaming(productId: string, topicId: string): Promise<number> {
    return Promise.resolve(this.counts.get(`${productId}|${topicId}`) ?? 0);
  }
}

/**
 * The trees as a transaction keeps them: a save waits for the unit of work and is dropped when it answers Err, as the Mongo transaction does
 * (the shared in-memory unit of work rolls nothing back). Only for the retry tests, where a later attempt must find what the earlier one left.
 */
class TransactionalTrees implements TopicTreeRepository {
  private staged: TopicTree[] = [];
  constructor(private readonly committed: InMemoryTopicTreeRepository) {}
  findByProduct(productId: string): Promise<Option<TopicTree>> {
    return this.committed.findByProduct(productId);
  }
  findByTopic(topicId: string): Promise<Option<TopicTree>> {
    return this.committed.findByTopic(topicId);
  }
  save(tree: TopicTree): Promise<Result<void, ConcurrencyError>> {
    this.staged.push(tree);
    return Promise.resolve(Ok(undefined));
  }
  unitOfWork(): UnitOfWork {
    return {
      run: async (work) => {
        this.staged = [];
        const result = await work();
        if (result.isOk()) for (const tree of this.staged) expectOk(await this.committed.save(tree));
        this.staged = [];
        return result;
      },
      afterCommit: (callback) => callback(),
    };
  }
}

/** The groups with another admin's write landing between the read and the first save of a group, as a concurrent `AddGroupAlias` would. */
class RacingGroups implements ProductGroupRepository {
  /** Runs once, right before the next save, against the stored groups. */
  meanwhile: (() => Promise<void>) | undefined;
  constructor(private readonly stored: InMemoryProductGroupRepository) {}
  findById(id: string): Promise<Option<ProductGroup>> {
    return this.stored.findById(id);
  }
  findAll(): Promise<readonly ProductGroup[]> {
    return this.stored.findAll();
  }
  async save(group: ProductGroup): Promise<Result<void, ConcurrencyError | CustomerIssuerTakenError>> {
    const write = this.meanwhile;
    this.meanwhile = undefined;
    if (write !== undefined) await write();
    return this.stored.save(group);
  }
}

describe('DeleteTopic and GetTopicUsages (ADR-0115 §2)', () => {
  let products: InMemoryProductRepository;
  let groups: InMemoryProductGroupRepository;
  let contexts: DomainContextFactory;
  let trees: InMemoryTopicTreeRepository;
  let tickets: FakeTopicTickets;
  let articles: FakeArticleReferences;
  let replies: FakeCannedResponseReferences & TopicCannedResponseReferences;
  let rules: FakeAutomationRuleReferences;
  let add: AddTopic;
  let archive: ArchiveTopic;
  let remove: DeleteTopic;
  let usages: GetTopicUsages;
  let survey: ConfigureSatisfactionSurvey;
  let productId: string;
  let admin: ActorRef;
  const topicEvents = () => trees.outbox.map((e) => [e.type, e.payload]);
  const surveyExcluding = (excludedTopicIds: string[]) => ({
    actor: admin, productId, enabled: false, delayHours: 24, frequencyCapDays: 7, scale: SatisfactionScale.THUMBS, lowRatingReasons: [], lowRatingBellEnabled: true, template: null, excludedTopicIds,
  });
  const addTopic = async (name: string, parentTopicId: string | null = null): Promise<string> => expectOk(await add.execute({ actor: admin, productId, name, parentTopicId })).topicId;
  /** A group of the organization with the product as its member and one alias per topic given (ADR-0116 §4, §6), its events already flushed. */
  const seedGroup = async (name: string, aliasTopicIds: readonly string[]): Promise<{ groupId: string; aliasIds: string[] }> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
    const group = expectOk(ProductGroup.create({ name }, ctx));
    expectOk(group.addMember(productId, ctx));
    const aliasIds = aliasTopicIds.map((topicId, i) => expectOk(group.addAlias({ productId, topicId, label: `${name} ${i}` }, ctx)));
    expectOk(await groups.save(group));
    groups.outbox.length = 0;
    return { groupId: group.id, aliasIds };
  };
  const aliasIdsOf = async (groupId: string): Promise<string[]> => (await groups.findById(groupId)).unwrap().aliases.map((alias) => alias.id);

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    groups = new InMemoryProductGroupRepository();
    trees = new InMemoryTopicTreeRepository();
    tickets = new FakeTopicTickets();
    articles = new FakeArticleReferences();
    replies = new FakeCannedResponseReferences();
    rules = new FakeAutomationRuleReferences();
    const references: DeleteTopicReferences = { tickets, cannedResponses: replies, articles, automationRules: rules, groups };
    contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const [policy, uow] = [new ProductConfigurationPolicy(), new InMemoryUnitOfWork()];
    add = new AddTopic(products, trees, policy, uow, contexts);
    archive = new ArchiveTopic(trees, policy, uow, contexts);
    remove = new DeleteTopic(trees, products, references, policy, uow, contexts);
    usages = new GetTopicUsages(trees, products, references, policy);
    survey = new ConfigureSatisfactionSurvey(products, trees, policy, uow, contexts);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    admin = adminOf(productId);
  });

  describe('DeleteTopic', () => {
    it('deletes a topic no ticket has, in any letter case of its id, and cleans the quick replies and rules that name it with the acting admin', async () => {
      const parent = await addTopic('Aplicación Mobile');
      const leaf = await addTopic('Problema de Login', parent);
      trees.outbox.length = 0;
      expectOk(await remove.execute({ actor: admin, topicId: leaf.toUpperCase(), correlationId: 'corr-1' }));
      expect((await trees.findByProduct(productId)).unwrap().topic(leaf)).toBeUndefined();
      expect(topicEvents()).toEqual([['products.topic-deleted', { productId, topicId: leaf, parentTopicId: parent }]]);
      expect(trees.outbox.map((e) => [e.actor, e.correlationId])).toEqual([[{ type: 'AGENT', id: ADMIN_ID }, 'corr-1']]);
      expect(tickets.asked).toEqual([{ productId, topicId: leaf, limit: 1 }]);
      expect(replies.forgotten).toEqual([{ productId, topicId: leaf, actor: admin }]);
      expect(articles.forgotten).toEqual([{ productId, topicId: leaf, actor: admin }]);
      expect(rules.forgotten).toEqual([{ productId, topicId: leaf, actor: admin }]);
    });

    it('deletes an archived topic too', async () => {
      const topic = await addTopic('Facturación');
      expectOk(await archive.execute({ actor: admin, topicId: topic }));
      expectOk(await remove.execute({ actor: admin, topicId: topic }));
      expect((await trees.findByProduct(productId)).unwrap().topics()).toEqual([]);
    });

    it('refuses a topic some ticket has, writing nothing and cleaning nothing', async () => {
      const topic = await addTopic('Facturación');
      tickets.counts.set(`${productId}|${topic}`, 3);
      trees.outbox.length = 0;
      expectErr(await remove.execute({ actor: admin, topicId: topic }), TopicHasTicketsError);
      expect((await trees.findByProduct(productId)).unwrap().topic(topic)).toBeDefined();
      expect(trees.outbox).toEqual([]);
      expect([replies.forgotten, articles.forgotten, rules.forgotten]).toEqual([[], [], []]);
    });

    it('refuses a topic with children, archived ones included, before asking for its tickets', async () => {
      const parent = await addTopic('Aplicación Mobile');
      const child = await addTopic('Problema de Login', parent);
      expectOk(await archive.execute({ actor: admin, topicId: child }));
      trees.outbox.length = 0;
      expectErr(await remove.execute({ actor: admin, topicId: parent }), TopicHasChildrenError);
      expect(tickets.asked).toEqual([]);
      expect(trees.outbox).toEqual([]);
    });

    it.each([
      ['a supervisor of the product', (p: string) => adminOf(p, 'SUPERVISOR')],
      ['the admin of another product', () => adminOf('00000000-0000-7000-8000-0000000000bb')],
    ])('refuses %s', async (_, actorOf) => {
      const topic = await addTopic('Facturación');
      trees.outbox.length = 0;
      expectErr(await remove.execute({ actor: actorOf(productId), topicId: topic }), ProductAdministrationNotAllowedError);
      expect(trees.outbox).toEqual([]);
    });

    it.each([['an unknown id', GHOST], ['a value that is not an id', 'facturacion']])('answers not found for %s', async (_, topicId) => {
      expectErr(await remove.execute({ actor: admin, topicId }), TopicNotFoundError);
    });

    it('removes the topic from the survey exclusions of the product, in the same unit of work', async () => {
      const kept = await addTopic('Ventas');
      const topic = await addTopic('Facturación');
      expectOk(await survey.execute(surveyExcluding([topic, kept])));
      products.outbox.length = 0;
      expectOk(await remove.execute({ actor: admin, topicId: topic }));
      expect((await products.findById(productId)).unwrap().satisfactionSurvey.excludedTopicIds).toEqual([kept]);
      expect(products.outbox.map((e) => e.type)).toEqual(['products.satisfaction-survey-configured']);
    });

    it('writes nothing on the product when the survey does not exclude the topic', async () => {
      const topic = await addTopic('Facturación');
      products.outbox.length = 0;
      expectOk(await remove.execute({ actor: admin, topicId: topic }));
      expect(products.outbox).toEqual([]);
    });

    describe('with product groups (ADR-0116 §10)', () => {
      it('removes the aliases that point at the topic in every group, in the same unit of work, and answers their ids', async () => {
        const [topic, kept] = [await addTopic('Facturación'), await addTopic('Soporte')];
        const portal = await seedGroup('Portal', [topic, kept]);
        const app = await seedGroup('App', [topic]);
        const { removedAliasIds } = expectOk(await remove.execute({ actor: admin, topicId: topic }));
        expect(removedAliasIds).toEqual([portal.aliasIds[0], app.aliasIds[0]]);
        expect([await aliasIdsOf(portal.groupId), await aliasIdsOf(app.groupId)]).toEqual([[portal.aliasIds[1]], []]);
        expect(groups.outbox.map((e) => [e.type, e.payload, e.actor])).toEqual([
          ['products.product-group-alias-removed', { groupId: portal.groupId, aliasId: portal.aliasIds[0] }, { type: 'AGENT', id: ADMIN_ID }],
          ['products.product-group-alias-removed', { groupId: app.groupId, aliasId: app.aliasIds[0] }, { type: 'AGENT', id: ADMIN_ID }],
        ]);
        // §14: the product's rules that name those aliases lose the condition and are paused, in the same unit of work.
        expect(rules.forgottenAliases).toEqual([{ productId, aliasIds: [portal.aliasIds[0], app.aliasIds[0]] }]);
      });

      it('writes every group even when no alias points at the topic, so an alias added to it meanwhile conflicts instead of naming a deleted topic', async () => {
        const topic = await addTopic('Facturación');
        const { groupId } = await seedGroup('Portal', []);
        const before = (await groups.findById(groupId)).unwrap().version;
        expect(expectOk(await remove.execute({ actor: admin, topicId: topic })).removedAliasIds).toEqual([]);
        expect((await groups.findById(groupId)).unwrap().version).toBe(before + 1);
        expect(groups.outbox).toEqual([]);
      });

      it('leaves the aliases when the delete is refused', async () => {
        const topic = await addTopic('Facturación');
        const { groupId, aliasIds } = await seedGroup('Portal', [topic]);
        tickets.counts.set(`${productId}|${topic}`, 1);
        expectErr(await remove.execute({ actor: admin, topicId: topic }), TopicHasTicketsError);
        expect(await aliasIdsOf(groupId)).toEqual(aliasIds);
        expect(groups.outbox).toEqual([]);
      });
    });

    describe('when another write conflicts with the cleanup', () => {
      const transactional = (): DeleteTopic => {
        const staged = new TransactionalTrees(trees);
        const fresh = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
        return new DeleteTopic(staged, products, { tickets, cannedResponses: replies, articles, automationRules: rules, groups }, new ProductConfigurationPolicy(), staged.unitOfWork(), fresh);
      };

      it.each([
        ['a quick reply', () => replies],
        ['an automation rule', () => rules],
      ])('retries the whole attempt when cleaning %s conflicts, and deletes the topic once', async (_, referencesOf) => {
        const topic = await addTopic('Facturación');
        trees.outbox.length = 0;
        referencesOf().conflicts = 1;
        expectOk(await transactional().execute({ actor: admin, topicId: topic }));
        expect((await trees.findByProduct(productId)).unwrap().topic(topic)).toBeUndefined();
        expect(topicEvents()).toEqual([['products.topic-deleted', { productId, topicId: topic, parentTopicId: null }]]);
        expect(tickets.asked).toHaveLength(2);
        expect(referencesOf().forgotten).toHaveLength(2);
      });

      it('retries the whole attempt when a group changed meanwhile, and also removes the alias added to it then (characterization of ADR-0116 §10)', async () => {
        const topic = await addTopic('Facturación');
        const { groupId, aliasIds } = await seedGroup('Portal', [topic]);
        trees.outbox.length = 0;
        const racing = new RacingGroups(groups);
        let addedMeanwhile = '';
        racing.meanwhile = async () => {
          const other = (await groups.findById(groupId)).unwrap();
          addedMeanwhile = expectOk(other.addAlias({ productId, topicId: topic, label: 'Portal late' }, contexts.create({ actor: admin })));
          expectOk(await groups.save(other));
          groups.outbox.length = 0;
        };
        const staged = new TransactionalTrees(trees);
        const fresh = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
        const remove = new DeleteTopic(staged, products, { tickets, cannedResponses: replies, articles, automationRules: rules, groups: racing }, new ProductConfigurationPolicy(), staged.unitOfWork(), fresh);
        const { removedAliasIds } = expectOk(await remove.execute({ actor: admin, topicId: topic }));
        expect(removedAliasIds).toEqual([aliasIds[0], addedMeanwhile]);
        expect(await aliasIdsOf(groupId)).toEqual([]);
        expect(tickets.asked).toHaveLength(2);
        expect(topicEvents()).toEqual([['products.topic-deleted', { productId, topicId: topic, parentTopicId: null }]]);
      });

      it('answers the conflict after the last attempt and leaves the topic in its tree', async () => {
        const topic = await addTopic('Facturación');
        trees.outbox.length = 0;
        replies.conflicts = TOPIC_TREE_ATTEMPTS;
        expectErr(await transactional().execute({ actor: admin, topicId: topic }), ConcurrencyError);
        expect((await trees.findByProduct(productId)).unwrap().topic(topic)).toBeDefined();
        expect(trees.outbox).toEqual([]);
        expect(replies.forgotten).toHaveLength(TOPIC_TREE_ATTEMPTS);
        expect(rules.forgotten).toEqual([]);
      });
    });
  });

  describe('GetTopicUsages', () => {
    it('lists the tickets and children that block a delete and the configuration a delete cleans', async () => {
      const parent = await addTopic('Aplicación Mobile');
      const child = await addTopic('Problema de Login', parent);
      expectOk(await archive.execute({ actor: admin, topicId: child }));
      tickets.counts.set(`${productId}|${parent}`, 2);
      replies.naming.set(`${productId}|${parent}`, [{ id: REPLY, title: 'Reembolso', scope: 'PRODUCT' }]);
      replies.personal.set(`${productId}|${parent}`, 3);
      articles.counts.set(`${productId}|${parent}`, 4);
      rules.naming.set(`${productId}|${parent}`, [{ id: RULE, name: 'Urgentes', enabled: true, byCondition: true, byAction: false }]);
      expectOk(await survey.execute(surveyExcluding([parent])));
      expect(expectOk(await usages.execute({ actor: admin, topicId: parent.toUpperCase() }))).toEqual({
        topicId: parent,
        productId,
        tickets: { count: 2, capped: false },
        children: [{ id: child, name: 'Problema de Login', archived: true }],
        cannedResponses: [{ id: REPLY, title: 'Reembolso', scope: 'PRODUCT' }],
        personalCannedResponses: 3,
        articles: 4,
        automationRules: [{ id: RULE, name: 'Urgentes', enabled: true, byCondition: true, byAction: false }],
        excludedFromSatisfactionSurvey: true,
        groupAliases: [],
      });
    });

    it('lists the aliases that point at the topic, with their group, which a delete removes (ADR-0116 §10)', async () => {
      const [topic, other] = [await addTopic('Facturación'), await addTopic('Soporte')];
      const portal = await seedGroup('Portal', [other, topic]);
      const app = await seedGroup('App', [topic]);
      expect(expectOk(await usages.execute({ actor: admin, topicId: topic })).groupAliases).toEqual([
        { groupId: portal.groupId, groupName: 'Portal', aliasId: portal.aliasIds[1], label: 'Portal 1' },
        { groupId: app.groupId, groupName: 'App', aliasId: app.aliasIds[0], label: 'App 0' },
      ]);
    });

    it('lists the rules that name an alias of the topic as rules by condition, once each, with those that name the topic (ADR-0116 §14)', async () => {
      const topic = await addTopic('Facturación');
      const portal = await seedGroup('Portal', [topic, topic]);
      const ALIAS_RULE = '00000000-0000-7000-8000-0000000000f9';
      rules.naming.set(`${productId}|${topic}`, [{ id: RULE, name: 'Mover', enabled: true, byCondition: false, byAction: true }]);
      rules.namingAliases.set(`${productId}|${portal.aliasIds[0]}`, [{ id: RULE, name: 'Mover', enabled: true }, { id: ALIAS_RULE, name: 'Por alias', enabled: false }]);
      rules.namingAliases.set(`${productId}|${portal.aliasIds[1]}`, [{ id: ALIAS_RULE, name: 'Por alias', enabled: false }]);
      expect(expectOk(await usages.execute({ actor: admin, topicId: topic })).automationRules).toEqual([
        { id: RULE, name: 'Mover', enabled: true, byCondition: true, byAction: true },
        { id: ALIAS_RULE, name: 'Por alias', enabled: false, byCondition: true, byAction: false },
      ]);
    });

    it('reads the aliases once, so the rules it lists name exactly the aliases it lists, even when an alias is added meanwhile', async () => {
      const topic = await addTopic('Facturación');
      const portal = await seedGroup('Portal', [topic]);
      const LATE_RULE = '00000000-0000-7000-8000-0000000000fa';
      let reads = 0;
      let late = '';
      const shifting: ProductGroupRepository = {
        findById: (id) => groups.findById(id),
        save: (group) => groups.save(group),
        findAll: async () => {
          reads += 1;
          const read = await groups.findAll();
          const other = (await groups.findById(portal.groupId)).unwrap(); // another admin's AddGroupAlias lands right after this read
          late = expectOk(other.addAlias({ productId, topicId: topic, label: `Portal late ${String(reads)}` }, contexts.create({ actor: admin })));
          expectOk(await groups.save(other));
          rules.namingAliases.set(`${productId}|${late}`, [{ id: LATE_RULE, name: 'Tardía', enabled: true }]);
          return read;
        },
      };
      rules.namingAliases.set(`${productId}|${portal.aliasIds[0]}`, [{ id: RULE, name: 'Por alias', enabled: true }]);
      const shifted = new GetTopicUsages(trees, products, { tickets, cannedResponses: replies, articles, automationRules: rules, groups: shifting }, new ProductConfigurationPolicy());
      const answered = expectOk(await shifted.execute({ actor: admin, topicId: topic }));
      expect(reads).toBe(1);
      expect(answered.groupAliases.map((alias) => alias.aliasId)).toEqual([portal.aliasIds[0]]);
      expect(answered.automationRules.map((rule) => rule.id)).toEqual([RULE]);
    });

    it('answers a topic used nowhere, and caps the ticket count', async () => {
      const topic = await addTopic('Facturación');
      expect(expectOk(await usages.execute({ actor: admin, topicId: topic }))).toMatchObject({ tickets: { count: 0, capped: false }, children: [], cannedResponses: [], personalCannedResponses: 0, articles: 0, automationRules: [], excludedFromSatisfactionSurvey: false, groupAliases: [] });
      tickets.counts.set(`${productId}|${topic}`, TOPIC_USAGE_TICKET_LIMIT + 50);
      expect(expectOk(await usages.execute({ actor: admin, topicId: topic })).tickets).toEqual({ count: TOPIC_USAGE_TICKET_LIMIT, capped: true });
    });

    it('refuses anybody but the admin of the product, and answers not found for an unknown topic', async () => {
      const topic = await addTopic('Facturación');
      expectErr(await usages.execute({ actor: adminOf(productId, 'SUPERVISOR'), topicId: topic }), ProductAdministrationNotAllowedError);
      expectErr(await usages.execute({ actor: admin, topicId: GHOST }), TopicNotFoundError);
    });
  });
});
