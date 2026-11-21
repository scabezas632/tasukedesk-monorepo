import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../../test/fakes/fake-app-logger.js';
import { InMemoryStatusCategoryLookup } from '../../../../../../test/in-memory/in-memory-status-category.lookup.js';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../../test/support/tenant.js';
import { TicketStatusFactsHandler } from '../../../../../analytics/infrastructure/messaging/ticket-status-facts.handler.js';
import { MongoTicketStatusFactStore } from '../../../../../analytics/infrastructure/persistence/mongo-ticket-status-fact.store.js';
import { TICKET_STATUS_FACTS_COLLECTION, TicketStatusFactSchema } from '../../../../../analytics/infrastructure/persistence/ticket-status-fact.schema.js';
import type { TicketStatusFactDoc } from '../../../../../analytics/infrastructure/persistence/ticket-status-fact.schema.js';
import type { EventEnvelope } from '../../../../application/event-envelope.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { ticketStatusFactsBackfill } from '../2026-11-16-001-ticket-status-facts-backfill.js';

const TENANT = toBinary(TEST_TENANT_ID);
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const CONTACT = '00000000-0000-7000-8000-0000000000e1';
const MESSAGE = '00000000-0000-7000-8000-0000000000f1';
const NEW = '00000000-0000-7000-8000-0000000000d1';
const OPEN = '00000000-0000-7000-8000-0000000000d2';
const SOLVED = '00000000-0000-7000-8000-0000000000d3';
const CLOSED = '00000000-0000-7000-8000-0000000000d4';
const GHOST = '00000000-0000-7000-8000-0000000000d9';
const T0 = new Date('2026-11-02T10:00:00.000Z');
const at = (hours: number): Date => new Date(T0.getTime() + hours * 3_600_000);
const tid = (n: number): string => `00000000-0000-7000-8000-000000003${n.toString(16).padStart(3, '0')}`;

/** A raw row of a seeded collection: a BSON UUID `_id`, the rest as stored. */
interface Row {
  _id: Binary;
  [field: string]: unknown;
}

let counter = 0;
interface Event {
  readonly ticket: number;
  readonly type: string;
  readonly version: number;
  readonly payload: Record<string, unknown>;
}
const event = (ticket: number, type: string, version: number, payload: Record<string, unknown>): Event => ({ ticket, type, version, payload: { ticketId: tid(ticket), ...payload } });

const openedBody = { productId: PRODUCT, ownerTeamId: TEAM, statusId: NEW, workflowVersion: 1, priority: 'NORMAL', source: 'WEB', contactId: CONTACT, topicId: null, messageId: MESSAGE };
const opened = (ticket: number, version = 1, extra: Record<string, unknown> = {}): Event => event(ticket, 'ticketing.ticket-opened', version, { ...openedBody, ...extra });
const openedInTriage = (ticket: number, version = 1): Event =>
  opened(ticket, version, { productId: null, ownerTeamId: null, statusId: null, workflowVersion: null });
const triaged = (ticket: number, version: number): Event => event(ticket, 'ticketing.ticket-triaged', version, { productId: PRODUCT, ownerTeamId: TEAM, statusId: NEW, workflowVersion: 1 });
const changed = (ticket: number, version: number, toStatusId: string, to: string): Event =>
  event(ticket, 'ticketing.ticket-status-changed', version, { productId: PRODUCT, fromStatusId: NEW, toStatusId, from: 'NEW', to, workflowVersion: 1 });
const reopened = (ticket: number, version: number): Event =>
  event(ticket, 'ticketing.ticket-reopened', version, { productId: PRODUCT, fromStatusId: SOLVED, toStatusId: OPEN, from: 'SOLVED', to: 'OPEN', workflowVersion: 1, messageId: MESSAGE, resolutionCycle: 1 });
const discarded = (ticket: number, version: number, reason = 'SPAM', productId: string | null = PRODUCT): Event =>
  event(ticket, 'ticketing.ticket-discarded', version, { productId, reason, previousStatusId: null });
