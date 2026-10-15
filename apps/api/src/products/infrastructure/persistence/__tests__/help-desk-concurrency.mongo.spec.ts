import { productsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeTeamTicketOwnership } from '../../../../../test/fakes/fake-products-ports.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { Rendezvous } from '../../../../../test/support/rendezvous.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ChangeTeamLevel } from '../../../application/change-team-level.js';
import { CreateTeam } from '../../../application/create-team.js';
import { TeamAdministrationPolicy } from '../../../application/team-administration.policy.js';
import { Product } from '../../../domain/product.js';
import { HelpDeskAlreadyExistsError } from '../../../domain/team.errors.js';
import type { TeamRepository } from '../../../domain/team.repository.js';
import { MongoProductRepository } from '../mongo-product.repository.js';
import { MongoTeamRepository } from '../mongo-team.repository.js';
import { ProductSchema } from '../product.schema.js';
import type { ProductDoc } from '../product.schema.js';
import { TeamSchema } from '../team.schema.js';
import type { TeamDoc } from '../team.schema.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';

/** The real repository, except that the first `parties` callers of `findHelpDesk` all see the product WITHOUT a help desk, then meet. */
function blindUntilBoth(repository: MongoTeamRepository, parties: number): TeamRepository {
  const rendezvous = new Rendezvous(parties);
  return {
    findById: (id) => repository.findById(id),
    findIdsByMember: (agentId) => repository.findIdsByMember(agentId),
    findHelpDesk: async (productId) => {
      const found = await repository.findHelpDesk(productId);
      await rendezvous.wait(); // both read before either committed: the check cannot stop them
      return found;
    },
    save: (team) => repository.save(team),
  };
}

/** Real transactions on the in-memory replica set (ADR-0025: exactly one level-1 team per product). */
describe('one help desk per product under concurrency (ADR-0025)', () => {
  let db: TestDatabase;
  let teams: Model<TeamDoc>;
  let outbox: Model<OutboxDoc>;
  let teamRepository: MongoTeamRepository;
  let productRepository: MongoProductRepository;
  let unitOfWork: MongoTransactionRunner;
  let productId: string;
  let productAdmin: ActorRef;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const policy = new TeamAdministrationPolicy();

  beforeAll(async () => {
    db = await openTestDatabase();
    const products = db.connection.model<ProductDoc>('Product', ProductSchema);
    teams = db.connection.model<TeamDoc>('Team', TeamSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([products.init(), teams.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    teamRepository = new MongoTeamRepository(scoped(teams), writer);
    productRepository = new MongoProductRepository(scoped(products), writer, (await testDirectory(db)).directory);
    const product = expectOk(Product.create({ name: 'iBuilder', prefix: 'IBU', timeZone: 'America/Santiago' }, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })));
    expectOk(await productRepository.save(product));
    productId = product.id;
    productAdmin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] };
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([teams.deleteMany({}), outbox.deleteMany({ type: /^products\.team/ })]);
  });

  it('two requests that both saw no help desk create exactly one', async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([teams.deleteMany({}), outbox.deleteMany({ type: /^products\.team/ })]);
      const create = new CreateTeam(productRepository, blindUntilBoth(teamRepository, 2), policy, unitOfWork, contexts); // a fresh rendezvous per round
      const results = await Promise.all([
        create.execute({ actor: productAdmin, productId, name: 'First', level: 1 }),
        create.execute({ actor: productAdmin, productId, name: 'Second', level: 1 }),
      ]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(results.find((r) => r.isErr())?.unwrapErr()).toBeInstanceOf(HelpDeskAlreadyExistsError);
      expect(await teams.countDocuments({ level: 1 })).toBe(1);
      expect(await outbox.countDocuments({ type: 'products.team-created' })).toBe(1); // the loser's transaction rolled its event back with its team
    }
  });

  it('two requests that both saw no help desk promote two different teams, and exactly one wins', async () => {
    for (let round = 0; round < 5; round += 1) {
      await Promise.all([teams.deleteMany({}), outbox.deleteMany({ type: /^products\.team/ })]);
      const seed = new CreateTeam(productRepository, teamRepository, policy, unitOfWork, contexts);
      const [a, b] = [expectOk(await seed.execute({ actor: productAdmin, productId, name: 'A', level: 2 })).teamId, expectOk(await seed.execute({ actor: productAdmin, productId, name: 'B', level: 2 })).teamId];
      const change = new ChangeTeamLevel(blindUntilBoth(teamRepository, 2), new FakeTeamTicketOwnership(), policy, unitOfWork, contexts);
      const results = await Promise.all([change.execute({ actor: productAdmin, teamId: a, level: 1 }), change.execute({ actor: productAdmin, teamId: b, level: 1 })]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(results.find((r) => r.isErr())?.unwrapErr()).toBeInstanceOf(HelpDeskAlreadyExistsError);
      expect(await teams.countDocuments({ level: 1 })).toBe(1);
      expect(await outbox.countDocuments({ type: 'products.team-level-changed' })).toBe(1); // only the winner's change was recorded
      expect(await outbox.countDocuments({ type: 'products.team-created' })).toBe(2); // the two seeds, nothing from the loser
    }
  });
});
