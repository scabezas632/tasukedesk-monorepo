import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTopicReader } from '../../../../test/in-memory/in-memory-topic.reader.js';
import { InMemoryTopicRepository } from '../../../../test/in-memory/in-memory-topic.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { encodeIdCursor } from '../../../shared/application/page-query.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { Topic } from '../../domain/topic.js';
import { ListTopics } from '../list-topics.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';

const PRODUCT = '00000000-0000-7000-8000-00000000ab0a'; // an id WITH letters: its upper case is another text
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const agentWith = (...memberships: Array<[string, ProductRole]>): ActorRef => ({
  type: 'AGENT',
  agentId: '00000000-0000-7000-8000-00000000ad02',
  platformAdmin: false,
  memberships: memberships.map(([productId, role]) => ({ productId, role })),
  teamIds: [],
});
const adminOfProduct = agentWith([PRODUCT, 'PRODUCT_ADMIN']);

/**
 * Reading the topics (ADR-0017, ADR-0020): topics are configuration of the product, so they are read by whoever may configure it: a PRODUCT_ADMIN of the product. The
 * platform mark does not run a product it has no membership in, and AGENT and SUPERVISOR read no configuration. The policy answers before the store is asked.
 */
describe('reading the topics: ListTopics', () => {
  let repository: InMemoryTopicRepository;
  let reader: InMemoryTopicReader;
  let list: ListTopics;
  let ctx: ReturnType<DefaultDomainContextFactory['create']>;

  beforeEach(() => {
    repository = new InMemoryTopicRepository();
    reader = new InMemoryTopicReader(repository);
    list = new ListTopics(reader, new ProductConfigurationPolicy());
    ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', reason: 'test' } });
  });
  const seed = async (name: string, productId = PRODUCT, archived = false): Promise<string> => {
    const topic = expectOk(Topic.create({ productId, name }, ctx));
    if (archived) expectOk(topic.archive(ctx));
    expectOk(await repository.save(topic));
    return topic.id;
  };

  it.each<[string, ActorRef]>([
    ['an AGENT of the product', agentWith([PRODUCT, 'AGENT'])],
    ['a SUPERVISOR of the product', agentWith([PRODUCT, 'SUPERVISOR'])],
    ['a PRODUCT_ADMIN of another product', agentWith([OTHER, 'PRODUCT_ADMIN'])],
    ['a platform admin without a membership', { type: 'AGENT', agentId: 'a', platformAdmin: true, memberships: [], teamIds: [] }],
    ['a customer', { type: 'CONTACT', contactId: 'c', productId: PRODUCT, companyScope: false }],
    ['a service, whatever its scopes', { type: 'SERVICE', productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
  ])('refuses %s, before the store is asked', async (_, actor) => {
    await seed('Facturación');
    const asked = vi.spyOn(reader, 'page');
    expect(expectErr(await list.execute({ actor, productId: PRODUCT }), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_ADMIN');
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

  it('tells what a topic is: its name and whether it is archived, archived ones included', async () => {
    const active = await seed('Facturación');
    const archived = await seed('Acceso', PRODUCT, true);
    expect(expectOk(await list.execute({ actor: adminOfProduct, productId: PRODUCT })).items).toEqual([
      { id: archived, productId: PRODUCT, name: 'Acceso', archived: true },
      { id: active, productId: PRODUCT, name: 'Facturación', archived: false },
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
