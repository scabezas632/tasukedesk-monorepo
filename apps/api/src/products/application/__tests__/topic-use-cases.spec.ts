import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err } from '../../../shared/kernel/result.js';
import { Product } from '../../domain/product.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import { InvalidTopicDataError, TopicArchivedError, TopicHasActiveChildrenError, TopicNameTakenError, TopicNotFoundError } from '../../domain/topic.errors.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { AddTopic } from '../add-topic.js';
import { ArchiveTopic } from '../archive-topic.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { RenameTopic } from '../rename-topic.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', agentId: ADMIN_ID, platformAdmin: true, memberships: [], teamIds: [] };
const SYSTEM: ActorRef = { type: 'SYSTEM', reason: 'scheduler' };
const adminOf = (productId: string, role: 'PRODUCT_ADMIN' | 'SUPERVISOR' = 'PRODUCT_ADMIN'): ActorRef => ({ type: 'AGENT', agentId: ADMIN_ID, platformAdmin: false, memberships: [{ productId, role }], teamIds: [] });

describe('topic use cases (ADR-0017, ADR-0020, ADR-0042)', () => {
  let products: InMemoryProductRepository;
  let topics: InMemoryTopicTreeRepository;
  let add: AddTopic;
  let rename: RenameTopic;
  let archive: ArchiveTopic;
  let productId: string;
  let admin: ActorRef;
  const events = () => topics.outbox.map((e) => e.type);
  /** The stored topic, as its tree has it. */
  const stored = async (topicId: string) => (await topics.findByTopic(topicId)).unwrap().topic(topicId);

  afterEach(() => {
    vi.restoreAllMocks(); // a spy on TopicTree.prototype outlives the test that made it
  });
  beforeEach(async () => {
    products = new InMemoryProductRepository();
    topics = new InMemoryTopicTreeRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const [policy, uow] = [new ProductConfigurationPolicy(), new InMemoryUnitOfWork()];
    add = new AddTopic(products, topics, policy, uow, contexts);
    rename = new RenameTopic(topics, policy, uow, contexts);
    archive = new ArchiveTopic(topics, policy, uow, contexts);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU' }, contexts.create({ actor: { type: 'SYSTEM', reason: 'seed' } })));
    expectOk(await products.save(product));
    productId = product.id;
    admin = adminOf(productId);
  });

  describe('AddTopic', () => {
    it('adds the topic, answering its id, with an event stamped with the acting admin and the correlation', async () => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Facturación', correlationId: 'corr-1' }));
      expect(await stored(topicId)).toEqual({ id: topicId, parentTopicId: null, name: 'Facturación', archived: false });
      expect((await topics.findByProduct(productId)).unwrap().productId).toBe(productId);
      expect(topics.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['products.topic-added', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { productId, topicId, parentTopicId: null }],
      ]);
    });

    it('rejects a blank name and a name an active topic has, writing nothing', async () => {
      expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' }));
      topics.outbox.length = 0;
      expectErr(await add.execute({ actor: admin, productId, name: ' ' }), InvalidTopicDataError);
      expectErr(await add.execute({ actor: admin, productId, name: 'ACCESO' }), TopicNameTakenError);
      expect(events()).toEqual([]);
    });

    it('rejects a product that does not exist', async () => {
      expectErr(await add.execute({ actor: adminOf(GHOST), productId: GHOST, name: 'Acceso' }), ProductNotFoundError);
    });

    // A product id arrives in any letter case (a path parameter), but memberships, products and topics hold the canonical form.
    it('accepts the id of the product in any letter case, and stores the topic under the canonical one', async () => {
      const lettered = '00000000-0000-7000-8000-0000000000ab';
      expectOk(await products.save(Product.fromSnapshot({ id: lettered, version: 0, name: 'Other', prefix: 'OTH', active: true, customerIdentity: null })));
      const { topicId } = expectOk(await add.execute({ actor: adminOf(lettered), productId: lettered.toUpperCase(), name: 'Acceso' }));
      expect((await topics.findByTopic(topicId)).unwrap().productId).toBe(lettered);
    });

    it('answers "no such product", without asking the store, for a value that is not an id (the Mongo repository would throw on it)', async () => {
      products.findById = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expectErr(await add.execute({ actor: adminOf('not-a-uuid'), productId: 'not-a-uuid', name: 'Acceso' }), ProductNotFoundError);
    });
  });

  describe('RenameTopic', () => {
    it('renames the topic', async () => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Facturación' }));
      expectOk(await rename.execute({ actor: admin, topicId, name: 'Cobros' }));
      expect((await stored(topicId))?.name).toBe('Cobros');
      expect(events()).toEqual(['products.topic-added', 'products.topic-renamed']);
    });

    it('rejects an unknown topic, a name that is taken, and an archived topic, writing nothing', async () => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Facturación' }));
      expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' }));
      const archived = expectOk(await add.execute({ actor: admin, productId, name: 'Viejo' })).topicId;
      expectOk(await archive.execute({ actor: admin, topicId: archived }));
      topics.outbox.length = 0;
      expectErr(await rename.execute({ actor: admin, topicId: GHOST, name: 'X' }), TopicNotFoundError);
      expectErr(await rename.execute({ actor: admin, topicId, name: 'acceso' }), TopicNameTakenError);
      expectErr(await rename.execute({ actor: admin, topicId: archived, name: 'Nuevo' }), TopicArchivedError);
      expect(events()).toEqual([]);
    });
  });

  describe('the id of a topic as it arrives (a path parameter, in any letter case, or garbage)', () => {
    it('finds the topic whatever the letter case of its id', async () => {
      const topicId = '00000000-0000-7000-8000-0000000000ab'; // letters, so that the upper case spelling differs
      expectOk(await topics.save(TopicTree.fromSnapshot({ id: productId, version: 0, topics: [{ id: topicId, parentTopicId: null, name: 'Acceso', archived: false }] })));
      expectOk(await rename.execute({ actor: admin, topicId: topicId.toUpperCase(), name: 'Entrada' }));
      expect((await stored(topicId))?.name).toBe('Entrada');
    });

    it('answers not found, without asking the store, for a value that is not an id (the Mongo repository would throw on it)', async () => {
      topics.findByTopic = () => Promise.reject(new Error('BSONError: Argument passed in must be a UUID'));
      expectErr(await rename.execute({ actor: admin, topicId: 'not-a-uuid', name: 'X' }), TopicNotFoundError);
      expectErr(await archive.execute({ actor: admin, topicId: 'not-a-uuid' }), TopicNotFoundError);
    });
  });

  describe('ArchiveTopic (a topic is archived, never deleted)', () => {
    it('archives the topic, keeps it, and frees its name', async () => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' }));
      expectOk(await archive.execute({ actor: admin, topicId }));
      expect(await stored(topicId)).toMatchObject({ archived: true, name: 'Acceso' });
      expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' }));
    });

    // The aggregate's answer is part of the outcome: if archiving ever refuses, the use case must not save and must say so.
    it('hands back a refusal of the aggregate instead of ignoring it', async () => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' }));
      topics.outbox.length = 0;
      vi.spyOn(TopicTree.prototype, 'archiveTopic').mockReturnValueOnce(Err(new TopicHasActiveChildrenError()));
      expectErr(await archive.execute({ actor: admin, topicId }), TopicHasActiveChildrenError);
      expect((await stored(topicId))?.archived).toBe(false);
      expect(events()).toEqual([]);
    });

    it('is idempotent and rejects an unknown topic', async () => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' }));
      expectOk(await archive.execute({ actor: admin, topicId }));
      topics.outbox.length = 0;
      expectOk(await archive.execute({ actor: admin, topicId }));
      expect(events()).toEqual([]);
      expectErr(await archive.execute({ actor: admin, topicId: GHOST }), TopicNotFoundError);
    });
  });

  // ADR-0017: only the PRODUCT_ADMIN of THAT product (taken from the topic itself for rename and archive).
  describe('authorization', () => {
    it.each([
      ['a SUPERVISOR of the product', (id: string) => adminOf(id, 'SUPERVISOR')],
      ['a PRODUCT_ADMIN of another product', () => adminOf(OTHER_PRODUCT)],
      ['a platform admin without a membership', () => PLATFORM_ADMIN],
      ['a service', (id: string): ActorRef => ({ type: 'SERVICE', productId: id, apiKeyId: ADMIN_ID, scopes: ['tickets:read'] })],
      ['the system', () => SYSTEM],
    ])('rejects %s on every use case, writing nothing', async (_, actorFor) => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' }));
      topics.outbox.length = 0;
      const actor = actorFor(productId);
      expectErr(await add.execute({ actor, productId, name: 'Otro' }), ProductAdministrationNotAllowedError);
      expectErr(await rename.execute({ actor, topicId, name: 'Otro' }), ProductAdministrationNotAllowedError);
      expectErr(await archive.execute({ actor, topicId }), ProductAdministrationNotAllowedError);
      expect(events()).toEqual([]);
      expect(await stored(topicId)).toMatchObject({ name: 'Acceso', archived: false });
    });
  });
});
