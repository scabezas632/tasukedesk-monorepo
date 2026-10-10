import { productsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { HelpDeskAlreadyExistsError } from '../../../domain/team.errors.js';
import { Team } from '../../../domain/team.js';
import { MongoTeamRepository } from '../mongo-team.repository.js';
import { TeamSchema } from '../team.schema.js';
import type { TeamDoc } from '../team.schema.js';
import { ADA, teamRepositoryContract } from './team.repository.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('MongoTeamRepository', () => {
  let db: TestDatabase;
  let teams: Model<TeamDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTeamRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    teams = db.connection.model<TeamDoc>('Team', TeamSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([teams.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoTeamRepository(scoped(teams), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([teams.deleteMany({}), outbox.deleteMany({})]);
  };

  teamRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two teams never share an id
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const aTeam = (level: number, name = `Team ${level}`, productId = PRODUCT): Team => expectOk(Team.create({ productId, name, level }, system()));

  it('writes the events with the aggregate, validated against the products contracts, without the name', async () => {
    await reset();
    const team = aTeam(2, 'Secret team name');
    expectOk(team.addMember(ADA, system()));
    expectOk(await repository.save(team));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)]).sort()).toEqual([
      ['products.team-created', 'Team', team.id],
      ['products.team-member-added', 'Team', team.id],
    ]);
    expect(JSON.stringify(rows)).not.toContain('Secret team name');
  });

  it('stores every id, members included, as a BSON UUID (never text, ADR-0018)', async () => {
    await reset();
    const team = aTeam(2);
    expectOk(team.addMember(ADA, system()));
    expectOk(await repository.save(team));
    const raw = await teams.collection.findOne({});
    expect([raw?._id, raw?.['productId'], raw?.['members'][0]].map((id: { sub_type: number }) => id.sub_type)).toEqual([4, 4, 4]);
  });

  it('backs the one-help-desk rule with a unique PARTIAL index: only level-1 teams are unique per product', async () => {
    const unique = (await teams.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique).toHaveLength(1);
    expect(unique[0]).toMatchObject({ key: { productId: 1, level: 1 }, partialFilterExpression: { level: 1 } });
  });

  it('indexes the members, so "which teams is this agent in" (asked on every authenticated request) is not a scan', async () => {
    const plan = await teams.find({ tenantId: toBinary(TEST_TENANT_ID), members: toBinary(ADA) }).explain('queryPlanner'); // what the chokepoint sends
    expect(JSON.stringify(plan)).toContain('IXSCAN');
  });

  // Two requests that both found the product without a help desk and both try to create it. No read-then-write check
  // can stop that: only the index does.
  it('lets exactly one of two concurrent level-1 creations succeed, and leaves one team and one event', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aTeam(1, 'First')), repository.save(aTeam(1, 'Second'))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], HelpDeskAlreadyExistsError);
      expect(await teams.countDocuments({ level: 1 })).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1); // the loser's transaction rolled its event back
    }
  });

  it('lets exactly one of two concurrent promotions of specialist teams to level 1 succeed', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const [a, b] = [aTeam(2, 'A'), aTeam(2, 'B')];
      expectOk(await repository.save(a));
      expectOk(await repository.save(b));
      const [ra, rb] = [(await repository.findById(a.id)).unwrap(), (await repository.findById(b.id)).unwrap()];
      expectOk(ra.changeLevel(1, system()));
      expectOk(rb.changeLevel(1, system()));
      const results = await Promise.all([repository.save(ra), repository.save(rb)]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], HelpDeskAlreadyExistsError);
      expect(await teams.countDocuments({ level: 1 })).toBe(1);
    }
  });
});