const restored = (ticket: number, version: number, statusId = OPEN): Event => event(ticket, 'ticketing.ticket-restored', version, { productId: PRODUCT, statusId, workflowVersion: 1 });
const imported = (ticket: number, version: number): Event =>
  event(ticket, 'ticketing.ticket-imported', version, {
    number: 'IBU-1',
    productId: PRODUCT,
    ownerTeamId: TEAM,
    statusId: SOLVED,
    statusCategory: 'SOLVED',
    workflowVersion: 1,
    contactId: CONTACT,
    assigneeId: null,
    importedFrom: 'ZENDESK',
    externalId: 'zendesk:1',
  });
const priorityChanged = (ticket: number, version: number): Event => event(ticket, 'ticketing.ticket-priority-changed', version, { productId: PRODUCT, from: 'NORMAL', to: 'HIGH' });

/** The outbox row of an event, as the outbox stores it: BSON UUID ids, payload ids as text. */
const row = (e: Event): Row => {
  counter += 1;
  return {
    _id: toBinary(`00000000-0000-7000-8000-000000004${counter.toString(16).padStart(3, '0')}`),
    type: e.type,
    aggregateType: 'Ticket',
    aggregateId: toBinary(tid(e.ticket)),
    aggregateVersion: e.version,
    tenantId: TENANT,
    productId: toBinary(PRODUCT),
    payload: e.payload,
    schemaVersion: 1,
    occurredAt: at(e.version),
  };
};
const envelope = (e: Event): EventEnvelope => ({
  id: `00000000-0000-7000-8000-000000005${(counter += 1).toString(16).padStart(3, '0')}`,
  type: e.type,
  schemaVersion: 1,
  occurredAt: at(e.version),
  aggregateType: 'Ticket',
  aggregateId: tid(e.ticket),
  aggregateVersion: e.version,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000e2' },
  correlationId: 'c',
  causationId: 'c',
  payload: e.payload,
});

/** Tickets 1 to 9 and what each exercises; ticket 8 has no status event and ticket 9 is never stored as a ticket. */
const STREAM: readonly Event[] = [
  // A full life: opened, worked, solved, reopened, discarded and restored.
  opened(1),
  changed(1, 2, OPEN, 'OPEN'),
  changed(1, 3, SOLVED, 'SOLVED'),
  reopened(1, 4),
  discarded(1, 5),
  restored(1, 6),
  // Triage, then classified, then closed; a status the catalog does not know is stored with no category.
  openedInTriage(2),
  triaged(2, 2),
  changed(2, 3, CLOSED, 'CLOSED'),
  restored(2, 4, GHOST),
  // Born from a move, and the origin discarded as MOVED (final): nothing after it counts.
  opened(3, 1, { originKind: 'MOVE', originTicketId: tid(4), originMessageId: null }),
  opened(4),
  discarded(4, 2, 'MOVED'),
  restored(4, 3),
  // Imported: no marks, whatever the order of its events.
  imported(5, 1),
  changed(5, 2, OPEN, 'OPEN'),
  opened(6),
  imported(6, 2),
  changed(6, 3, OPEN, 'OPEN'),
  // Not a status event.
  priorityChanged(8, 1),
];

