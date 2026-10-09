import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTopicReader } from '../../../../test/in-memory/in-memory-topic.reader.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { ListTopics } from '../list-topics.js';
import { ProductMemberReadPolicy } from '../product-member-read.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-00000000ab0a'; // an id WITH letters: its upper case is another text
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const agentWith = (...memberships: Array<[string, ProductRole]>): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad02',
  platformAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds: [],
});
const adminOfProduct = agentWith([PRODUCT, 'PRODUCT_ADMIN']);

/**
 * Reading the topics (ADR-0017, ADR-0020): topics are configuration of the product, so they are read by everybody who holds a role in the product (ADR-0038). The
 * platform mark does not run a product it has no membership in. The policy answers before the store is asked.
 */
describe('reading the topics: ListTopics', () => {
  let repository: InMemoryTopicTreeRepository;
  let reader: InMemoryTopicReader;
  let list: ListTopics;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryTopicTreeRepository();
    reader = new InMemoryTopicReader(repository);
    list = new ListTopics(reader, new ProductMemberReadPolicy());
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  });
  const seed = async (name: string, productId = PRODUCT, archived = false, parentTopicId: string | null = null): Promise<string> => {
    const found = await repository.findByProduct(productId);
    const tree = found.isSome() ? found.unwrap() : expectOk(TopicTree.plant(productId));
    const id = expectOk(tree.addTopic({ name, parentTopicId }, ctx));
    if (archived) expectOk(tree.archiveTopic(id, ctx));
    expectOk(await repository.save(tree));
    return id;
  };

  it.each<[string, ProductRole]>([['an AGENT', 'AGENT'], ['a SUPERVISOR', 'SUPERVISOR']])('answers the topics, archived ones included, to %s of the product (ADR-0038)', async (_, role) => {
    const [active, archived] = [await seed('Activo'), await seed('Archivado', PRODUCT, true)];
    expect(expectOk(await list.execute({ actor: agentWith([PRODUCT, role]), productId: PRODUCT })).items.map((row) => row.id)).toEqual([archived, active]);
  });

  it.each<[string, ActorRef]>([
    ['a PRODUCT_ADMIN of another product', agentWith([OTHER, 'PRODUCT_ADMIN'])],
    ['a platform admin without a membership', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', platformAdmin: true, memberships: [], teamIds: [] }],
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: PRODUCT, companyScope: false }],
    ['a service, whatever its scopes', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
  ])('refuses %s, before the store is asked', async (_, actor) => {
    await seed('Facturación');
    const asked = vi.spyOn(reader, 'page');
    expect(expectErr(await list.execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
    expect(asked).not.toHaveBeenCalled();
  });

  it('refuses the same way a product that does not exist: it is no oracle for outsiders', async () => {
    expectErr(await list.execute({ actor: agentWith([OTHER, 'PRODUCT_ADMIN']), productId: '00000000-0000-7000-8000-0000000000ee' }), ProductAdministrationNotAllowedError);
  });

  it('answers the topics of the product newest first, a page at a time, none of another product, with a cursor to the rest and none after the last page', async () => {
    const [a, b, c] = [await seed('A'), await seed('B'), await seed('C')];
    await seed('Of another product', OTHER);
    const first = expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT, limit: 2 }));
    expect(first.items.map((row) => row.id)).toEqual([c, b]);
    expect(first.nextCursor).toBe(encodeIdCursor(b));
    const second = expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT, limit: 2, ...(first.nextCursor === null ? {} : { cursor: first.nextCursor }) }));
    expect(second.items.map((row) => row.id)).toEqual([a]);
    expect(second.nextCursor).toBeNull();
  });

  it('answers an empty page for a product that has no topic yet', async () => {
    expect(expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT }))).toEqual({ items: [], nextCursor: null });
  });

  it('tells what a topic is: its name, its parent, its depth and whether it is archived, archived ones included (ADR-0042)', async () => {
    const active = await seed('Facturación');
    const archived = await seed('Acceso', PRODUCT, true, active);
    expect(expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT })).items).toEqual([
      { id: archived, productId: PRODUCT, parentTopicId: active, depth: 2, name: 'Acceso', archived: true },
      { id: active, productId: PRODUCT, parentTopicId: null, depth: 1, name: 'Facturación', archived: false },
    ]);
  });

  it('finds the product by any spelling of its id', async () => {
    const id = await seed('A');
    expect(expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT.toUpperCase() })).items.map((row) => row.id)).toEqual([id]);
  });

  it.each([
    ['a limit of zero', { limit: 0 }, 'limit'],
    ['a limit over 100', { limit: 101 }, 'limit'],
    ['a cursor the API did not make', { cursor: 'not-a-cursor' }, 'cursor'],
  ] as const)('refuses %s naming the field and never the value', async (_, query, field) => {
    const refused = expectErr(await list.execute({ actor: adminOfProduct, productId: PRODUCT, ...query }), InvalidListQueryError);
    expect(refused.field).toBe(field);
    expect(refused.message).not.toContain('not-a-cursor');
  });
});
