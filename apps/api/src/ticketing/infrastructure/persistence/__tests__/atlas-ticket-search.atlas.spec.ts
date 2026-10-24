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
 * Atlas Search indexes apart from the collection, so the suite waits for its index to be READY and, before each search, for the index to catch up with the writes.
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
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;
  let search: AtlasTicketSearch;

  beforeAll(async () => {
    configureMongoose();
    connection = await mongoose.createConnection(uri as string, { dbName: `t_atlas_${randomUUID().replaceAll('-', '')}` }).asPromise();
    tickets = connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    await tickets.collection.createSearchIndex({ name: TICKETS_SEARCH_INDEX.name, definition: TICKETS_SEARCH_INDEX.definition });
    await waitFor('the Atlas Search index to be READY', INDEX_READY_TIMEOUT_MS, async () => {
      const [index] = (await tickets.collection.listSearchIndexes(TICKETS_SEARCH_INDEX.name).toArray()) as Array<{ status?: string; queryable?: boolean }>;
      return index?.status === 'READY' && index.queryable === true;
    });
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(connection), outbox, new OutboxMapper(schemas)));
    search = new AtlasTicketSearch(scoped(tickets));
  }, INDEX_READY_TIMEOUT_MS + 30_000);

  afterAll(async () => {
    if (connection === undefined) return;
    await connection.dropDatabase();
    await connection.close();
  });

  /** The index has caught up with the collection: it holds as many tickets as the collection does (the suite only inserts and deletes). */
  const settle = (): Promise<void> =>
    waitFor('the Atlas Search index to catch up with the writes', SETTLE_TIMEOUT_MS, async () => {
      const stored = await tickets.collection.countDocuments({});
      const [meta] = (await tickets.collection
        .aggregate([{ $searchMeta: { index: TICKETS_SEARCH_INDEX.name, exists: { path: 'tenantId' }, count: { type: 'total' } } }])
        .toArray()) as Array<{ count?: { total?: number } }>;
      return (meta?.count?.total ?? 0) === stored;
    });

  const reset = async (): Promise<void> => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({})]);
    await settle();
  };

  ticketSearchContract(() => Promise.resolve({ search, tickets: repository, reset, settle }), { engine: 'atlas', stemming: true, accentedStems: true, prefixesAndTypos: true, messages: false });
});
