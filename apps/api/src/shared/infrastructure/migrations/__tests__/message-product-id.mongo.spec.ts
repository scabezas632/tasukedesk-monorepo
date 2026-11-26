import { mongo } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import type { MigrationDb } from '../migration.js';
import { MIGRATIONS } from '../registry.js';
import { messageProductId } from '../scripts/2026-11-26-001-message-product-id.js';

const TENANT = new mongo.UUID('00000000-0000-7000-a000-0000000000a1');
const OTHER_TENANT = new mongo.UUID('00000000-0000-7000-a000-0000000000a2');
const PRODUCT = new mongo.UUID('00000000-0000-7000-8000-0000000000aa');
const OTHER_PRODUCT = new mongo.UUID('00000000-0000-7000-8000-0000000000bb');

let ids = 0;
const anId = (): mongo.UUID => {
  ids += 1;
  return new mongo.UUID(`00000000-0000-7000-8000-${ids.toString(16).padStart(12, '0')}`);
};

/** The parts of the stored documents this migration reads and writes. */
const aTicket = (productId: mongo.UUID | null, tenantId = TENANT) => ({ _id: anId(), tenantId, productId, number: `IBU-${String(ids)}` });
const aMessage = (ticketId: mongo.UUID, extra: Record<string, unknown> = {}, tenantId = TENANT) => ({ _id: anId(), tenantId, ticketId, visibility: 'PUBLIC', pii: { body: 'Mi factura' }, ...extra });

/** ADR-0104 §6: the messages stored before they carried the product of their ticket get it, so a search restricted to some products can filter them in its query. */
describe('migration 2026-11-26-001-message-product-id', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all([db.collection('messages').deleteMany({}), db.collection('tickets').deleteMany({}), db.collection('scheduled_tasks').deleteMany({})]);
  });

  const productOf = async (id: mongo.UUID): Promise<unknown> => (await db.collection('messages').findOne({ _id: id } as never))?.['productId'];

  it('runs on every organization location, and is registered', () => {
    expect(messageProductId.id).toBe('2026-11-26-001-message-product-id');
    expect(messageProductId.target).toBe('organization');
    expect(MIGRATIONS).toContain(messageProductId);
  });

  it('gives each message the product its ticket has, of both visibilities', async () => {
    const [first, second] = [aTicket(PRODUCT), aTicket(OTHER_PRODUCT)];
    const messages = [aMessage(first._id), aMessage(first._id, { visibility: 'INTERNAL' }), aMessage(second._id)];
    await db.collection('tickets').insertMany([first, second] as never[]);
    await db.collection('messages').insertMany(messages as never[]);
    await messageProductId.up(db);
    expect(await Promise.all(messages.map((message) => productOf(message._id)))).toEqual([PRODUCT, PRODUCT, OTHER_PRODUCT]);
  });

  it('leaves the product out for a message of a ticket in triage, of a ticket that is gone, and of a ticket of another organization with the same id', async () => {
    const triage = aTicket(null);
    const foreign = aTicket(PRODUCT, OTHER_TENANT);
    const messages = [aMessage(triage._id), aMessage(anId()), aMessage(foreign._id)];
    await db.collection('tickets').insertMany([triage, foreign] as never[]);
    await db.collection('messages').insertMany(messages as never[]);
    await messageProductId.up(db);
    for (const message of messages) expect(await productOf(message._id)).toBeUndefined();
  });

  it('is idempotent and never overwrites a product a message already has (written by the new code meanwhile)', async () => {
    const ticket = aTicket(PRODUCT);
    const stamped = aMessage(ticket._id, { productId: OTHER_PRODUCT });
    const old = aMessage(ticket._id);
    await db.collection('tickets').insertOne(ticket as never);
    await db.collection('messages').insertMany([stamped, old] as never[]);
    await messageProductId.up(db);
    await messageProductId.up(db);
    expect(await productOf(stamped._id)).toEqual(OTHER_PRODUCT);
    expect(await productOf(old._id)).toEqual(PRODUCT);
  });

  it('goes through more messages than a page, page after page, and does nothing on a location without messages', async () => {
    await messageProductId.up(db, { tenantIds: [] }, 2);
    const tickets = [aTicket(PRODUCT), aTicket(OTHER_PRODUCT), aTicket(null)];
    const messages = tickets.flatMap((ticket) => [aMessage(ticket._id), aMessage(ticket._id)]);
    await db.collection('tickets').insertMany(tickets as never[]);
    await db.collection('messages').insertMany(messages as never[]);
    await messageProductId.up(db, { tenantIds: [] }, 2);
    expect(await Promise.all(messages.map((message) => productOf(message._id)))).toEqual([PRODUCT, PRODUCT, OTHER_PRODUCT, OTHER_PRODUCT, undefined, undefined]);
  });

  it('touches no other field of a message', async () => {
    const ticket = aTicket(PRODUCT);
    const message = aMessage(ticket._id, { reply: null, author: { type: 'CONTACT' } });
    await db.collection('tickets').insertOne(ticket as never);
    await db.collection('messages').insertOne(message as never);
    await messageProductId.up(db);
    expect(await db.collection('messages').findOne({ _id: message._id } as never)).toEqual({ ...message, productId: PRODUCT });
  });

  const followUps = () => db.collection('scheduled_tasks').find({ type: 'ticketing.restamp-message-products' } as never).sort({ tenantId: 1 }).toArray();

  it('schedules, for each organization of the location, the later stamping of what a replica of the previous version writes meanwhile', async () => {
    const before = Date.now();
    await messageProductId.up(db, { tenantIds: [TENANT, OTHER_TENANT] });
    const tasks = await followUps();
    expect(tasks.map((task): unknown => task['tenantId'])).toEqual([TENANT, OTHER_TENANT]);
    for (const task of tasks) {
      expect(task).toMatchObject({ status: 'PENDING', attempts: 0, dedupeKey: 'ticketing.restamp-message-products', claimedBy: null, leaseUntil: null, lastError: null, finishedAt: null });
      const runAt = (task['runAt'] as Date).getTime();
      expect(runAt).toBeGreaterThanOrEqual(before + 3_600_000);
      expect(new Date(String((task['payload'] as { until: string }).until)).getTime() - runAt).toBe(23 * 3_600_000);
    }
  });

  it('never schedules a second follow-up where one is active, when it runs again', async () => {
    await messageProductId.up(db, { tenantIds: [TENANT] });
    await messageProductId.up(db, { tenantIds: [TENANT] });
    expect(await followUps()).toHaveLength(1);
  });

  it('schedules nothing on a location without organizations', async () => {
    await messageProductId.up(db, { tenantIds: [] });
    expect(await followUps()).toEqual([]);
  });
});
