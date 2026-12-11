import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Err } from '../../../../shared/kernel/result.js';
import { TicketMigration } from '../../../domain/ticket-migration.js';
import { TicketMigrationInProgressError } from '../../../domain/ticket-migration.errors.js';
import { MongoTicketMigrationRepository } from '../mongo-ticket-migration.repository.js';
import { TicketMigrationSchema } from '../ticket-migration.schema.js';
import type { TicketMigrationDoc } from '../ticket-migration.schema.js';
import { ticketMigrationRepositoryContract } from './ticket-migration.repository.contract.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AGENT = '00000000-0000-7000-8000-0000000000e1';

describe('MongoTicketMigrationRepository (ADR-0142 §5)', () => {
  let db: TestDatabase;
  let migrations: Model<TicketMigrationDoc>;
  let outbox: Model<OutboxDoc>;
  let tx: MongoTransactionRunner;
  let repository: MongoTicketMigrationRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    migrations = db.connection.model<TicketMigrationDoc>('TicketMigration', TicketMigrationSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([migrations.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    tx = new MongoTransactionRunner(db.connection);
    repository = new MongoTicketMigrationRepository(scoped(migrations), new AggregateWriter(tx, outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([migrations.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const request = () => {
    const ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } as never }));
    return expectOk(TicketMigration.request({ productId: PRODUCT, toVersion: 2, statusMapping: [], ticketTotal: 0 }, ctx));
  };

  ticketMigrationRepositoryContract(() => Promise.resolve({ repository, reset, events }));

  it('refuses a second running pass inside a unit of work, which then rolls back what it wrote', async () => {
    await reset();
    expectOk(await repository.save(request()));
    const result = await tx.run(async () => {
      const saved = await repository.save(request());
      return saved.isErr() ? Err(saved.unwrapErr()) : saved;
    });
    expectErr(result, TicketMigrationInProgressError);
    expect(await migrations.countDocuments()).toBe(1);
    expect(await outbox.countDocuments()).toBe(1);
  });

  it('fails loudly on a stored pass with a state or a refusal reason the model does not have, instead of making one up', async () => {
    await reset();
    const migration = request();
    expectOk(await repository.save(migration));
    await migrations.collection.updateOne({}, { $set: { state: 'PAUSED' } });
    await expect(repository.findById(migration.id)).rejects.toThrow(`The stored ticket migration ${migration.id} is corrupt`);
  });

  it('builds the unique partial index of the running pass per product, and the index of the newest pass of a product', async () => {
    const indexes = await migrations.collection.indexes();
    expect(indexes.find((index) => index.unique === true && index.key['productId'] === 1)).toMatchObject({ key: { tenantId: 1, productId: 1 }, partialFilterExpression: { active: true } });
    expect(indexes.find((index) => index.name === 'ticket_migrations_product')).toMatchObject({ key: { tenantId: 1, productId: 1, _id: -1 } });
  });
});
