import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryInternalRequestTargetsReader } from '../../../../test/in-memory/in-memory-internal-request-targets.reader.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { Product } from '../../domain/product.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { ListInternalRequestTargets } from '../list-internal-request-targets.js';

const ADA = '00000000-0000-7000-8000-00000000ad02';
const SOME_PRODUCT = '00000000-0000-7000-8000-0000000000bb';

const agent = (overrides: Partial<Extract<ActorRef, { type: 'AGENT' }>> = {}): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [], ...overrides });

describe('the targets of an internal request (ADR-0110 §2): ListInternalRequestTargets', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  let products: InMemoryProductRepository;
  let trees: InMemoryTopicTreeRepository;
  let list: ListInternalRequestTargets;

  const aProduct = async (name: string, prefix: string, receives: boolean): Promise<string> => {
    const product = expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, ctx));
    product.configureInternalRequests(receives, ctx);
    expectOk(await products.save(product));
    return product.id;
  };

  beforeEach(() => {
    products = new InMemoryProductRepository();
    trees = new InMemoryTopicTreeRepository();
    list = new ListInternalRequestTargets(new InMemoryInternalRequestTargetsReader(products, trees));
  });

  it('answers the products that receive them by name, each with its active topics by level and by name within a level', async () => {
    const ti = await aProduct('TI', 'TI', true);
    const billing = await aProduct('Facturación', 'FAC', true);
    await aProduct('iBuilder', 'IBU', false);
    const tree = expectOk(TopicTree.plant(ti));
    const vpn = expectOk(tree.addTopic({ name: 'VPN', parentTopicId: null }, ctx));
    const access = expectOk(tree.addTopic({ name: 'Accesos', parentTopicId: null }, ctx));
    const laptop = expectOk(tree.addTopic({ name: 'Notebook', parentTopicId: access }, ctx));
    const gone = expectOk(tree.addTopic({ name: 'Archivado', parentTopicId: null }, ctx));
    expectOk(tree.archiveTopic(gone, ctx));
    expectOk(await trees.save(tree));

    expect(expectOk(await list.execute({ actor: agent() }))).toEqual({
      items: [
        { id: billing, name: 'Facturación', topics: [] },
        {
          id: ti,
          name: 'TI',
          topics: [
            { id: access, name: 'Accesos', parentTopicId: null, depth: 1 },
            { id: vpn, name: 'VPN', parentTopicId: null, depth: 1 },
            { id: laptop, name: 'Notebook', parentTopicId: access, depth: 2 },
          ],
        },
      ],
    });
  });

  it.each<[string, ActorRef]>([
    ['an agent without a role anywhere', agent()],
    ['an AGENT of another product', agent({ memberships: [{ productId: SOME_PRODUCT, role: 'AGENT' }] })],
    ['the tenant admin', agent({ tenantAdmin: true })],
  ])('answers them to %s', async (_, actor) => {
    const ti = await aProduct('TI', 'TI', true);
    expect(expectOk(await list.execute({ actor })).items.map((t) => t.id)).toEqual([ti]);
  });

  it('answers an empty list when no product receives them', async () => {
    await aProduct('iBuilder', 'IBU', false);
    expect(expectOk(await list.execute({ actor: agent() }))).toEqual({ items: [] });
  });

  it.each<[string, ActorRef]>([
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: SOME_PRODUCT, companyScope: false }],
    ['an API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: SOME_PRODUCT, apiKeyId: ADA, scopes: ['tickets:read'] }],
    ['an automation rule', { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: SOME_PRODUCT, ruleId: ADA }],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }],
  ])('refuses %s: only agents open internal requests', async (_, actor) => {
    await aProduct('TI', 'TI', true);
    expectErr(await list.execute({ actor }), ProductAdministrationNotAllowedError);
  });
});
