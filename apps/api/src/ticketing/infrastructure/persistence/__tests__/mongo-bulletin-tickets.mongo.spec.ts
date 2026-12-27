import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoBulletinTickets } from '../mongo-bulletin-tickets.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const [INCIDENT, OTHER_INCIDENT, QUIET] = ['00000000-0000-7000-8000-00000000b001', '00000000-0000-7000-8000-00000000b002', '00000000-0000-7000-8000-00000000b003'];
const [PRODUCT_A, PRODUCT_B] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000a2'];

/** ADR-0173 §5, §9: everybody who reads a bulletin sees how many tickets are linked to it, never which ones. */
describe('MongoBulletinTickets (what Shirase asks of ticketing)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let linked: MongoBulletinTickets;
  let sequence = 0;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    await tickets.init();
    linked = new MongoBulletinTickets(scoped(tickets));
  });
  beforeEach(async () => {
    await tickets.deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  /** As the store keeps them, in the fields the count reads. */
  const seed = async (bulletinId: string | null, over: { readonly productId?: string; readonly state?: string; readonly statusCategory?: string } = {}): Promise<void> => {
    sequence += 1;
    const id = `00000000-0000-7000-8000-${String(sequence).padStart(12, '0')}`;
    const { productId = PRODUCT_A, state = 'PRODUCT', statusCategory = 'OPEN' } = over;
    await tickets.collection.insertOne({ _id: toBinary(id), tenantId: toBinary(TEST_TENANT_ID), number: `IBU-${sequence}`, state, statusCategory, productId: toBinary(productId), bulletinId: bulletinId === null ? null : toBinary(bulletinId), createdAt: new Date() } as never);
  };

  it('counts the tickets of each one, of every product, and leaves out one that has none', async () => {
    await seed(INCIDENT);
    await seed(INCIDENT, { productId: PRODUCT_B });
    await seed(OTHER_INCIDENT);
    await seed(null);
    expect(await linked.linkedCounts([INCIDENT, OTHER_INCIDENT, QUIET])).toEqual(new Map([[INCIDENT, 2], [OTHER_INCIDENT, 1]]));
    expect(await linked.linkedCounts([QUIET])).toEqual(new Map());
    expect(await linked.linkedCounts([])).toEqual(new Map());
  });

  it('leaves out the discarded ones: nobody has to answer them', async () => {
    await seed(INCIDENT);
    await seed(INCIDENT, { state: 'DISCARDED' });
    expect(await linked.linkedCounts([INCIDENT])).toEqual(new Map([[INCIDENT, 1]]));
  });

  // §5: each product answers its own, and whoever resolves the incident is told how many are still open.
  it('says how many are of each product and how many of those are open, without the discarded ones', async () => {
    for (const statusCategory of ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']) await seed(INCIDENT, { statusCategory });
    await seed(INCIDENT, { productId: PRODUCT_B, statusCategory: 'SOLVED' });
    await seed(INCIDENT, { productId: PRODUCT_B, state: 'DISCARDED' });
    await seed(OTHER_INCIDENT, { productId: PRODUCT_B });
    const byProduct = [...(await linked.linkedByProduct(INCIDENT))].sort((a, b) => a.productId.localeCompare(b.productId));
    expect(byProduct).toEqual([{ productId: PRODUCT_A, count: 6, openCount: 4 }, { productId: PRODUCT_B, count: 1, openCount: 0 }]);
    expect(await linked.linkedByProduct(QUIET)).toEqual([]);
  });

  it('never counts the tickets of another tenant (ADR-0030)', async () => {
    await seed(INCIDENT);
    expect(await inTenant(OTHER_TENANT_ID, () => linked.linkedCounts([INCIDENT]))).toEqual(new Map());
    expect(await inTenant(OTHER_TENANT_ID, () => linked.linkedByProduct(INCIDENT))).toEqual([]);
  });

  it('reads only the linked ones, however many tickets there are', async () => {
    for (let i = 0; i < 60; i += 1) await seed(i % 20 === 0 ? INCIDENT : null);
    expect(await documentsRead(db, 'tickets', () => linked.linkedCounts([INCIDENT, QUIET]))).toBeLessThanOrEqual(3);
    expect(await documentsRead(db, 'tickets', () => linked.linkedByProduct(INCIDENT))).toBeLessThanOrEqual(3);
  });
});
