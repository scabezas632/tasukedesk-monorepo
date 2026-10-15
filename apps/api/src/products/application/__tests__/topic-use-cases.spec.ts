import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryProductRepository } from '../../../../test/in-memory/in-memory-product.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { DomainError } from '../../../shared/kernel/domain-error.js';
import { Err } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { TopicTreeRepository } from '../../domain/topic-tree.repository.js';
import { Product } from '../../domain/product.js';
import { ProductAdministrationNotAllowedError, ProductNotFoundError } from '../../domain/product.errors.js';
import {
  InvalidTopicDataError,
  TopicArchivedError,
  TopicDepthExceededError,
  TopicHasActiveChildrenError,
  TopicMoveCycleError,
  TopicNameTakenError,
  TopicNotFoundError,
  TopicParentArchivedError,
  TopicParentNotAvailableError,
} from '../../domain/topic.errors.js';
import { TopicTree } from '../../domain/topic-tree.js';
import { AddTopic } from '../add-topic.js';
import { ArchiveTopic } from '../archive-topic.js';
import { MoveTopic } from '../move-topic.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import { RenameTopic } from '../rename-topic.js';
import { RestoreTopic } from '../restore-topic.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const GHOST = '00000000-0000-7000-8000-0000000000ee';
const ADMIN_ID = '00000000-0000-7000-8000-00000000ad02';
const PLATFORM_ADMIN: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: true, memberships: [], teamIds: [] };
const SYSTEM: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' };
const adminOf = (productId: string, role: 'PRODUCT_ADMIN' | 'SUPERVISOR' = 'PRODUCT_ADMIN'): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADMIN_ID, tenantAdmin: false, memberships: [{ productId, role }], teamIds: [] });

