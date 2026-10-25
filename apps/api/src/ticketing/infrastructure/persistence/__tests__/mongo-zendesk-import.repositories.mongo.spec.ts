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
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Err } from '../../../../shared/kernel/result.js';
import { ZendeskImportRun } from '../../../domain/zendesk-import-run.js';
import { ZendeskImportRunAlreadyActiveError } from '../../../domain/zendesk-import.errors.js';
import { MongoZendeskImportConnectionRepository } from '../mongo-zendesk-import-connection.repository.js';
import { MongoZendeskImportItemRepository } from '../mongo-zendesk-import-item.repository.js';
import { MongoZendeskImportRunRepository } from '../mongo-zendesk-import-run.repository.js';
import { MongoZendeskImportSetupRepository } from '../mongo-zendesk-import-setup.repository.js';
import { ZendeskImportConnectionSchema } from '../zendesk-import-connection.schema.js';
import type { ZendeskImportConnectionDoc } from '../zendesk-import-connection.schema.js';
import { ZendeskImportItemSchema } from '../zendesk-import-item.schema.js';
import type { ZendeskImportItemDoc } from '../zendesk-import-item.schema.js';
import { ZendeskImportRunSchema } from '../zendesk-import-run.schema.js';
import type { ZendeskImportRunDoc } from '../zendesk-import-run.schema.js';
import { ZendeskImportSetupSchema } from '../zendesk-import-setup.schema.js';
import type { ZendeskImportSetupDoc } from '../zendesk-import-setup.schema.js';
import { zendeskImportConnectionRepositoryContract } from './zendesk-import-connection.repository.contract.js';
import { zendeskImportItemRepositoryContract } from './zendesk-import-item.repository.contract.js';
import { zendeskImportRunReaderContract } from './zendesk-import-run.reader.contract.js';
import { zendeskImportRunRepositoryContract } from './zendesk-import-run.repository.contract.js';
import { zendeskImportSetupRepositoryContract } from './zendesk-import-setup.repository.contract.js';

