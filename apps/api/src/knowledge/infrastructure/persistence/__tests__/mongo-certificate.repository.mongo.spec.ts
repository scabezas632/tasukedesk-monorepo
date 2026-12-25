import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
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
import { CertificateSchema } from '../certificate.schema.js';
import type { CertificateDoc } from '../certificate.schema.js';
import { MongoCertificateRepository } from '../mongo-certificate.repository.js';
import { certificateRepositoryContract } from './certificate.repository.contract.js';

describe('the Mongo store of the certificates', () => {
  let db: TestDatabase;
  let docs: Model<CertificateDoc>;
  let outbox: Model<OutboxDoc>;
  let certificates: MongoCertificateRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<CertificateDoc>('Certificate', CertificateSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(knowledgeEventSchemas)) schemas.register(type, schema); // the real contracts
    certificates = new MongoCertificateRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  certificateRepositoryContract(() =>
    Promise.resolve({
      certificates,
      reset: async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})])),
      events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );

  it('reads only the certificate a link leads to: anybody may ask for a page', async () => {
    await docs.deleteMany({});
    const [tenantId, productId, day] = [toBinary(TEST_TENANT_ID), toBinary(randomUUID()), new Date('2027-01-03T12:00:00.000Z')];
    const row = (code: string | null) => ({
      _id: toBinary(randomUUID()), version: 1, tenantId, productId, contactId: toBinary(randomUUID()), kind: 'ARTICLE', subjectId: toBinary(randomUUID()), title: 'Entrar', academyName: 'Academia',
      examNumber: 1, earnedAt: day, earnedOn: '2027-01-03', issuedAt: day, pii: { name: 'Ana Pérez' }, annulment: null, link: code === null ? null : { code, shared: true },
    });
    await docs.collection.insertMany(Array.from({ length: 60 }, (_, index) => row(index % 2 === 0 ? null : `code-${String(index)}`)) as never[]);
    const { executionStats } = (await docs.collection.find({ tenantId, 'link.code': 'code-31' }).explain('executionStats')) as { executionStats: { nReturned: number; totalDocsExamined: number } };
    expect(executionStats).toMatchObject({ nReturned: 1, totalDocsExamined: 1 });
  });
});
