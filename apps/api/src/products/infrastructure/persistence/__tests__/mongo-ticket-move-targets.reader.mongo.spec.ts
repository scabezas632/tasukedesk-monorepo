import { productsEventSchemas, productsTopicEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Product } from '../../../domain/product.js';
import { Team } from '../../../domain/team.js';
import { MongoProductRepository } from '../mongo-product.repository.js';
import { MongoTeamRepository } from '../mongo-team.repository.js';
import { MongoTicketMoveTargetsReader, TICKET_MOVE_HELP_DESK_PROJECTION, TICKET_MOVE_TARGET_FILTER, TICKET_MOVE_TARGET_PROJECTION } from '../mongo-ticket-move-targets.reader.js';
import { MongoTopicTreeRepository } from '../mongo-topic-tree.repository.js';
import { TOPIC_TREE_PROJECTION } from '../mongo-topic.reader.js';
import { ProductSchema } from '../product.schema.js';
import type { ProductDoc } from '../product.schema.js';
import { TeamSchema } from '../team.schema.js';
import type { TeamDoc } from '../team.schema.js';
import { TopicTreeSchema } from '../topic-tree.schema.js';
import type { TopicTreeDoc } from '../topic-tree.schema.js';
import { ticketMoveTargetsReaderContract } from './ticket-move-targets.reader.contract.js';

describe('MongoTicketMoveTargetsReader', () => {
  let db: TestDatabase;
  let products: Model<ProductDoc>;
  let teams: Model<TeamDoc>;
  let trees: Model<TopicTreeDoc>;
  let outbox: Model<OutboxDoc>;
  let productRepository: MongoProductRepository;
  let teamRepository: MongoTeamRepository;
  let treeRepository: MongoTopicTreeRepository;
  let reader: MongoTicketMoveTargetsReader;
  let resetDirectory: () => Promise<void>;

  beforeAll(async () => {
    db = await openTestDatabase();
    products = db.connection.model<ProductDoc>('Product', ProductSchema);
    teams = db.connection.model<TeamDoc>('Team', TeamSchema);
    trees = db.connection.model<TopicTreeDoc>('TopicTree', TopicTreeSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([products.init(), teams.init(), trees.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsEventSchemas, ...productsTopicEventSchemas })) schemas.register(type, schema);
    const writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas));
    const built = await testDirectory(db);
    resetDirectory = built.reset;
    productRepository = new MongoProductRepository(scoped(products), writer, built.directory);
    teamRepository = new MongoTeamRepository(scoped(teams), writer);
    treeRepository = new MongoTopicTreeRepository(scoped(trees), writer);
    reader = new MongoTicketMoveTargetsReader(scoped(products), scoped(teams), scoped(trees));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([products.deleteMany({}), teams.deleteMany({}), trees.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  };

  ticketMoveTargetsReaderContract(() => Promise.resolve({ reader, products: productRepository, teams: teamRepository, trees: treeRepository, reset }));

  describe('what it asks the store', () => {
    it('asks for the active products reading only their name, then the help desks of those products alone, then their topics', async () => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expectOk(await productRepository.save(expectOk(Product.create({ name: 'Portal', prefix: 'POR', timeZone: 'America/Santiago' }, ctx))));
      const askedProducts = vi.spyOn(products.collection, 'find');
      const askedTeams = vi.spyOn(teams.collection, 'find');
      const askedTrees = vi.spyOn(trees.collection, 'find');
      expect(await reader.list()).toEqual([]);
      expect(askedProducts.mock.calls[0]?.[0]).toMatchObject(TICKET_MOVE_TARGET_FILTER);
      expect(askedProducts.mock.calls[0]?.[1]).toMatchObject({ projection: TICKET_MOVE_TARGET_PROJECTION });
      expect(TICKET_MOVE_TARGET_FILTER).toEqual({ active: true });
      expect(TICKET_MOVE_TARGET_PROJECTION).toEqual({ name: 1 });
      expect(askedTeams.mock.calls[0]?.[0]).toMatchObject({ level: 1 });
      expect(askedTeams.mock.calls[0]?.[1]).toMatchObject({ projection: TICKET_MOVE_HELP_DESK_PROJECTION });
      expect(TICKET_MOVE_HELP_DESK_PROJECTION).toEqual({ productId: 1 });
      expect(askedTrees).not.toHaveBeenCalled(); // no product takes tickets: no topic is read
    });

    it('asks nothing of the teams nor the topics when no product is active', async () => {
      await reset();
      const askedTeams = vi.spyOn(teams.collection, 'find');
      const askedTrees = vi.spyOn(trees.collection, 'find');
      expect(await reader.list()).toEqual([]);
      expect(askedTeams).not.toHaveBeenCalled();
      expect(askedTrees).not.toHaveBeenCalled();
    });

    it('reads the topics of the products that take tickets alone, their topics only', async () => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      const taking = expectOk(Product.create({ name: 'Portal', prefix: 'POR', timeZone: 'America/Santiago' }, ctx));
      expectOk(await productRepository.save(taking));
      expectOk(await productRepository.save(expectOk(Product.create({ name: 'Agenda', prefix: 'AGE', timeZone: 'America/Santiago' }, ctx)))); // no help desk: takes no tickets
      expectOk(await teamRepository.save(expectOk(Team.create({ productId: taking.id, name: 'POR help desk', level: 1 }, ctx))));
      const takingDoc = await products.collection.findOne({ name: 'Portal' });
      const askedTrees = vi.spyOn(trees.collection, 'find');
      expect((await reader.list()).map((row) => row.id)).toEqual([taking.id]);
      expect(askedTrees).toHaveBeenCalledTimes(1);
      expect(askedTrees.mock.calls[0]?.[0]).toMatchObject({ _id: { $in: [takingDoc?._id] } });
      expect(askedTrees.mock.calls[0]?.[1]).toMatchObject({ projection: TOPIC_TREE_PROJECTION });
      expect(TOPIC_TREE_PROJECTION).toEqual({ topics: 1 });
    });
  });
});