describe('topic use cases (ADR-0017, ADR-0020, ADR-0042)', () => {
  let products: InMemoryProductRepository;
  let topics: InMemoryTopicTreeRepository;
  let add: AddTopic;
  let rename: RenameTopic;
  let archive: ArchiveTopic;
  let move: MoveTopic;
  let restore: RestoreTopic;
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
    move = new MoveTopic(topics, policy, uow, contexts);
    restore = new RestoreTopic(topics, policy, uow, contexts);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } })));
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

  describe('AddTopic under a parent (ADR-0042: a tree of up to three levels)', () => {
    it('adds a child under an active topic of the product, recording its parent', async () => {
      const parent = expectOk(await add.execute({ actor: admin, productId, name: 'Aplicación Mobile' })).topicId;
      topics.outbox.length = 0;
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Problema de Login', parentTopicId: parent }));
      expect(await stored(topicId)).toMatchObject({ parentTopicId: parent, name: 'Problema de Login' });
      expect(topics.outbox.map((e) => e.payload)).toEqual([{ productId, topicId, parentTopicId: parent }]);
    });

    it('takes the id of the parent in any letter case', async () => {
      const parent = '00000000-0000-7000-8000-0000000000ab';
      expectOk(await topics.save(TopicTree.fromSnapshot({ id: productId, version: 0, topics: [{ id: parent, parentTopicId: null, name: 'Raíz', archived: false }] })));
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Hijo', parentTopicId: parent.toUpperCase() }));
      expect((await stored(topicId))?.parentTopicId).toBe(parent);
    });

    it('rejects a parent that is unknown, of another product, archived or not an id, and a fourth level, writing nothing', async () => {
      const other = Product.fromSnapshot({ id: OTHER_PRODUCT, version: 0, name: 'Other', prefix: 'OTH', active: true, customerIdentity: null });
      expectOk(await products.save(other));
      const foreign = expectOk(await add.execute({ actor: adminOf(other.id), productId: other.id, name: 'Ajeno' })).topicId;
      const a = expectOk(await add.execute({ actor: admin, productId, name: 'A' })).topicId;
      const b = expectOk(await add.execute({ actor: admin, productId, name: 'B', parentTopicId: a })).topicId;
      const c = expectOk(await add.execute({ actor: admin, productId, name: 'C', parentTopicId: b })).topicId;
      const old = expectOk(await add.execute({ actor: admin, productId, name: 'Viejo' })).topicId;
      expectOk(await archive.execute({ actor: admin, topicId: old }));
      topics.outbox.length = 0;
      for (const parentTopicId of [GHOST, foreign, old, 'not-a-uuid']) {
        expectErr(await add.execute({ actor: admin, productId, name: 'Hijo', parentTopicId }), TopicParentNotAvailableError);
      }
      expectErr(await add.execute({ actor: admin, productId, name: 'D', parentTopicId: c }), TopicDepthExceededError);
      expect(events()).toEqual([]);
    });

    it('rejects any parent for a product that has no topic yet', async () => {
      expectErr(await add.execute({ actor: admin, productId, name: 'Hijo', parentTopicId: GHOST }), TopicParentNotAvailableError);
      expect((await topics.findByProduct(productId)).isNone()).toBe(true);
    });
  });

  describe('MoveTopic (its subtree moves with it; ids never change)', () => {
    const chain = async () => {
      const mobile = expectOk(await add.execute({ actor: admin, productId, name: 'Aplicación Mobile' })).topicId;
      const login = expectOk(await add.execute({ actor: admin, productId, name: 'Problema de Login', parentTopicId: mobile })).topicId;
      const web = expectOk(await add.execute({ actor: admin, productId, name: 'Portal Web' })).topicId;
      topics.outbox.length = 0;
      return { mobile, login, web };
    };

    it('moves a topic under another parent, and to the root, recording both parents', async () => {
      const { mobile, login, web } = await chain();
      expectOk(await move.execute({ actor: admin, topicId: login, parentTopicId: web, correlationId: 'corr-2' }));
      expect((await stored(login))?.parentTopicId).toBe(web);
      expectOk(await move.execute({ actor: admin, topicId: login.toUpperCase(), parentTopicId: null }));
      expect((await stored(login))?.parentTopicId).toBeNull();
      expect(topics.outbox.map((e) => [e.type, e.correlationId, e.payload])).toEqual([
        ['products.topic-moved', 'corr-2', { productId, topicId: login, fromParentTopicId: mobile, toParentTopicId: web }],
        ['products.topic-moved', expect.any(String), { productId, topicId: login, fromParentTopicId: web, toParentTopicId: null }],
      ]);
    });

    it('writes nothing for the parent it already has', async () => {
      const { mobile, login } = await chain();
      expectOk(await move.execute({ actor: admin, topicId: login, parentTopicId: mobile.toUpperCase() }));
      expect(events()).toEqual([]);
    });

    it('rejects a cycle, a parent that is not available, an unknown topic and a name taken among the new siblings, writing nothing', async () => {
      const { mobile, login, web } = await chain();
      expectOk(await add.execute({ actor: admin, productId, name: 'problema de login', parentTopicId: web }));
      topics.outbox.length = 0;
      expectErr(await move.execute({ actor: admin, topicId: mobile, parentTopicId: login }), TopicMoveCycleError);
      expectErr(await move.execute({ actor: admin, topicId: login, parentTopicId: GHOST }), TopicParentNotAvailableError);
      expectErr(await move.execute({ actor: admin, topicId: login, parentTopicId: 'not-a-uuid' }), TopicParentNotAvailableError);
      expectErr(await move.execute({ actor: admin, topicId: GHOST, parentTopicId: null }), TopicNotFoundError);
      expectErr(await move.execute({ actor: admin, topicId: 'not-a-uuid', parentTopicId: null }), TopicNotFoundError);
      expectErr(await move.execute({ actor: admin, topicId: login, parentTopicId: web }), TopicNameTakenError);
      expect(events()).toEqual([]);
    });

    // Review R3: an archived topic is history (ADR-0042, like a rename): it is restored first, then moved.
    it('rejects moving an archived topic, writing nothing, and moves it once restored', async () => {
      const { login, web } = await chain();
      expectOk(await archive.execute({ actor: admin, topicId: login }));
      topics.outbox.length = 0;
      expectErr(await move.execute({ actor: admin, topicId: login, parentTopicId: web }), TopicArchivedError);
      expectErr(await move.execute({ actor: admin, topicId: login, parentTopicId: null }), TopicArchivedError);
      expect(events()).toEqual([]);
      expectOk(await restore.execute({ actor: admin, topicId: login }));
      expectOk(await move.execute({ actor: admin, topicId: login, parentTopicId: web }));
      expect((await stored(login))?.parentTopicId).toBe(web);
    });

    it('rejects a parent of another product: a tree holds the topics of one product only', async () => {
      const { login } = await chain();
      const other = Product.fromSnapshot({ id: OTHER_PRODUCT, version: 0, name: 'Other', prefix: 'OTH', active: true, customerIdentity: null });
      expectOk(await products.save(other));
      const foreign = expectOk(await add.execute({ actor: adminOf(other.id), productId: other.id, name: 'Ajeno' })).topicId;
      expectErr(await move.execute({ actor: admin, topicId: login, parentTopicId: foreign }), TopicParentNotAvailableError);
    });
  });

  describe('archive and restore across the tree (ADR-0042)', () => {
    it('refuses to archive a topic with active children, and restores a topic only under an active parent', async () => {
      const parent = expectOk(await add.execute({ actor: admin, productId, name: 'Aplicación Mobile' })).topicId;
      const child = expectOk(await add.execute({ actor: admin, productId, name: 'Problema de Login', parentTopicId: parent })).topicId;
      topics.outbox.length = 0;
      expectErr(await archive.execute({ actor: admin, topicId: parent }), TopicHasActiveChildrenError);
      expect(events()).toEqual([]);
      expectOk(await archive.execute({ actor: admin, topicId: child }));
      expectOk(await archive.execute({ actor: admin, topicId: parent }));
      expectErr(await restore.execute({ actor: admin, topicId: child }), TopicParentArchivedError);
      expectOk(await restore.execute({ actor: admin, topicId: parent.toUpperCase() }));
      expectOk(await restore.execute({ actor: admin, topicId: child }));
      expect(events()).toEqual(['products.topic-archived', 'products.topic-archived', 'products.topic-restored', 'products.topic-restored']);
    });

    it('restores idempotently, and rejects an unknown topic and a name an active sibling took meanwhile', async () => {
      const old = expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' })).topicId;
      expectOk(await archive.execute({ actor: admin, topicId: old }));
      expectOk(await add.execute({ actor: admin, productId, name: 'ACCESO' }));
      topics.outbox.length = 0;
      expectErr(await restore.execute({ actor: admin, topicId: old }), TopicNameTakenError);
      expectErr(await restore.execute({ actor: admin, topicId: GHOST }), TopicNotFoundError);
      const active = expectOk(await add.execute({ actor: admin, productId, name: 'Otro' })).topicId;
      topics.outbox.length = 0;
      expectOk(await restore.execute({ actor: admin, topicId: active }));
      expect(events()).toEqual([]);
    });
  });

  // ADR-0017: only the PRODUCT_ADMIN of THAT product (taken from the topic itself for rename and archive).
  describe('authorization', () => {
    it.each([
      ['a SUPERVISOR of the product', (id: string) => adminOf(id, 'SUPERVISOR')],
      ['a PRODUCT_ADMIN of another product', () => adminOf(OTHER_PRODUCT)],
      ['a platform admin without a membership', () => PLATFORM_ADMIN],
      ['a service', (id: string): ActorRef => ({ type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: id, apiKeyId: ADMIN_ID, scopes: ['tickets:read'] })],
      ['the system', () => SYSTEM],
    ])('rejects %s on every use case, writing nothing', async (_, actorFor) => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Acceso' }));
      topics.outbox.length = 0;
      const actor = actorFor(productId);
      expectErr(await add.execute({ actor, productId, name: 'Otro' }), ProductAdministrationNotAllowedError);
      expectErr(await rename.execute({ actor, topicId, name: 'Otro' }), ProductAdministrationNotAllowedError);
      expectErr(await archive.execute({ actor, topicId }), ProductAdministrationNotAllowedError);
      expectErr(await move.execute({ actor, topicId, parentTopicId: null }), ProductAdministrationNotAllowedError);
      expectErr(await restore.execute({ actor, topicId }), ProductAdministrationNotAllowedError);
      expect(events()).toEqual([]);
      expect(await stored(topicId)).toMatchObject({ name: 'Acceso', archived: false });
    });
  });

  // Review R3: the topics of a product are one aggregate, so two writes on one product meet on its version. The use cases load, decide and save again (a bounded number of
  // times) instead of answering 409 to an admin whose change is still valid on the newer tree.
  describe('concurrent writes on the tree of one product', () => {
    /** Holds every load until `racers` loads happened, so that they all read the same version of the tree and all but one lose the save. Later loads pass. */
    class RacingTrees implements TopicTreeRepository {
      private loads = 0;
      private release: () => void = () => undefined;
      private readonly ready = new Promise<void>((resolve) => (this.release = resolve));
      constructor(private readonly inner: TopicTreeRepository, private readonly racers: number) {}
      private async held<T>(load: Promise<T>): Promise<T> {
        const found = await load;
        this.loads += 1;
        if (this.loads === this.racers) this.release();
        if (this.loads <= this.racers) await this.ready;
        return found;
      }
      findByProduct(productId: string): Promise<Option<TopicTree>> {
        return this.held(this.inner.findByProduct(productId));
      }
      findByTopic(topicId: string): Promise<Option<TopicTree>> {
        return this.held(this.inner.findByTopic(topicId));
      }
      save(tree: TopicTree): Promise<Result<void, ConcurrencyError>> {
        return this.inner.save(tree);
      }
    }
    const contexts = () => new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
    const names = async () => (await topics.findByProduct(productId)).unwrap().topics().map((t) => t.name).sort();

    it('lets two concurrent adds of different names both succeed: the one that lost the save loads the tree again', async () => {
      expectOk(await add.execute({ actor: admin, productId, name: 'Existente' })); // the tree exists: both adds load the same version
      const racing = new RacingTrees(topics, 2);
      const racingAdd = new AddTopic(products, racing, new ProductConfigurationPolicy(), new InMemoryUnitOfWork(), contexts());
      const results = await Promise.all([racingAdd.execute({ actor: admin, productId, name: 'Pagos' }), racingAdd.execute({ actor: admin, productId, name: 'Acceso' })]);
      results.forEach((r) => expectOk(r));
      expect(await names()).toEqual(['Acceso', 'Existente', 'Pagos']);
    });

    it('lets an add and a rename that race on one product both succeed', async () => {
      const { topicId } = expectOk(await add.execute({ actor: admin, productId, name: 'Facturación' }));
      const racing = new RacingTrees(topics, 2);
      const [policy, uow] = [new ProductConfigurationPolicy(), new InMemoryUnitOfWork()];
      const [added, renamed] = await Promise.all([
        new AddTopic(products, racing, policy, uow, contexts()).execute({ actor: admin, productId, name: 'Acceso' }),
        new RenameTopic(racing, policy, uow, contexts()).execute({ actor: admin, topicId, name: 'Cobros' }),
      ]);
      expectOk(added);
      expectOk(renamed);
      expect(await names()).toEqual(['Acceso', 'Cobros']);
    });

    it('still answers the conflict after three attempts that all lost, and stops there, on every use case of the tree', async () => {
      // Two roots, a child to rename, move and archive, and an archived topic to restore: each use case below really saves.
      const [rootA, rootB] = [expectOk(await add.execute({ actor: admin, productId, name: 'Raíz A' })).topicId, expectOk(await add.execute({ actor: admin, productId, name: 'Raíz B' })).topicId];
      const child = expectOk(await add.execute({ actor: admin, productId, name: 'Hijo', parentTopicId: rootA })).topicId;
      const old = expectOk(await add.execute({ actor: admin, productId, name: 'Viejo' })).topicId;
      expectOk(await archive.execute({ actor: admin, topicId: old }));
      let saves = 0;
      const losing: TopicTreeRepository = {
        findByProduct: (id) => topics.findByProduct(id),
        findByTopic: (id) => topics.findByTopic(id),
        save: () => {
          saves += 1;
          return Promise.resolve(Err(new ConcurrencyError('TopicTree', productId)));
        },
      };
      const [policy, uow] = [new ProductConfigurationPolicy(), new InMemoryUnitOfWork()];
      const runs: ReadonlyArray<readonly [string, () => Promise<Result<unknown, DomainError>>]> = [
        ['add', () => new AddTopic(products, losing, policy, uow, contexts()).execute({ actor: admin, productId, name: 'Pagos' })],
        ['rename', () => new RenameTopic(losing, policy, uow, contexts()).execute({ actor: admin, topicId: child, name: 'Otro' })],
        ['move', () => new MoveTopic(losing, policy, uow, contexts()).execute({ actor: admin, topicId: child, parentTopicId: rootB })],
        ['archive', () => new ArchiveTopic(losing, policy, uow, contexts()).execute({ actor: admin, topicId: child })],
        ['restore', () => new RestoreTopic(losing, policy, uow, contexts()).execute({ actor: admin, topicId: old })],
      ];
      for (const [name, run] of runs) {
        saves = 0;
        expectErr(await run(), ConcurrencyError);
        expect(saves, name).toBe(3);
      }
    });
  });
});
