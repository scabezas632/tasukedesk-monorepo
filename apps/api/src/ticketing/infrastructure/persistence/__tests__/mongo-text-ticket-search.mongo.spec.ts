import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { TenantScopedCollection } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { MESSAGE_TEXT_INDEX_NAME, MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { MongoTextTicketSearch, TEXT_MESSAGE_CANDIDATES } from '../mongo-text-ticket-search.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TICKET_TEXT_INDEX_LANGUAGE_OVERRIDE, TICKET_TEXT_INDEX_NAME, TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ticketSearchContract } from './ticket-search.contract.js';

describe('MongoTextTicketSearch', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messages: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let messageRepository: MongoMessageRepository;
  let scopedMessages: TenantScopedCollection<MessageDoc>;
  let search: MongoTextTicketSearch;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    messages = db.connection.model<MessageDoc>('Message', MessageSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), messages.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas));
    repository = new MongoTicketRepository(scoped(tickets), writer);
    messageRepository = new MongoMessageRepository(scoped(messages), writer, scoped(tickets));
    scopedMessages = scoped(messages);
    search = new MongoTextTicketSearch(scoped(tickets), scopedMessages);
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([tickets.deleteMany({}), messages.deleteMany({}), outbox.deleteMany({})]);
  };

  ticketSearchContract(() => Promise.resolve({ search, tickets: repository, messages: messageRepository, reset }), { engine: 'text', stemming: true, accentedStems: false, prefixesAndTypos: false, messages: true, markdownSearchForm: true });

  describe('the text index (ADR-0082 §1, §4)', () => {
    it('is the one text index of the collection: the tenant first, then number, subject, excerpt and the name of the contact, in Spanish', async () => {
      const text = (await tickets.collection.indexes()).filter((index) => Object.values(index.key).includes('text') || '_fts' in index.key);
      expect(text).toHaveLength(1);
      expect(text[0]).toMatchObject({
        name: TICKET_TEXT_INDEX_NAME,
        key: { tenantId: 1, _fts: 'text', _ftsx: 1 },
        weights: { number: 1, 'pii.subject': 1, 'pii.excerpt': 1, 'contact.pii.displayName': 1 },
        default_language: 'spanish',
        language_override: TICKET_TEXT_INDEX_LANGUAGE_OVERRIDE,
      });
    });

    it('ignores a `language` field of a document: it neither switches the analyzer nor fails the write', async () => {
      await reset();
      const stored = await tickets.collection.insertOne({ ...(await sampleDoc()), language: 'klingon' });
      expect(stored.acknowledged).toBe(true);
      expect((await search.search({ scope: { wholeProductIds: [PRODUCT], memberProductIds: [PRODUCT], teamIds: [] }, text: 'facturas', limit: 10 })).ticketIds).toHaveLength(1);
    });
  });

  describe('the text index of the messages (ADR-0082 §6 phase B)', () => {
    it('is the one text index of the collection: the tenant first, then the body, in Spanish', async () => {
      const text = (await messages.collection.indexes()).filter((index) => Object.values(index.key).includes('text') || '_fts' in index.key);
      expect(text).toHaveLength(1);
      expect(text[0]).toMatchObject({
        name: MESSAGE_TEXT_INDEX_NAME,
        key: { tenantId: 1, _fts: 'text', _ftsx: 1 },
        weights: { 'pii.body': 1 },
        default_language: 'spanish',
        language_override: TICKET_TEXT_INDEX_LANGUAGE_OVERRIDE,
      });
    });
  });

  describe('the messages it reads (ADR-0082 §6 phase B)', () => {
    const scope = () => ({ wholeProductIds: [PRODUCT], memberProductIds: [PRODUCT], teamIds: [] });
    let numbers = 100;
    /** A ticket stored through the repository, and `count` raw messages of it whose body has the word, as the repository would write them (`reply` as given). */
    const ticketWith = async (count: number, reply?: { status: string } | null, fields: Record<string, unknown> = {}): Promise<string> => {
      const id = randomUUID();
      numbers += 1;
      const template = await sampleDoc();
      await outbox.deleteMany({}); // the sample's events carry the ids of a fresh generator: the next sample writes them again
      await db.connection.collection<{ _id: unknown; number: string }>(tickets.collection.collectionName).insertOne({ ...template, _id: toBinary(id), number: `IBU-${String(numbers)}` });
      const ticketId = toBinary(id);
      const docs = Array.from({ length: count }, () => ({
        _id: toBinary(randomUUID()),
        version: 1,
        tenantId: toBinary(TEST_TENANT_ID),
        ticketId,
        visibility: 'INTERNAL',
        author: { type: 'SYSTEM' },
        createdAt: new Date(),
        ...(reply === undefined ? {} : { reply }),
        pii: { body: 'El escritorio remoto no conecta' },
        ...fields,
      }));
      await db.connection.collection<{ _id: unknown }>(messages.collection.collectionName).insertMany(docs);
      return id;
    };

    it('finds a message stored before replies existed, which has no `reply` field', async () => {
      await reset();
      const id = await ticketWith(1);
      expect((await search.search({ scope: scope(), text: 'escritorio', limit: 10 })).ticketIds).toEqual([id]);
    });

    it('reads ids and scores only, never the body (golden rule 2)', async () => {
      await reset();
      await ticketWith(1, null);
      const find = vi.spyOn(scopedMessages.driver, 'find');
      await search.search({ scope: scope(), text: 'escritorio', limit: 10 });
      expect(find).toHaveBeenCalledTimes(1);
      expect(find.mock.calls[0]?.[1]).toMatchObject({ projection: { _id: 1, ticketId: 1, score: { $meta: 'textScore' } }, limit: TEXT_MESSAGE_CANDIDATES });
      expect(Object.keys(find.mock.calls[0]?.[1]?.projection ?? {}).sort()).toEqual(['_id', 'score', 'ticketId']);
      find.mockRestore();
    });

    // R3-cap-counts-out-of-scope: which messages make the cap must not depend on the store's order among equal scores.
    it('reads the messages best first, then by the greater id, so the cap keeps the same messages at equal scores', async () => {
      await reset();
      await ticketWith(1, null);
      const find = vi.spyOn(scopedMessages.driver, 'find');
      await search.search({ scope: scope(), text: 'escritorio', limit: 10 });
      expect(find.mock.calls[0]?.[1]).toMatchObject({ sort: { score: { $meta: 'textScore' }, _id: -1 } });
      expect(Object.keys(find.mock.calls[0]?.[1]?.sort ?? {})).toEqual(['score', '_id']);
      find.mockRestore();
    });

    it(`says it stopped at the cap of ${String(TEXT_MESSAGE_CANDIDATES)} messages, and not below it`, async () => {
      await reset();
      await ticketWith(TEXT_MESSAGE_CANDIDATES - 1, null);
      expect(await search.search({ scope: scope(), text: 'escritorio', limit: 10 })).not.toHaveProperty('capped');
      await ticketWith(1, null);
      expect(await search.search({ scope: scope(), text: 'escritorio', limit: 10 })).toMatchObject({ capped: true, engine: 'text' });
      expect(TEXT_MESSAGE_CANDIDATES).toBe(1000);
    });
  });

  describe('a search restricted to the public messages of some products (ADR-0104 §6)', () => {
    const scope = () => ({ wholeProductIds: [PRODUCT], memberProductIds: [PRODUCT], teamIds: [] });
    const restriction = { messages: { visibility: 'PUBLIC', productIds: [PRODUCT] } } as const;
    let numbers = 500;
    const ticketWith = async (count: number, fields: Record<string, unknown>): Promise<string> => {
      const id = randomUUID();
      numbers += 1;
      const template = await sampleDoc();
      await outbox.deleteMany({});
      await db.connection.collection<{ _id: unknown; number: string }>(tickets.collection.collectionName).insertOne({ ...template, _id: toBinary(id), number: `IBU-${String(numbers)}` });
      const docs = Array.from({ length: count }, () => ({
        _id: toBinary(randomUUID()),
        version: 1,
        tenantId: toBinary(TEST_TENANT_ID),
        ticketId: toBinary(id),
        author: { type: 'SYSTEM' },
        createdAt: new Date(),
        reply: null,
        pii: { body: 'El escritorio remoto no conecta' },
        ...fields,
      }));
      await db.connection.collection<{ _id: unknown }>(messages.collection.collectionName).insertMany(docs);
      return id;
    };

    it('never matches a public message whose product is unknown (stored before it, not backfilled yet): fail closed', async () => {
      await reset();
      await ticketWith(1, { visibility: 'PUBLIC' });
      const stamped = await ticketWith(1, { visibility: 'PUBLIC', productId: toBinary(PRODUCT) });
      expect((await search.search({ scope: scope(), text: 'escritorio', limit: 10, restriction })).ticketIds).toEqual([stamped]);
    });

    it('filters the candidates in the query: messages it leaves out never fill the cap', async () => {
      await reset();
      await ticketWith(TEXT_MESSAGE_CANDIDATES, { visibility: 'INTERNAL', productId: toBinary(PRODUCT) });
      const publicOne = await ticketWith(1, { visibility: 'PUBLIC', productId: toBinary(PRODUCT) });
      const found = await search.search({ scope: scope(), text: 'escritorio', limit: 10, restriction });
      expect(found.ticketIds).toEqual([publicOne]);
      expect(found).not.toHaveProperty('capped');
    });

    it('reads no message at all when no product is given', async () => {
      await reset();
      await ticketWith(1, { visibility: 'PUBLIC', productId: toBinary(PRODUCT) });
      const find = vi.spyOn(scopedMessages.driver, 'find');
      expect((await search.search({ scope: scope(), text: 'escritorio', limit: 10, restriction: { messages: { visibility: 'PUBLIC', productIds: [] } } })).ticketIds).toEqual([]);
      expect(find).not.toHaveBeenCalled();
      find.mockRestore();
    });
  });

  const PRODUCT = '00000000-0000-7000-8000-0000000002aa';
  /** A raw document of the test tenant, as the repository would write it, with a Spanish subject. */
  const sampleDoc = async (): Promise<Record<string, unknown>> => {
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 7)),
          productId: PRODUCT,
          ownerTeamId: '00000000-0000-7000-8000-0000000002b1',
          statusId: '00000000-0000-7000-8000-0000000002c1',
          workflowVersion: 1,
          source: 'API',
          contactId: '00000000-0000-7000-8000-0000000002c9',
          contact: { displayName: 'Jane Doe', email: 'jane.lang@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'Factura duplicada',
          subject: 'Factura duplicada',
        },
        ctx,
      ),
    );
    expectOk(await repository.save(opened));
    return (await tickets.collection.findOneAndDelete({})) as Record<string, unknown>; // the document as written, to store again with a field of our own
  };
});
