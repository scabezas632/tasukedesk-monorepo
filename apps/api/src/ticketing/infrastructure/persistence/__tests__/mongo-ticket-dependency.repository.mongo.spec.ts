import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { TicketDependency } from '../../../domain/ticket-dependency.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { MongoTicketDependencyRepository } from '../mongo-ticket-dependency.repository.js';
import { TICKET_DEPENDENCIES_COLLECTION, TicketDependencySchema } from '../ticket-dependency.schema.js';
import type { TicketDependencyDoc } from '../ticket-dependency.schema.js';
import { ticketDependencyRepositoryContract } from './ticket-dependency.repository.contract.js';

const IDS = {
  agent: '00000000-0000-7000-8000-0000000000e1',
  origin: '00000000-0000-7000-8000-0000000000a1',
  dependent: '00000000-0000-7000-8000-0000000000d1',
  originProduct: '00000000-0000-7000-8000-0000000000aa',
  targetProduct: '00000000-0000-7000-8000-0000000000bb',
};

describe('MongoTicketDependencyRepository', () => {
  let db: TestDatabase;
  let dependencies: Model<TicketDependencyDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketDependencyRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    dependencies = db.connection.model<TicketDependencyDoc>('TicketDependency', TicketDependencySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([dependencies.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoTicketDependencyRepository(scoped(dependencies), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([dependencies.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  ticketDependencyRepositoryContract(() => Promise.resolve({ repository, reset, events }));

  it('lives in ticket_dependencies with every index tenant-first: one dependency per dependent ticket, and the dependencies of an origin ticket', async () => {
    expect(dependencies.collection.collectionName).toBe(TICKET_DEPENDENCIES_COLLECTION);
    expect(TICKET_DEPENDENCIES_COLLECTION).toBe('ticket_dependencies');
    const indexes = await dependencies.collection.indexes();
    const keys = indexes.filter((index) => index.name !== '_id_').map((index) => ({ fields: Object.keys(index.key), unique: index.unique === true }));
    expect(keys).toEqual(expect.arrayContaining([{ fields: ['tenantId', 'dependentTicketId'], unique: true }, { fields: ['tenantId', 'originTicketId'], unique: false }]));
    for (const { fields } of keys) expect(fields[0]).toBe('tenantId');
  });

  it('stores the ids as BSON UUIDs, never as text, and an open dependency with a null resolvedAt', async () => {
    await reset();
    const ctx = contextOfCurrentTenant(
      new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-12T12:00:00.000Z')), new FakeIdGenerator()).create({
        actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: IDS.agent, tenantAdmin: false, memberships: [], teamIds: [] },
      }),
    );
    const made = expectOk(TicketDependency.open({ originTicketId: IDS.origin, originProductId: IDS.originProduct, dependentTicketId: IDS.dependent, dependentProductId: IDS.targetProduct, openedBy: IDS.agent }, ctx));
    expectOk(await repository.save(made));
    const raw = await dependencies.collection.findOne({});
    for (const key of ['_id', 'tenantId', 'originTicketId', 'originProductId', 'dependentTicketId', 'dependentProductId', 'openedBy'] as const) {
      expect([key, (raw?.[key] as { sub_type?: number } | undefined)?.sub_type]).toEqual([key, 4]);
    }
    expect(raw?.resolvedAt).toBeNull();
  });

  it('reads a document stored before ADR-0154, without originEnded, as not ended, and stores the end as a subdocument', async () => {
    await reset();
    const ctx = contextOfCurrentTenant(
      new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-12T12:00:00.000Z')), new FakeIdGenerator()).create({
        actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: IDS.agent, tenantAdmin: false, memberships: [], teamIds: [] },
      }),
    );
    const made = expectOk(TicketDependency.open({ originTicketId: IDS.origin, originProductId: IDS.originProduct, dependentTicketId: IDS.dependent, dependentProductId: IDS.targetProduct, openedBy: IDS.agent }, ctx));
    expectOk(await repository.save(made));
    await dependencies.collection.updateOne({}, { $unset: { originEnded: '' } });
    expect((await dependencies.collection.findOne({}))?.originEnded).toBeUndefined();
    const legacy = (await repository.findByDependentTicket(IDS.dependent)).unwrap();
    expect(legacy.toSnapshot().originEnded).toBeNull();
    const at = new Date('2026-11-14T08:00:00.000Z');
    legacy.markOriginEnded('CLOSED', at, { type: 'AGENT', id: IDS.agent }, ctx);
    expectOk(await repository.save(legacy));
    expect((await dependencies.collection.findOne({}))?.originEnded).toEqual({ state: 'CLOSED', at });
  });
});
