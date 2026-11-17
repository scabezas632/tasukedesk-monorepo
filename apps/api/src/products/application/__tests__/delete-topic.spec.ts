import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { Product } from '../../domain/product.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { TopicHasChildrenError, TopicHasTicketsError, TopicNotFoundError } from '../../domain/topic.errors.js';
import { AddTopic } from '../add-topic.js';
import { ArchiveTopic } from '../archive-topic.js';
import { DeleteTopic } from '../delete-topic.js';
import type { DeleteTopicReferences } from '../delete-topic.js';
import { GetTopicUsages, TOPIC_USAGE_TICKET_LIMIT } from '../get-topic-usages.js';
import type { TopicAutomationRuleReference, TopicAutomationRuleReferences } from '../ports/topic-automation-rule-references.js';
import type { TopicCannedResponseReference, TopicCannedResponseReferences } from '../ports/topic-canned-response-references.js';
import type { TopicTicketUsageReader } from '../ports/topic-ticket-usage.reader.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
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

  listNaming(productId: string, topicId: string): Promise<readonly T[]> {
    return Promise.resolve(this.naming.get(`${productId}|${topicId}`) ?? []);
  }

  forget(productId: string, topicId: string, ctx: DomainContext): Promise<Result<void, ConcurrencyError>> {
    this.forgotten.push({ productId, topicId, actor: ctx.actor });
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

describe('DeleteTopic and GetTopicUsages (ADR-0114 §2)', () => {
  let products: InMemoryProductRepository;
  let trees: InMemoryTopicTreeRepository;
  let tickets: FakeTopicTickets;
  let replies: FakeCannedResponseReferences & TopicCannedResponseReferences;
  let rules: FakeReferences<TopicAutomationRuleReference> & TopicAutomationRuleReferences;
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

  beforeEach(async () => {
    products = new InMemoryProductRepository();
    trees = new InMemoryTopicTreeRepository();
    tickets = new FakeTopicTickets();
    replies = new FakeCannedResponseReferences();
    rules = new FakeReferences<TopicAutomationRuleReference>();
    const references: DeleteTopicReferences = { tickets, cannedResponses: replies, automationRules: rules };
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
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
      expect([replies.forgotten, rules.forgotten]).toEqual([[], []]);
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
  });

  describe('GetTopicUsages', () => {
    it('lists the tickets and children that block a delete and the configuration a delete cleans', async () => {
      const parent = await addTopic('Aplicación Mobile');
      const child = await addTopic('Problema de Login', parent);
      expectOk(await archive.execute({ actor: admin, topicId: child }));
      tickets.counts.set(`${productId}|${parent}`, 2);
      replies.naming.set(`${productId}|${parent}`, [{ id: REPLY, title: 'Reembolso', scope: 'PRODUCT' }]);
      replies.personal.set(`${productId}|${parent}`, 3);
      rules.naming.set(`${productId}|${parent}`, [{ id: RULE, name: 'Urgentes', enabled: true, byCondition: true, byAction: false }]);
      expectOk(await survey.execute(surveyExcluding([parent])));
      expect(expectOk(await usages.execute({ actor: admin, topicId: parent.toUpperCase() }))).toEqual({
        topicId: parent,
        productId,
        tickets: { count: 2, capped: false },
        children: [{ id: child, name: 'Problema de Login', archived: true }],
        cannedResponses: [{ id: REPLY, title: 'Reembolso', scope: 'PRODUCT' }],
        personalCannedResponses: 3,
        automationRules: [{ id: RULE, name: 'Urgentes', enabled: true, byCondition: true, byAction: false }],
        excludedFromSatisfactionSurvey: true,
      });
    });

    it('answers a topic used nowhere, and caps the ticket count', async () => {
      const topic = await addTopic('Facturación');
      expect(expectOk(await usages.execute({ actor: admin, topicId: topic }))).toMatchObject({ tickets: { count: 0, capped: false }, children: [], cannedResponses: [], personalCannedResponses: 0, automationRules: [], excludedFromSatisfactionSurvey: false });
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
