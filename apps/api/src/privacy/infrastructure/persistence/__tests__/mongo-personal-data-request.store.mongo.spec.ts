import { privacyEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { PersonalDataRequest } from '../../../domain/personal-data-request.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { MongoPersonalDataRequestStore } from '../mongo-personal-data-request.store.js';
import { PersonalDataRequestSchema } from '../personal-data-request.schema.js';
import type { PersonalDataRequestDoc } from '../personal-data-request.schema.js';
import { personalDataRequestStoreContract } from './personal-data-request.store.contract.js';

const OFFICER: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: false, privacyOfficer: true, memberships: [], teamIds: [] };

describe('the Mongo store of the requests about personal data', () => {
  let db: TestDatabase;
  let docs: Model<PersonalDataRequestDoc>;
  let outbox: Model<OutboxDoc>;
  let store: MongoPersonalDataRequestStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<PersonalDataRequestDoc>('PersonalDataRequest', PersonalDataRequestSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(privacyEventSchemas)) schemas.register(type, schema); // the real contracts
    store = new MongoPersonalDataRequestStore(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  personalDataRequestStoreContract(() =>
    Promise.resolve({
      store,
      reset: async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})])),
      events: async () => (await outbox.find().sort({ _id: 1 }).lean()).map((row) => row.type),
    }),
  );

  it('reads a request to see the data that was opened before there was a file', async () => {
    const ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2027-03-10T15:00:00.000Z')), new FakeIdGenerator()).create({ actor: OFFICER });
    const request = PersonalDataRequest.open({ sequence: 90, kind: 'ACCESS', person: { name: null, email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: null, ticket: null }, ctx).unwrap();
    (await store.save(request)).unwrap();
    await docs.collection.updateOne({ _id: toBinary(request.id) }, { $unset: { disclosure: '', 'pii.extract': '' } });
    expect((await store.findById(request.id)).unwrap().toSnapshot().disclosure).toEqual({ contactIds: [], addresses: [], extract: '', file: null });
  });

  it('takes the file of a request that does not say how many times it was begun for the one of the first', async () => {
    await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
    const ctx = new DefaultDomainContextFactory(new FakeClock(new Date('2027-03-10T15:00:00.000Z')), new FakeIdGenerator()).create({ actor: OFFICER });
    const request = PersonalDataRequest.open({ sequence: 91, kind: 'ACCESS', person: { name: null, email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: 'OTHER', ticket: null }, ctx).unwrap();
    request.mark({ contactIds: ['019a0000-0000-7000-8000-0000000000c1'], addresses: [] }, ctx).unwrap();
    request.askFile('es', ctx).unwrap();
    const { id } = request.toSnapshot().disclosure!.file!;
    (await store.save(request)).unwrap();
    const uncounted = async () => {
      await docs.collection.updateOne({ _id: toBinary(request.id) }, { $unset: { 'disclosure.file.attempts': '', 'disclosure.file.attempt': '' } });
      return (await store.findById(request.id)).unwrap();
    };
    const preparing = await uncounted();
    expect(preparing.toSnapshot().disclosure?.file).toMatchObject({ attempts: 1, attempt: null });

    preparing.fileReady(id, { attempt: 1, size: 1, counts: { tickets: 0, messages: 0, files: 0, withheld: 0 } }, ctx);
    (await store.save(preparing)).unwrap();
    expect((await uncounted()).toSnapshot().disclosure?.file).toMatchObject({ state: 'READY', attempts: 1, attempt: 1 });
  });

  it('reads an erasure whose copies were written down before they could be removed by themselves, and keeps it', async () => {
    await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]);
    const ids = new FakeIdGenerator();
    const on = (day: string) => new DefaultDomainContextFactory(new FakeClock(new Date(`${day}T15:00:00.000Z`)), ids).create({ actor: OFFICER });
    const [ctx, later] = [on('2027-03-10'), on('2027-03-11')];
    const ticketId = '019a0000-0000-7000-8000-0000000000d1';
    const request = PersonalDataRequest.open({ sequence: 92, kind: 'ERASURE', person: { name: null, email: 'ana@example.test' }, askedOn: '2027-03-08', identityCheck: 'OTHER', ticket: null }, ctx).unwrap();
    request.mark({ contactIds: ['019a0000-0000-7000-8000-0000000000c1'], addresses: [] }, ctx).unwrap();
    request.confirmErasure('PRI-92', ctx, 'DELETE').unwrap();
    const copy = { ticketId, ticketNumber: 'IBU-1', place: null, url: null };
    request.startErasure({ contactIds: [], addresses: [], erased: [ticketId], inCopy: [], texts: [] }, [{ destination: 'SLACK', copies: [{ ...copy, id: '019a0000-0000-7000-8000-0000000000a1', byHand: null }] }], later);
    (await store.save(request)).unwrap();
    await docs.collection.updateOne({ _id: toBinary(request.id) }, { $unset: { 'run.issues': '', 'run.external.0.copies.0.id': '', 'run.external.0.copies.0.byHand': '' } });

    const read = (await store.findById(request.id)).unwrap();

    expect(read.toSnapshot().run).toMatchObject({ issues: 'EMPTY', external: [{ copies: [{ ...copy, id: ticketId, byHand: 'NOT_KNOWN' }] }] });
    read.externalErased('SLACK', later).unwrap();
    (await store.save(read)).unwrap();
  });
});
