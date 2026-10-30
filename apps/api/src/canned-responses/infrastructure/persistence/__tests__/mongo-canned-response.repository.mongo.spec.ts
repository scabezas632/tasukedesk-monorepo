import { cannedResponsesEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { CannedResponseSchema } from '../canned-response.schema.js';
import type { CannedResponseDoc } from '../canned-response.schema.js';
import { MongoCannedResponseRepository } from '../mongo-canned-response.repository.js';
import { cannedResponseRepositoryContract } from './canned-response.repository.contract.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { CannedResponse } from '../../../domain/canned-response.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-22T12:00:00.000Z')), new FakeIdGenerator());
const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } }));

describe('MongoCannedResponseRepository', () => {
  let db: TestDatabase;
  let replies: Model<CannedResponseDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoCannedResponseRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    replies = db.connection.model<CannedResponseDoc>('CannedResponse', CannedResponseSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([replies.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(cannedResponsesEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoCannedResponseRepository(scoped(replies), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([replies.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  cannedResponseRepositoryContract(() => Promise.resolve({ repository, reset, events }));

  it('marks every reply it writes as markdown, so the migration of the plain texts of before never escapes it again (ADR-0087 §1)', async () => {
    await reset();
    const reply = expectOk(CannedResponse.create({ productId: PRODUCT, owner: { scope: 'PRODUCT' }, usage: 'ANY', title: 'Marcada', shortcut: null, topicIds: [], text: '**Hola**' }, ctx()));
    expectOk(await repository.save(reply));
    expect(await replies.collection.findOne({}, { projection: { _id: 0, text: 1, textFormat: 1 } })).toEqual({ text: '**Hola**', textFormat: 'MARKDOWN' });
  });

  it('keeps the uniqueness of titles and shortcuts in partial unique indexes over the active replies, each starting with the tenant', async () => {
    const indexes = await replies.collection.indexes();
    const byName = (fields: string): (typeof indexes)[number] | undefined => indexes.find((index) => Object.keys(index.key).join(',') === fields);
    expect(byName('tenantId,productId,scope,ownerId,titleKey')).toMatchObject({ unique: true, partialFilterExpression: { status: 'ACTIVE' } });
    expect(byName('tenantId,productId,scope,ownerId,shortcut')).toMatchObject({ unique: true, partialFilterExpression: { status: 'ACTIVE', shortcut: { $type: 'string' } } });
    expect(byName('tenantId,productId,scope,ownerId,_id')).toBeDefined();
  });
});