describe('Mongo Zendesk import repositories (ADR-0079 §4)', () => {
  let db: TestDatabase;
  let runs: Model<ZendeskImportRunDoc>;
  let items: Model<ZendeskImportItemDoc>;
  let connections: Model<ZendeskImportConnectionDoc>;
  let setups: Model<ZendeskImportSetupDoc>;
  let outbox: Model<OutboxDoc>;
  let tx: MongoTransactionRunner;
  let runRepository: MongoZendeskImportRunRepository;
  let itemRepository: MongoZendeskImportItemRepository;
  let connectionRepository: MongoZendeskImportConnectionRepository;
  let setupRepository: MongoZendeskImportSetupRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    runs = db.connection.model<ZendeskImportRunDoc>('ZendeskImportRun', ZendeskImportRunSchema);
    items = db.connection.model<ZendeskImportItemDoc>('ZendeskImportItem', ZendeskImportItemSchema);
    connections = db.connection.model<ZendeskImportConnectionDoc>('ZendeskImportConnection', ZendeskImportConnectionSchema);
    setups = db.connection.model<ZendeskImportSetupDoc>('ZendeskImportSetup', ZendeskImportSetupSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([runs.init(), items.init(), connections.init(), setups.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    tx = new MongoTransactionRunner(db.connection);
    runRepository = new MongoZendeskImportRunRepository(scoped(runs), new AggregateWriter(tx, outbox, new OutboxMapper(schemas)));
    itemRepository = new MongoZendeskImportItemRepository(scoped(items));
    connectionRepository = new MongoZendeskImportConnectionRepository(scoped(connections), new AggregateWriter(tx, outbox, new OutboxMapper(schemas)));
    setupRepository = new MongoZendeskImportSetupRepository(scoped(setups), new AggregateWriter(tx, outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([runs.deleteMany({}), items.deleteMany({}), connections.deleteMany({}), setups.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  describe('MongoZendeskImportSetupRepository', () => {
    zendeskImportSetupRepositoryContract(() => Promise.resolve({ repository: setupRepository, reset, events }));
  });

  describe('MongoZendeskImportRunRepository as the reader of the runs', () => {
    zendeskImportRunReaderContract(() => Promise.resolve({ repository: runRepository, reader: runRepository, reset }));
  });

  describe('MongoZendeskImportRunRepository', () => {
    zendeskImportRunRepositoryContract(() => Promise.resolve({ repository: runRepository, reset, events }));

    it('refuses a second active run inside a unit of work, which then rolls back what it wrote', async () => {
      await reset();
      const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
      const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } }));
      const queue = () => expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'CURSOR', cursor: 'c' } }, ctx()));
      expectOk(await runRepository.save(queue()));
      const result = await tx.run(async () => {
        await itemRepository.addCollected('00000000-0000-7000-8000-0000000000a1', [{ zendeskId: '1', createdAt: new Date(), zendeskStatus: 'open', onlyIfImported: false }]);
        const saved = await runRepository.save(queue());
        return saved.isErr() ? Err(saved.unwrapErr()) : saved;
      });
      expectErr(result, ZendeskImportRunAlreadyActiveError);
      expect(await items.countDocuments()).toBe(0);
      expect(await runs.countDocuments()).toBe(1);
    });

    it.each([
      ['a cursor start without its cursor', { kind: 'CURSOR', cursor: 'c' }, { 'start.cursor': null }],
      ['a cursor start with an empty cursor', { kind: 'CURSOR', cursor: 'c' }, { 'start.cursor': '' }],
      ['a time start without its time', { kind: 'START_TIME', startTime: new Date('2025-01-01T00:00:00Z') }, { 'start.startTime': null }],
      ['a failure reason the model does not have', { kind: 'CURSOR', cursor: 'c' }, { failureReason: 'SOMETHING_ELSE' }],
      ['a created-since cutoff that is no date', { kind: 'CURSOR', cursor: 'c' }, { createdSince: '2025-01-01' }],
    ] as const)('fails loudly on a stored run with %s instead of making one up', async (_, start, corruption) => {
      await reset();
      const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
      const ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } }));
      const run = expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start }, ctx));
      expectOk(await runRepository.save(run));
      await runs.collection.updateOne({}, { $set: corruption });

      await expect(runRepository.findById(run.id)).rejects.toThrow(`The stored Zendesk import run ${run.id} is corrupt`);
      await expect(runRepository.findActive()).rejects.toThrow('is corrupt');
    });

    it('reads a run stored before the created-since cutoff existed as one without it (no migration)', async () => {
      await reset();
      const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
      const ctx = contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } }));
      const run = expectOk(ZendeskImportRun.queue({ dryRun: false, includeClosed: false, start: { kind: 'CURSOR', cursor: 'c' } }, ctx));
      expectOk(await runRepository.save(run));
      await runs.collection.updateOne({}, { $unset: { createdSince: '' } });

      expect((await runRepository.findById(run.id)).unwrap().toSnapshot().createdSince).toBeNull();
    });

    it('builds the unique partial index of the active run per organization', async () => {
      const indexes = await runs.collection.indexes();
      expect(indexes.find((index) => index.unique === true && index.key['tenantId'] === 1)).toMatchObject({ key: { tenantId: 1 }, partialFilterExpression: { active: true } });
    });
  });

  describe('MongoZendeskImportItemRepository', () => {
    zendeskImportItemRepositoryContract(() => Promise.resolve({ repository: itemRepository, reset }));

    it('builds the order index and the unique item per run, and keeps file names apart under pii', async () => {
      const indexes = await items.collection.indexes();
      expect(indexes.map((index) => ({ key: index.key, unique: index.unique ?? false }))).toEqual(
        expect.arrayContaining([
          { key: { tenantId: 1, runId: 1, outcome: 1, createdAt: 1, zendeskId: 1 }, unique: false },
          { key: { tenantId: 1, runId: 1, zendeskId: 1 }, unique: true },
        ]),
      );
      await reset();
      const run = '00000000-0000-7000-8000-0000000000a1';
      await itemRepository.addCollected(run, [{ zendeskId: '42', createdAt: new Date(), zendeskStatus: 'open', onlyIfImported: false }]);
      await itemRepository.recordResult(run, '42', { outcome: 'imported', number: 'IBU-1', comments: 1, attachmentsSkipped: [{ commentId: '7', fileName: 'scan.pdf', reason: 'too_large' }] });
      const [doc] = await items.find().lean();
      expect(doc?.zendeskId).toBe('00000000000000000042'); // a fixed-width decimal string: lossless, and sorts as the number
      expect(doc?.pii.attachmentsSkipped).toEqual([{ commentId: '7', fileName: 'scan.pdf', reason: 'too_large' }]);
      expect(Object.keys(doc ?? {})).not.toContain('attachmentsSkipped');
    });

    it('serves the next pending items from the order index', async () => {
      await reset();
      const run = '00000000-0000-7000-8000-0000000000a1';
      await itemRepository.addCollected(run, Array.from({ length: 40 }, (_, n) => ({ zendeskId: String(n + 1), createdAt: new Date(Date.UTC(2026, 0, 1 + n)), zendeskStatus: 'open', onlyIfImported: false })));
      const filter = { tenantId: toBinary(TEST_TENANT_ID), runId: toBinary(run), outcome: 'pending' };
      const plan = (await items.collection.find(filter).sort({ createdAt: 1, zendeskId: 1 }).limit(5).explain('executionStats')) as unknown as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number } };
      expect(JSON.stringify(plan.queryPlanner.winningPlan)).not.toContain('"SORT"');
      expect(plan.executionStats.totalDocsExamined).toBe(5);
    });
  });

  describe('MongoZendeskImportConnectionRepository', () => {
    zendeskImportConnectionRepositoryContract(() => Promise.resolve({ repository: connectionRepository, reset, events }));

    it('builds the unique index of one connection per organization', async () => {
      const indexes = await connections.collection.indexes();
      expect(indexes.find((index) => index.unique === true && index.key['tenantId'] === 1)).toMatchObject({ key: { tenantId: 1 } });
    });

    it('refuses a stored document whose test outcome the model does not have', async () => {
      await reset();
      await connections.collection.insertOne({ _id: toBinary('00000000-0000-7000-8000-0000000000c1'), version: 1, tenantId: toBinary(TEST_TENANT_ID), subdomain: 'acme', email: 'a@acme.example.com', token: 'v1.x', requestsPerMinute: 200, connectedAt: new Date(), connectedBy: null, lastTest: { at: new Date(), outcome: 'MAYBE' } } as never);
      await expect(connectionRepository.find()).rejects.toThrow(/corrupt/);
    });
  });
});
