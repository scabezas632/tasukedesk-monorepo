import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { CommonReply } from '../../../domain/common-reply.js';
import type { CommonReplySnapshot } from '../../../domain/common-reply.js';
import { CommonReplySchema } from '../common-reply.schema.js';
import type { CommonReplyDoc } from '../common-reply.schema.js';
import { MongoCommonReplyRepository } from '../mongo-common-reply.repository.js';
import { commonReplyRepositoryContract } from './common-reply.repository.contract.js';

const requestedSnapshot = (): CommonReplySnapshot => ({
  id: '00000000-0000-7000-8000-0000000000f9',
  version: 0,
  productId: '00000000-0000-7000-8000-0000000000aa',
  ownerTeamId: '00000000-0000-7000-8000-0000000000b1',
  group: { kind: 'RELATED', ticketId: '00000000-0000-7000-8000-0000000000a1' },
  sourceTicketId: '00000000-0000-7000-8000-0000000000a1',
  authorId: '00000000-0000-7000-8000-0000000000e1',
  body: 'The outage is over',
  bodyFormat: 'PLAIN',
  attachmentIds: [],
  tickets: [{ ticketId: '00000000-0000-7000-8000-0000000000a1', attachmentIds: [], result: { status: 'PENDING' } }],
  status: 'PREPARING',
  sendAt: null,
  requestedAt: new Date('2026-10-21T12:00:00.000Z'),
  releasedAt: null,
  cancelledAt: null,
  failedAt: null,
});

describe('MongoCommonReplyRepository', () => {
  let db: TestDatabase;
  let replies: Model<CommonReplyDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoCommonReplyRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    replies = db.connection.model<CommonReplyDoc>('CommonReply', CommonReplySchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([replies.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoCommonReplyRepository(scoped(replies), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([replies.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  commonReplyRepositoryContract(() => Promise.resolve({ repository, reset, events }));

  it('reads a record stored before the format (no bodyFormat) as PLAIN, never migrated (ADR-0087 §1)', async () => {
    await repository.save(CommonReply.fromSnapshot({ ...requestedSnapshot(), body: '**literal**', bodyFormat: 'MARKDOWN' }));
    await replies.collection.updateMany({}, { $unset: { bodyFormat: '' } });
    const [doc] = await replies.find().lean();
    expect(Object.keys(doc ?? {})).not.toContain('bodyFormat');
    const loaded = (await repository.findById(requestedSnapshot().id)).unwrap();
    expect(loaded.toSnapshot()).toMatchObject({ body: '**literal**', bodyFormat: 'PLAIN' });
  });

  it('stores the format beside the text, which stays under pii', async () => {
    await repository.save(CommonReply.fromSnapshot({ ...requestedSnapshot(), body: '**Fixed**', bodyFormat: 'MARKDOWN' }));
    const [doc] = await replies.find().lean();
    expect(doc).toMatchObject({ bodyFormat: 'MARKDOWN', pii: { body: '**Fixed**' } });
  });

  it('keeps the text apart under pii, with the _id index, the two the expiry asks by (ADR-0072 §8) and the one a move asks by (ADR-0095 §2)', async () => {
    await repository.save(CommonReply.fromSnapshot({ ...requestedSnapshot(), version: 0 }));
    const [doc] = await replies.find().lean();
    expect(doc?.pii.body).toBe('The outage is over');
    expect(Object.keys(doc ?? {})).not.toContain('body');
    const indexes = await replies.collection.indexes();
    expect(indexes.map((index) => index.name).sort()).toEqual(['_id_', 'tenantId_1_attachmentIds_1', 'tenantId_1_tickets.attachmentIds_1', 'tenantId_1_tickets.ticketId_1']);
    expect(indexes.find((index) => index.name === 'tenantId_1_tickets.ticketId_1')?.partialFilterExpression).toEqual({ status: 'PREPARING' });
  });

  it('answers whether a reply is being prepared for a ticket from the partial index of the records being prepared', async () => {
    await repository.save(CommonReply.fromSnapshot({ ...requestedSnapshot(), version: 0 }));
    const ticketId = requestedSnapshot().tickets[0]?.ticketId as string;
    const plan = await replies.collection
      .find({ tenantId: toBinary(TEST_TENANT_ID), status: 'PREPARING', tickets: { $elemMatch: { ticketId: toBinary(ticketId), status: { $in: ['PENDING', 'PREPARED'] } } } })
      .explain('queryPlanner');
    expect(JSON.stringify(plan)).toContain('tenantId_1_tickets.ticketId_1');
  });
});
