import { randomUUID } from 'node:crypto';
import { ticketingEventSchemas } from '@tasuke/contracts';
import mongoose from 'mongoose';
import type { Connection, Model } from 'mongoose';
import { afterAll, beforeAll, describe, vi } from 'vitest';
import { scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { configureMongoose } from '../../../../shared/infrastructure/persistence/mongo.setup.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { AtlasTicketSearch } from '../atlas-ticket-search.js';
import { MESSAGES_SEARCH_INDEX } from '../message-search-index.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoMessageRepository } from '../mongo-message.repository.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TICKETS_SEARCH_INDEX } from '../ticket-search-index.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ticketSearchContract } from './ticket-search.contract.js';

/**
 * The real `$search` engine (ADR-0082 §1). It needs a MongoDB with Atlas Search, which neither the in-memory replica set nor MongoDB Community has: point
 * `ATLAS_SEARCH_MONGODB_URI` at one, e.g. the `mongodb/mongodb-atlas-local` image (`docker run -d -p 27027:27017 mongodb/mongodb-atlas-local`, then
 * `ATLAS_SEARCH_MONGODB_URI='mongodb://localhost:27027/?directConnection=true'`). Without it the suite is skipped, so the default projects never need one.
 *
 * Atlas Search indexes apart from the collections, so the suite waits for both indexes (tickets and messages) to be READY and, before each search, for each
 * index to catch up with the writes of its collection.
 * Both waits poll with real time: an accepted exception to the no-real-timers rule of tdd-workflow, since the engine's own clock is what is waited on.
 */
const uri = process.env.ATLAS_SEARCH_MONGODB_URI;
const describeWithAtlas = uri === undefined || uri === '' ? describe.skip : describe;

const POLL_MS = 200;
const INDEX_READY_TIMEOUT_MS = 120_000;
const SETTLE_TIMEOUT_MS = 20_000;

const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Polls `done` until it holds, or fails after `timeoutMs` saying what was awaited. */
async function waitFor(what: string, timeoutMs: number, done: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await pause(POLL_MS);
  }
}

describeWithAtlas('AtlasTicketSearch against Atlas Search (set ATLAS_SEARCH_MONGODB_URI to run it)', () => {
  vi.setConfig({ testTimeout: 60_000, hookTimeout: SETTLE_TIMEOUT_MS + 10_000 }); // a real engine that indexes asynchronously
  let connection: Connection;
  let tickets: Model<TicketDoc>;
  let messages: Model<MessageDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let messageRepository: MongoMessageRepository;
  let search: AtlasTicketSearch;

  beforeAll(async () => {
    configureMongoose();
    connection = await mongoose.createConnection(uri as string, { dbName: `t_atlas_${randomUUID().replaceAll('-', '')}` }).asPromise();
    tickets = connection.model<TicketDoc>('Ticket', TicketSchema);
    messages = connection.model<MessageDoc>('Message', MessageSchema);
    outbox = connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), messages.init(), outbox.init()]);
    const indexed = [
      [tickets, TICKETS_SEARCH_INDEX],
      [messages, MESSAGES_SEARCH_INDEX],
    ] as const;
    for (const [model, index] of indexed) await model.collection.createSearchIndex({ name: index.name, definition: index.definition });
    await waitFor('both Atlas Search indexes to be READY', INDEX_READY_TIMEOUT_MS, async () => {
      const listed = await Promise.all(indexed.map(async ([model, index]) => (await model.collection.listSearchIndexes(index.name).toArray()) as Array<{ status?: string; queryable?: boolean }>));
      return listed.every(([index]) => index?.status === 'READY' && index.queryable === true);
    });
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    const writer = new AggregateWriter(new MongoTransactionRunner(connection), outbox, new OutboxMapper(schemas));
    repository = new MongoTicketRepository(scoped(tickets), writer);
    messageRepository = new MongoMessageRepository(scoped(messages), writer, scoped(tickets));
    search = new AtlasTicketSearch(scoped(tickets), scoped(messages));
  }, INDEX_READY_TIMEOUT_MS + 30_000);

  afterAll(async () => {
    if (connection === undefined) return;
    await connection.dropDatabase();
    await connection.close();
  });

  /** How many documents of `model` its Atlas Search index holds. */
  const indexedCount = async (model: Model<TicketDoc> | Model<MessageDoc>, index: string): Promise<number> => {
    const [meta] = (await model.collection.aggregate([{ $searchMeta: { index, exists: { path: 'tenantId' }, count: { type: 'total' } } }]).toArray()) as Array<{ count?: { total?: number } }>;
    return meta?.count?.total ?? 0;
  };

  /** Both indexes have caught up with their collections: each holds as many documents as its collection does (the suite only inserts and deletes). */
  const settle = (): Promise<void> =>
    waitFor('the Atlas Search indexes to catch up with the writes', SETTLE_TIMEOUT_MS, async () => {
      const [storedTickets, indexedTickets, storedMessages, indexedMessages] = await Promise.all([
        tickets.collection.countDocuments({}),
        indexedCount(tickets, TICKETS_SEARCH_INDEX.name),
        messages.collection.countDocuments({}),
        indexedCount(messages, MESSAGES_SEARCH_INDEX.name),
      ]);
      return indexedTickets === storedTickets && indexedMessages === storedMessages;
    });

  const reset = async (): Promise<void> => {
    await Promise.all([tickets.deleteMany({}), messages.deleteMany({}), outbox.deleteMany({})]);
    await settle();
  };

  ticketSearchContract(() => Promise.resolve({ search, tickets: repository, messages: messageRepository, reset, settle }), {
    engine: 'atlas',
    stemming: true,
    accentedStems: true,
    prefixesAndTypos: true,
    messages: true,
    markdownSearchForm: true,
  });
});
