import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTopicReader } from '../../../../test/in-memory/in-memory-topic.reader.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CustomerTopicsNotAllowedError } from '../../domain/topic.errors.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { ListCustomerTopics, TopicsRequireProductKeyError } from '../list-customer-topics.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const customer = (productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', productId, companyScope: false });

// ADR-0042 and the customer topics read of slice 8d: the widget offers the ACTIVE topics of the customer's product as a cascade; the product is the token's, never a parameter.
describe('ListCustomerTopics', () => {
  let trees: InMemoryTopicTreeRepository;
  let list: ListCustomerTopics;
  const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const plant = async (productId: string, topics: Array<[string, string | null, boolean?]>): Promise<Record<string, string>> => {
    const tree = expectOk(TopicTree.plant(productId));
    const ids: Record<string, string> = {};
    for (const [name, parent, archived] of topics) {
      ids[name] = expectOk(tree.addTopic({ name, parentTopicId: parent === null ? null : (ids[parent] ?? null) }, ctx));
      if (archived === true) expectOk(tree.archiveTopic(ids[name], ctx));
    }
    expectOk(await trees.save(tree));
    return ids;
  };

  beforeEach(() => {
    trees = new InMemoryTopicTreeRepository();
    list = new ListCustomerTopics(new InMemoryTopicReader(trees));
  });

  it('answers the active topics of the product of the token as a tree: parents before their children, each level by name, and only id, name, parent and depth', async () => {
    const ids = await plant(PRODUCT, [['Facturación', null], ['Aplicación móvil', null], ['Problema de inicio de sesión', 'Aplicación móvil'], ['Archivado', null, true]]);
    await plant(OTHER, [['De otro producto', null]]);
    const { items } = expectOk(await list.execute({ actor: customer() }));
    expect(items).toEqual([
      { id: ids['Aplicación móvil'], name: 'Aplicación móvil', parentTopicId: null, depth: 1 },
      { id: ids['Facturación'], name: 'Facturación', parentTopicId: null, depth: 1 },
      { id: ids['Problema de inicio de sesión'], name: 'Problema de inicio de sesión', parentTopicId: ids['Aplicación móvil'], depth: 2 },
    ]);
  });

  it('answers an empty tree for a product without topics', async () => {
    expect(expectOk(await list.execute({ actor: customer(OTHER) })).items).toEqual([]);
  });

  it.each<[string, ActorRef]>([
    ['an agent', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: true, memberships: [], teamIds: [] }],
    ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create'] }],
  ])('is refused to %s: the customer topics are the customer\'s read (agents have the configuration)', async (_, actor) => {
    expectErr(await list.execute({ actor }), CustomerTopicsNotAllowedError);
  });

  // ADR-0116 §9: the widget of a group reads its topics under its aliases (`GET /v1/me/aliases`); `GET /v1/me/topics` is the product widget's only, so there is one way to read them.
  it('refuses a customer of a product group with TOPICS_REQUIRE_PRODUCT_KEY, reading nothing', async () => {
    await plant(PRODUCT, [['Facturación', null]]);
    const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', groupId: '00000000-0000-7000-8000-0000000000ee', companyScope: false };
    expect(expectErr(await list.execute({ actor: ofGroup }), TopicsRequireProductKeyError).code).toBe('TOPICS_REQUIRE_PRODUCT_KEY');
  });
});
