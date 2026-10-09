import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import type { AuditEntry } from '../../../domain/audit-entry.js';
import { AuditEntrySchema } from '../audit-entry.schema.js';
import type { AuditEntryDoc } from '../audit-entry.schema.js';
import { MongoAuditEntryRepository } from '../mongo-audit-entry.repository.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

const id = (n: number) => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const entry = (n: number, overrides: Partial<AuditEntry> = {}): AuditEntry => ({
  eventId: id(n),
  eventType: 'sample.created',
  aggregateType: 'Sample',
  aggregateId: id(100),
  aggregateVersion: n,
  tenantId: TEST_TENANT_ID,
  productId: id(200),
  actor: { type: 'AGENT', id: 'agent-1' },
  occurredAt: new Date(Date.UTC(2026, 0, 1, 0, n)),
  correlationId: 'corr-1',
  facts: { n },
  ...overrides,
});

describe('MongoAuditEntryRepository', () => {
  let db: TestDatabase;
  let model: Model<AuditEntryDoc>;
  let repository: MongoAuditEntryRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AuditEntryDoc>('AuditEntry', AuditEntrySchema);
    await model.init();
    repository = new MongoAuditEntryRepository(model);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await model.deleteMany({});
  });

  it('stores an entry and reads it back by event id', async () => {
    await repository.append(entry(1));
    expect((await repository.findByEventId(id(1))).unwrap()).toEqual(entry(1));
  });

  it('keeps the tenant of the event as a BSON UUID (ADR-0030)', async () => {
    await repository.append(entry(2, { tenantId: OTHER_TENANT_ID }));
    expect((await repository.findByEventId(id(2))).unwrap().tenantId).toBe(OTHER_TENANT_ID);
    const raw = await model.collection.findOne({ _id: toBinary(id(2)) });
    expect((raw?.['tenantId'] as { sub_type: number } | undefined)?.sub_type).toBe(4);
  });

  it('answers None for an unknown event id', async () => {
    expect((await repository.findByEventId(id(9))).isNone()).toBe(true);
  });

  it('is idempotent: appending the same event twice keeps the first entry', async () => {
    await repository.append(entry(1));
    await repository.append(entry(1, { facts: { n: 999 } }));
    expect(await model.countDocuments()).toBe(1);
    expect((await repository.findByEventId(id(1))).unwrap().facts).toEqual({ n: 1 });
  });

  it('lists the timeline of one aggregate oldest first and never mixes aggregates', async () => {
    await repository.append(entry(3));
    await repository.append(entry(1));
    await repository.append(entry(2, { aggregateId: id(101) }));
    const timeline = await repository.listByAggregate('Sample', id(100));
    expect(timeline.map((e) => e.eventId)).toEqual([id(1), id(3)]);
  });

  it('lists what one actor did, oldest first', async () => {
    await repository.append(entry(2, { actor: { type: 'AGENT', id: 'agent-2' } }));
    await repository.append(entry(3));
    await repository.append(entry(1));
    expect((await repository.listByActor('AGENT', 'agent-1')).map((e) => e.eventId)).toEqual([id(1), id(3)]);
  });

  it('keeps a null product for events of aggregates without one', async () => {
    await repository.append(entry(1, { productId: null }));
    expect((await repository.findByEventId(id(1))).unwrap().productId).toBeNull();
  });

  it('stores ids as BSON UUID, and has indexes for timeline, product and actor reads', async () => {
    await repository.append(entry(1));
    const raw = await db.connection.collection('audit_entries').findOne({});
    expect((raw?._id as unknown as { sub_type: number }).sub_type).toBe(4);
    const keys = (await model.collection.indexes()).map((i) => Object.keys(i.key).join(','));
    expect(keys).toEqual(
      expect.arrayContaining(['aggregateType,aggregateId,occurredAt,_id', 'productId,occurredAt', 'actor.type,actor.id,occurredAt']),
    );
  });

  it('exposes no way to change or remove an entry', () => {
    const methods = Object.getOwnPropertyNames(MongoAuditEntryRepository.prototype);
    expect(methods.filter((m) => /update|delete|remove|set|save/i.test(m))).toEqual([]);
  });

  it('stores nothing but what the AuditEntry declares', async () => {
    await repository.append(entry(1));
    const raw = await model.collection.findOne({ _id: toBinary(id(1)) });
    expect(Object.keys(raw ?? {}).sort()).toEqual(
      ['_id', 'actor', 'aggregateId', 'aggregateType', 'aggregateVersion', 'correlationId', 'eventType', 'facts', 'occurredAt', 'productId', 'tenantId'],
    );
  });
});
