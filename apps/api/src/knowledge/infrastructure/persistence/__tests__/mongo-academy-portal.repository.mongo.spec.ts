import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { AcademyPortalOwner } from '../../../domain/academy-portal.js';
import { AcademyPortalSchema } from '../academy-portal.schema.js';
import type { AcademyPortalDoc } from '../academy-portal.schema.js';
import { MongoAcademyPortalRepository } from '../mongo-academy-portal.repository.js';
import { academyPortalContract } from './academy-portal.repository.contract.js';

describe('the Mongo portals of the academy', () => {
  let db: TestDatabase;
  let docs: Model<AcademyPortalDoc>;
  let outbox: Model<OutboxDoc>;
  let portals: MongoAcademyPortalRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<AcademyPortalDoc>('AcademyPortal', AcademyPortalSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(knowledgeEventSchemas)) schemas.register(type, schema);
    portals = new MongoAcademyPortalRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  academyPortalContract(() =>
    Promise.resolve({
      portals,
      reset: async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})])),
      events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );

  it('reads one kept before a header could have a colour of its own (ADR-0183)', async () => {
    await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
    const owner: AcademyPortalOwner = { productId: '00000000-0000-7000-8000-0000000000aa' };
    const context = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const portal = await portals.of(owner);
    expectOk(portal.change({ language: 'en' }, context, { domains: [], identified: true }));
    expectOk(await portals.save(portal));
    await docs.collection.updateMany({}, { $unset: { headerColor: '' } });
    expect((await portals.of(owner)).values).toMatchObject({ language: 'en', headerColor: null });
  });

  it('turns on only one of two that ask for a domain at once', async () => {
    await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
    const owners: AcademyPortalOwner[] = [{ productId: '00000000-0000-7000-8000-0000000000aa' }, { groupId: '00000000-0000-7000-8000-0000000000ba' }];
    const context = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const asking = await Promise.all(
      owners.map(async (owner) => {
        const portal = await portals.of(owner);
        expectOk(portal.change({ on: true, domain: 'academia.example.com', accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar' }, context, { domains: ['academia.example.com'], identified: true }));
        return portal;
      }),
    );
    const outcomes = await Promise.all(asking.map((portal) => portals.save(portal)));
    expect(outcomes.filter((outcome) => outcome.isOk())).toHaveLength(1);
    expect(outcomes.flatMap((outcome) => (outcome.isErr() ? [outcome.unwrapErr().code] : []))).toEqual(['ACADEMY_PORTAL_DOMAIN_TAKEN']);
    expect([await docs.countDocuments({ enabled: true }), await outbox.countDocuments({})]).toEqual([1, 1]);
  });
});
