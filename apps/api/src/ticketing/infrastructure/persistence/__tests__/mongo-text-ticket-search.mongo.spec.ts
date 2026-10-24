import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { MongoTextTicketSearch } from '../mongo-text-ticket-search.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TICKET_TEXT_INDEX_LANGUAGE_OVERRIDE, TICKET_TEXT_INDEX_NAME, TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ticketSearchContract } from './ticket-search.contract.js';

describe('MongoTextTicketSearch', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let search: MongoTextTicketSearch;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    search = new MongoTextTicketSearch(scoped(tickets));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({})]);
  };

  ticketSearchContract(() => Promise.resolve({ search, tickets: repository, reset }), { engine: 'text', stemming: true, accentedStems: false, prefixesAndTypos: false, messages: false });

  describe('the text index (ADR-0082 §1, §4)', () => {
    it('is the one text index of the collection: the tenant first, then number, subject and excerpt, in Spanish', async () => {
      const text = (await tickets.collection.indexes()).filter((index) => Object.values(index.key).includes('text') || '_fts' in index.key);
      expect(text).toHaveLength(1);
      expect(text[0]).toMatchObject({
        name: TICKET_TEXT_INDEX_NAME,
        key: { tenantId: 1, _fts: 'text', _ftsx: 1 },
        weights: { number: 1, 'pii.subject': 1, 'pii.excerpt': 1 },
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
