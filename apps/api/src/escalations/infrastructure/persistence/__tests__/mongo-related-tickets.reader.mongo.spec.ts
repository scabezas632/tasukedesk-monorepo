import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { TicketRelation } from '../../../../ticketing/domain/ticket-relation.js';
import { MongoTicketRelationRepository } from '../../../../ticketing/infrastructure/persistence/mongo-ticket-relation.repository.js';
import { TicketRelationSchema } from '../../../../ticketing/infrastructure/persistence/ticket-relation.schema.js';
import type { TicketRelationDoc } from '../../../../ticketing/infrastructure/persistence/ticket-relation.schema.js';
import { MongoRelatedTicketsReader } from '../mongo-related-tickets.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const MAIN = '00000000-0000-7000-8000-0000000000b5';
const LOWER = '00000000-0000-7000-8000-0000000000b1';
const HIGHER = '00000000-0000-7000-8000-0000000000b9';
const LATER = '00000000-0000-7000-8000-0000000000ba';
const BEYOND = '00000000-0000-7000-8000-0000000000bb';
const T0 = new Date('2026-10-21T12:00:00.000Z');

describe('MongoRelatedTicketsReader (ADR-0076 §2)', () => {
  let db: TestDatabase;
  let relations: Model<TicketRelationDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRelationRepository;
  let reader: MongoRelatedTicketsReader;
  let clock: FakeClock;
  const ids = new FakeIdGenerator();

  beforeAll(async () => {
    db = await openTestDatabase();
    relations = db.connection.model<TicketRelationDoc>('TicketRelation', TicketRelationSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([relations.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRelationRepository(scoped(relations), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new MongoRelatedTicketsReader(scoped(relations));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([relations.deleteMany({}), outbox.deleteMany({})]);
    clock = new FakeClock(T0);
  });

  const relate = async (ticketId: string, relatedTicketId: string, tenantId = TEST_TENANT_ID): Promise<void> => {
    const contexts = new DefaultDomainContextFactory(clock, ids);
    await inTenant(tenantId, async () => {
      const ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'test' } }));
      expectOk(await repository.add(expectOk(TicketRelation.relate({ ticketId, relatedTicketId, productId: PRODUCT }, ctx))));
    });
  };

  it('reads the tickets related with a ticket from either side of the pair, oldest relation first, direct relations only', async () => {
    await relate(MAIN, HIGHER); // MAIN is `a`
    clock.advance({ minutes: 1 });
    await relate(LOWER, MAIN); // MAIN is `b`
    await relate(HIGHER, BEYOND); // a relation of a related ticket is not MAIN's
    expect(await reader.relatedTicketIdsOf(MAIN.toUpperCase())).toEqual([HIGHER, LOWER]);
  });

  it('reads only the relations made by an instant, and nothing for a value that is not an id', async () => {
    await relate(MAIN, HIGHER);
    clock.advance({ seconds: 1 });
    await relate(MAIN, LATER);
    expect(await reader.relatedTicketIdsOf(MAIN, T0)).toEqual([HIGHER]);
    expect(await reader.relatedTicketIdsOf('IBU-1042')).toEqual([]);
  });

  it('reads the relations of the organization of the context only', async () => {
    await relate(MAIN, HIGHER, OTHER_TENANT_ID);
    expect(await reader.relatedTicketIdsOf(MAIN)).toEqual([]);
    expect(await inTenant(OTHER_TENANT_ID, () => reader.relatedTicketIdsOf(MAIN))).toEqual([HIGHER]);
  });
});
