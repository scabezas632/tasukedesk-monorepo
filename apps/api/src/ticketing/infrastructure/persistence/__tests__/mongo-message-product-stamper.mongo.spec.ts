import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MessageSchema } from '../message.schema.js';
import type { MessageDoc } from '../message.schema.js';
import { MongoMessageProductStamper } from '../mongo-message-product-stamper.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const PRODUCT = new mongo.UUID('00000000-0000-7000-8000-0000000000aa');
const OTHER_PRODUCT = new mongo.UUID('00000000-0000-7000-8000-0000000000bb');

let ids = 0;
const anId = (): mongo.UUID => {
  ids += 1;
  return new mongo.UUID(`00000000-0000-7000-8000-${ids.toString(16).padStart(12, '0')}`);
};

/** The parts of the stored documents the stamper reads and writes, inserted raw: as a replica of the previous version left them. */
const aTicket = (productId: mongo.UUID | null, tenantId = TEST_TENANT_ID) => ({ _id: anId(), tenantId: toBinary(tenantId), productId, number: `IBU-${String(ids)}` });
const aMessage = (ticketId: mongo.UUID, extra: Record<string, unknown> = {}, tenantId = TEST_TENANT_ID) => ({ _id: anId(), tenantId: toBinary(tenantId), ticketId, visibility: 'PUBLIC', pii: { body: 'Mi factura' }, ...extra });

/** ADR-0104 §6: the later stamping of the messages a replica of the previous version wrote without their product, in one organization. */
describe('MongoMessageProductStamper', () => {
  let database: TestDatabase;
  let tickets: Model<TicketDoc>;
  let messages: Model<MessageDoc>;

  beforeAll(async () => {
    database = await openTestDatabase();
    tickets = database.connection.model<TicketDoc>('Ticket', TicketSchema);
    messages = database.connection.model<MessageDoc>('Message', MessageSchema);
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all([messages.collection.deleteMany({}), tickets.collection.deleteMany({})]);
  });

  const stamperOf = (page?: number) => new MongoMessageProductStamper(scoped(messages), scoped(tickets), page);
  const productOf = async (id: mongo.UUID): Promise<unknown> => (await messages.collection.findOne({ _id: id } as never))?.['productId'];

  it('gives each unstamped message the product its ticket has, across pages, and answers how many', async () => {
    const [first, second] = [aTicket(PRODUCT), aTicket(OTHER_PRODUCT)];
    const rows = [aMessage(first._id), aMessage(second._id), aMessage(first._id, { visibility: 'INTERNAL' }), aMessage(second._id), aMessage(first._id)];
    await tickets.collection.insertMany([first, second] as never[]);
    await messages.collection.insertMany(rows as never[]);
    expect(await stamperOf(2).stampMissing()).toBe(5);
    expect(await Promise.all(rows.map((row) => productOf(row._id)))).toEqual([PRODUCT, OTHER_PRODUCT, PRODUCT, OTHER_PRODUCT, PRODUCT]);
  });

  it('leaves a message of a triage ticket, of a ticket that is gone and of another organization untouched, and keeps a product already set', async () => {
    const [triage, ticket] = [aTicket(null), aTicket(PRODUCT)];
    const foreignTicket = aTicket(OTHER_PRODUCT, OTHER_TENANT_ID);
    const untouched = [aMessage(triage._id), aMessage(anId()), aMessage(foreignTicket._id, {}, OTHER_TENANT_ID)];
    const stamped = aMessage(ticket._id, { productId: OTHER_PRODUCT });
    await tickets.collection.insertMany([triage, ticket, foreignTicket] as never[]);
    await messages.collection.insertMany([...untouched, stamped] as never[]);
    expect(await stamperOf(1).stampMissing()).toBe(0);
    for (const row of untouched) expect(await productOf(row._id)).toBeUndefined();
    expect(await productOf(stamped._id)).toEqual(OTHER_PRODUCT);
  });

  it('stamps only the messages of the organization it runs in', async () => {
    const foreignTicket = aTicket(OTHER_PRODUCT, OTHER_TENANT_ID);
    const foreign = aMessage(foreignTicket._id, {}, OTHER_TENANT_ID);
    await tickets.collection.insertOne(foreignTicket as never);
    await messages.collection.insertOne(foreign as never);
    expect(await stamperOf().stampMissing()).toBe(0);
    expect(await productOf(foreign._id)).toBeUndefined();
    expect(await inTenant(OTHER_TENANT_ID, () => stamperOf().stampMissing())).toBe(1);
    expect(await productOf(foreign._id)).toEqual(OTHER_PRODUCT);
  });

  it('is idempotent: a second run stamps nothing', async () => {
    const ticket = aTicket(PRODUCT);
    await tickets.collection.insertOne(ticket as never);
    await messages.collection.insertMany([aMessage(ticket._id), aMessage(ticket._id)] as never[]);
    expect(await stamperOf().stampMissing()).toBe(2);
    expect(await stamperOf().stampMissing()).toBe(0);
  });
});
