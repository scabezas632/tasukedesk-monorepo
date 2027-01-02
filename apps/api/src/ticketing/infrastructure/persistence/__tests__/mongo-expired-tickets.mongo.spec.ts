import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { TicketCuts } from '../../../../privacy/domain/data-retention.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoExpiredTickets } from '../mongo-expired-tickets.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const idOf = (kind: string, n: number): string => `00000000-0000-7000-8000-${kind}${String(n).padStart(12 - kind.length, '0')}`;
const [IBUILDER, LEX] = [idOf('d', 1), idOf('d', 2)];
const day = (text: string): Date => new Date(`${text}T12:00:00.000Z`);
const CUTS: TicketCuts = { solvedBefore: day('2025-01-01'), discardedBefore: day('2026-10-01'), products: [{ productId: LEX, solvedBefore: day('2026-06-01') }] };

/** ADR-0191 §6: the tickets whose period is over. */
describe('MongoExpiredTickets', () => {
  let db: TestDatabase;
  let expired: MongoExpiredTickets;

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    await model.init();
    expired = new MongoExpiredTickets(scoped(model));
  });
  beforeEach(async () => {
    await db.connection.collection('tickets').deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const ticket = async (n: number, over: Record<string, unknown> = {}, tenant = TEST_TENANT_ID): Promise<string> => {
    const id = idOf('a', n);
    const row: Record<string, unknown> = { tenantId: toBinary(tenant), _id: toBinary(id), number: `IBU-${n}`, state: 'PRODUCT', statusCategory: 'CLOSED', productId: toBinary(IBUILDER), createdAt: day('2024-01-01'), retentionStartsAt: day('2024-12-31') };
    await db.connection.collection('tickets').insertOne({ ...row, ...over });
    return id;
  };

  it('counts the ones solved, closed or discarded for longer than their period', async () => {
    await ticket(1);
    await ticket(2, { statusCategory: 'SOLVED' });
    await ticket(3, { retentionStartsAt: day('2025-01-02') }); // not yet
    await ticket(4, { state: 'DISCARDED', statusCategory: null, retentionStartsAt: day('2026-09-30') });
    await ticket(5, { state: 'DISCARDED', statusCategory: null, productId: null, retentionStartsAt: day('2026-09-30') }); // from triage
    await ticket(6, { state: 'DISCARDED', statusCategory: null, retentionStartsAt: day('2026-10-02') });
    expect(await expired.count(CUTS, [])).toEqual({ tickets: 4, discarded: 2 });
  });

  it('counts those of a product with its own period, and not with that of the organization', async () => {
    const lex = { productId: toBinary(LEX) };
    await ticket(1, { ...lex, retentionStartsAt: day('2026-05-31') });
    await ticket(2, { ...lex, retentionStartsAt: day('2026-06-02') });
    expect(await expired.count(CUTS, [])).toEqual({ tickets: 1, discarded: 0 });
    expect(await expired.count({ ...CUTS, products: [{ productId: LEX, solvedBefore: day('2023-01-01') }] }, [])).toEqual({ tickets: 0, discarded: 0 }); // longer than the organization
    await ticket(3, { ...lex, state: 'DISCARDED', statusCategory: null, retentionStartsAt: day('2026-09-30') });
    expect(await expired.count(CUTS, [])).toEqual({ tickets: 2, discarded: 1 }); // the period of the discarded ones is of everybody
  });

  it('leaves out the open ones, those erased already, those held and those of another organization', async () => {
    await ticket(1, { statusCategory: 'OPEN', retentionStartsAt: null });
    await ticket(2, { statusCategory: 'OPEN' }); // a date that should not be there never erases somebody's work
    await ticket(3, { erasedAt: day('2026-01-01') });
    const held = await ticket(4);
    await ticket(5, {}, OTHER_TENANT_ID);
    expect(await expired.count(CUTS, [held])).toEqual({ tickets: 0, discarded: 0 });
    expect(await inTenant(OTHER_TENANT_ID, () => expired.count(CUTS, []))).toEqual({ tickets: 1, discarded: 0 });
  });

  it('leaves out the ones whose data are frozen, also one that was frozen once it was begun (ADR-0191 §5)', async () => {
    const frozen = await ticket(1, { frozenAt: day('2027-01-09') });
    await ticket(2, { state: 'DISCARDED', statusCategory: null, retentionStartsAt: day('2026-09-30'), frozenAt: day('2027-01-09') });
    expect(await expired.count(CUTS, [])).toEqual({ tickets: 0, discarded: 0 });
    expect(await expired.next(CUTS, [], 5)).toEqual([]);
    expect(await expired.stillDue([frozen], CUTS, [])).toEqual([]);
  });

  it('gives the next ones to erase, the oldest first, a few at a time', async () => {
    const [second, third, first, held] = [await ticket(1, { retentionStartsAt: day('2024-06-01') }), await ticket(2), await ticket(3, { state: 'DISCARDED', statusCategory: null, retentionStartsAt: day('2024-05-01') }), await ticket(4, { retentionStartsAt: day('2024-01-01') })];
    await ticket(5, { retentionStartsAt: day('2026-01-01') });
    expect(await expired.next(CUTS, [held], 2)).toEqual([first, second]);
    expect(await expired.next(CUTS, [held, first, second], 2)).toEqual([third]);
    expect(await inTenant(OTHER_TENANT_ID, () => expired.next(CUTS, [], 2))).toEqual([]);
  });

  it('says which of the ones begun have to be finished: those still over, and those already erased', async () => {
    const [over, erased, openedAgain, held, erasedAndHeld] = [await ticket(1), await ticket(2, { erasedAt: day('2027-01-01') }), await ticket(3, { statusCategory: 'OPEN', retentionStartsAt: null }), await ticket(4), await ticket(5, { erasedAt: day('2027-01-01') })];
    const due = await expired.stillDue([over, erased, openedAgain, held, erasedAndHeld, idOf('a', 99)], CUTS, [held, erasedAndHeld]);
    expect([...due].sort()).toEqual([over, erased, erasedAndHeld]);
    expect(await expired.stillDue([], CUTS, [])).toEqual([]);
  });

  it('says the number of one and whether it is erased, and of nobody else', async () => {
    const [kept, erased] = [await ticket(1, { number: 'IBU-1' }), await ticket(2, { number: 'IBU-2', erasedAt: day('2027-01-01') })];
    expect(await Promise.all([kept, erased, idOf('a', 99)].map((id) => expired.find(id)))).toEqual([{ number: 'IBU-1', erased: false }, { number: 'IBU-2', erased: true }, undefined]);
    expect(await inTenant(OTHER_TENANT_ID, () => expired.find(kept))).toBeUndefined();
  });

  it('remembers what an erased ticket was in the help desk it came from', async () => {
    await ticket(1, { erasedAt: day('2027-01-01'), erasedImport: 'zendesk:7' });
    await ticket(2, { externalId: 'zendesk:8', importedFrom: 'ZENDESK' });
    expect(await Promise.all(['zendesk:7', 'zendesk:8', 'zendesk:9'].map((id) => expired.hasImport(id)))).toEqual([true, false, false]);
    expect(await inTenant(OTHER_TENANT_ID, () => expired.hasImport('zendesk:7'))).toBe(false);
  });

  it('finds what one was by its index, however many tickets there are', async () => {
    for (let n = 1; n <= 40; n += 1) await ticket(n, { externalId: `zendesk:${n}`, importedFrom: 'ZENDESK' });
    await ticket(41, { erasedAt: day('2027-01-01'), erasedImport: 'zendesk:41' });
    expect(await documentsRead(db, 'tickets', () => expired.hasImport('zendesk:41'))).toBeLessThanOrEqual(1);
    expect(await documentsRead(db, 'tickets', () => expired.hasImport('zendesk:7'))).toBe(0);
  });

  it('never reads again the ones erased, which are more every day', async () => {
    for (let n = 1; n <= 40; n += 1) await ticket(n, { erasedAt: day('2026-01-01') });
    await ticket(41);
    await ticket(42, { retentionStartsAt: day('2026-12-01') });
    const read = await documentsRead(db, 'tickets', () => expired.count(CUTS, []));
    expect(read).toBeLessThanOrEqual(4);
    for (let n = 43; n <= 80; n += 1) await ticket(n);
    expect(await documentsRead(db, 'tickets', () => expired.next(CUTS, [], 2))).toBeLessThanOrEqual(6); // nor every one that is due, to take a few
  });
});