describe('migration 2026-11-16-001-ticket-status-facts-backfill', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  let model: Model<TicketStatusFactDoc>;
  let store: MongoTicketStatusFactStore;
  const run = (page?: number) => ticketStatusFactsBackfill.up(db, { tenantIds: [TENANT] }, page);
  const facts = () => db.collection(TICKET_STATUS_FACTS_COLLECTION).find({}, { sort: { _id: 1 } }).toArray();

  const seed = async (events: readonly Event[], ticketCount = 8): Promise<void> => {
    await db.collection<Row>('tickets').insertMany(Array.from({ length: ticketCount }, (_, i) => ({ _id: toBinary(tid(i + 1)), tenantId: TENANT })));
    await db.collection<Row>('outbox').insertMany(events.map(row));
  };

  /** The live handler over the same events, through the same store, into an empty projection. */
  const live = async (events: readonly Event[]): Promise<void> => {
    const categories = new InMemoryStatusCategoryLookup();
    categories.set(PRODUCT, NEW, 'NEW');
    categories.set(PRODUCT, OPEN, 'OPEN');
    categories.set(PRODUCT, SOLVED, 'SOLVED');
    categories.set(PRODUCT, CLOSED, 'CLOSED');
    const handler = new TicketStatusFactsHandler(store, categories, new FakeAppLogger());
    // The dispatcher delivers a handler only the types it consumes.
    for (const e of events.filter((candidate) => handler.eventTypes.includes(candidate.type))) await handler.handle(envelope(e));
  };

  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
    model = database.connection.model<TicketStatusFactDoc>('TicketStatusFact', TicketStatusFactSchema);
    await model.init();
    store = new MongoTicketStatusFactStore(scoped(model));
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all(['tickets', 'outbox', 'status_catalogs', TICKET_STATUS_FACTS_COLLECTION].map((name) => db.collection(name).deleteMany({})));
    await db.collection<Row>('status_catalogs').insertMany([
      {
        _id: toBinary(PRODUCT),
        tenantId: TENANT,
        version: 1,
        defaultNewStatusId: toBinary(NEW),
        statuses: [NEW, OPEN, SOLVED, CLOSED].map((id, i) => ({ id: toBinary(id), name: `S${i}`, category: ['NEW', 'OPEN', 'SOLVED', 'CLOSED'][i], archived: i === 3, syncRole: null })),
      },
      { _id: toBinary(OTHER_PRODUCT), tenantId: TENANT, version: 1, defaultNewStatusId: toBinary(GHOST), statuses: [{ id: toBinary(GHOST), name: 'Ghost', category: 'OPEN', archived: false, syncRole: null }] },
    ]);
  });

  it('is registered, for every organization location', () => {
    expect(MIGRATIONS).toContain(ticketStatusFactsBackfill); // later migrations follow it by id
    expect(ticketStatusFactsBackfill.target).toBe('organization');
  });

  it('writes the marks, the derived instants, the origin and the exclusion; a ticket with no status event gets no document', async () => {
    await seed(STREAM);
    await run();
    const docs = await facts();
    expect(docs.map((doc) => doc['_id'])).toEqual([1, 2, 3, 4, 5, 6].map((n) => toBinary(tid(n))));
    const byTicket = (n: number) => docs.find((doc) => (doc['_id'] as { equals(other: unknown): boolean }).equals(toBinary(tid(n))));
    expect(byTicket(1)).toEqual({
      _id: toBinary(tid(1)),
      tenantId: TENANT,
      productId: toBinary(PRODUCT),
      excluded: false,
      origin: null,
      marks: [
        { version: 1, at: at(1), kind: 'STATUS', productId: toBinary(PRODUCT), statusId: toBinary(NEW), statusCategory: 'NEW', final: false },
        { version: 2, at: at(2), kind: 'STATUS', productId: toBinary(PRODUCT), statusId: toBinary(OPEN), statusCategory: 'OPEN', final: false },
        { version: 3, at: at(3), kind: 'STATUS', productId: toBinary(PRODUCT), statusId: toBinary(SOLVED), statusCategory: 'SOLVED', final: false },
        { version: 4, at: at(4), kind: 'STATUS', productId: toBinary(PRODUCT), statusId: toBinary(OPEN), statusCategory: 'OPEN', final: false },
        { version: 5, at: at(5), kind: 'DISCARDED', productId: toBinary(PRODUCT), statusId: null, statusCategory: null, final: false },
        { version: 6, at: at(6), kind: 'STATUS', productId: toBinary(PRODUCT), statusId: toBinary(OPEN), statusCategory: 'OPEN', final: false },
      ],
      measuredFrom: at(1),
      measuredUntil: null,
    });
    expect(byTicket(2)).toMatchObject({
      marks: [
        { version: 1, kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null },
        { version: 2, kind: 'STATUS', statusCategory: 'NEW' },
        { version: 3, kind: 'STATUS', statusCategory: 'CLOSED' },
        { version: 4, kind: 'STATUS', statusId: toBinary(GHOST), statusCategory: null },
      ],
      measuredFrom: at(2),
      measuredUntil: null,
    });
    expect(byTicket(3)).toMatchObject({ origin: { kind: 'MOVE', ticketId: toBinary(tid(4)) }, measuredFrom: at(1), measuredUntil: null });
    // The MOVED discard is final: the restore after it is kept as a mark but never counts, so the measured time ended at the discard.
    expect(byTicket(4)).toMatchObject({ measuredFrom: at(1), measuredUntil: at(2), marks: [{ version: 1 }, { version: 2, kind: 'DISCARDED', final: true }, { version: 3 }] });
    for (const n of [5, 6]) {
      expect(byTicket(n)).toEqual({ _id: toBinary(tid(n)), tenantId: TENANT, productId: null, excluded: true, origin: null, marks: [], measuredFrom: null, measuredUntil: null });
    }
  });

  it('is idempotent: running twice leaves identical documents', async () => {
    await seed(STREAM);
    await run();
    const first = await facts();
    await run();
    expect(await facts()).toEqual(first);
  });

  it('writes the same documents as the live handler on the same events, in order and out of order', async () => {
    await seed(STREAM);
    await run();
    const backfilled = await facts();
    expect(backfilled).toHaveLength(6);
    await model.deleteMany({});
    await live(STREAM);
    expect(await facts()).toEqual(backfilled);
    await model.deleteMany({});
    await live([...STREAM].reverse());
    expect(await facts()).toEqual(backfilled);
  });

  it('excludes an imported ticket with no marks, whether the import came first or last', async () => {
    await seed([opened(1), changed(1, 2, OPEN, 'OPEN'), imported(1, 3), imported(2, 1), opened(2, 2)], 2);
    await run();
    for (const n of [1, 2]) {
      expect(await facts().then((docs) => docs.find((doc) => (doc['_id'] as { equals(other: unknown): boolean }).equals(toBinary(tid(n)))))).toMatchObject({
        excluded: true,
        marks: [],
        productId: null,
        measuredFrom: null,
        measuredUntil: null,
      });
    }
  });

  it('pages through more than 500 tickets and gives the same result with a small page', async () => {
    const count = 520;
    const events = Array.from({ length: count }, (_, i) => [opened(i + 1), changed(i + 1, 2, OPEN, 'OPEN')]).flat();
    await seed(events, count);
    await run();
    const whole = await facts();
    expect(whole).toHaveLength(count);
    expect(whole.every((doc) => (doc['marks'] as unknown[]).length === 2)).toBe(true);
    await model.deleteMany({});
    await run(7);
    expect(await facts()).toEqual(whole);
  });

  it('converges with events the live handler projected before it reached them, and after', async () => {
    await seed(STREAM);
    await run();
    const expected = await facts();
    await model.deleteMany({});
    // The handler took some events (versions 1 and 3 of ticket 1, the import of ticket 5) before the migration read them...
    await live([STREAM[0] as Event, STREAM[2] as Event, STREAM[14] as Event]);
    await run();
    expect(await facts()).toEqual(expected);
    // ...and the same events delivered again afterwards change nothing.
    await live(STREAM);
    expect(await facts()).toEqual(expected);
  });

  it('resumes after an interrupted run: a document left with a missing mark and stale instants is completed', async () => {
    await seed(STREAM);
    await run();
    const expected = await facts();
    await db.collection(TICKET_STATUS_FACTS_COLLECTION).updateOne({ _id: toBinary(tid(1)) }, { $set: { marks: [], measuredFrom: null, productId: null } });
    await run();
    expect(await facts()).toEqual(expected);
  });

  it('runs on a location without tickets', async () => {
    await run();
    expect(await facts()).toEqual([]);
  });
});
