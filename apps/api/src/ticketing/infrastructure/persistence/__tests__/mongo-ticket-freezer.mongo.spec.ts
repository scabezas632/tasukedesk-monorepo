import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { MongoTicketFreezer } from '../mongo-ticket-freezer.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-a${String(n).padStart(11, '0')}`;
const [BEFORE, NOW] = [new Date('2027-01-09T12:00:00.000Z'), new Date('2027-03-10T15:00:00.000Z')];

/** ADR-0191 §5: the mark that each ticket of a frozen person carries. */
describe('MongoTicketFreezer', () => {
  let db: TestDatabase;
  let freezer: MongoTicketFreezer;

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    await model.init();
    freezer = new MongoTicketFreezer(scoped(model));
  });
  beforeEach(async () => {
    await db.connection.collection('tickets').deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const ticket = async (n: number, over: Record<string, unknown> = {}, tenant = TEST_TENANT_ID): Promise<string> => {
    const row: Record<string, unknown> = { tenantId: toBinary(tenant), _id: toBinary(idOf(n)), number: `IBU-${n}`, state: 'PRODUCT', statusCategory: 'CLOSED', erasedAt: null, version: 3 };
    await db.connection.collection('tickets').insertOne({ ...row, ...over });
    return idOf(n);
  };
  /** What a ticket says of its freeze, and its version. */
  const marks = async (...ids: readonly string[]): Promise<readonly (readonly [Date | null, boolean, number | undefined])[]> =>
    Promise.all(
      ids.map(async (id) => {
        const doc = await db.connection.collection<Pick<TicketDoc, '_id' | 'frozenAt' | 'freezesAtEnd' | 'version'>>('tickets').findOne({ _id: toBinary(id) });
        return [doc?.frozenAt ?? null, doc?.freezesAtEnd ?? false, doc?.version] as const;
      }),
    );
  const open = { statusCategory: 'OPEN' };
  const triage = { state: 'PENDING_TRIAGE', statusCategory: null };
  const discarded = { state: 'DISCARDED', statusCategory: null };

  it('freezes whatever state they are in, and raises the version so that whoever had read one before loses', async () => {
    const ids = [await ticket(1), await ticket(2, { ...open, freezesAtEnd: true }), await ticket(3, triage), await ticket(4, discarded)];
    const other = await ticket(5);
    await freezer.freeze(ids, NOW);
    expect(await marks(...ids, other)).toEqual([...ids.map(() => [NOW, false, 4]), [null, false, 3]]);
  });

  it('keeps the day of one that was frozen, and touches neither an erased one nor one of another organization', async () => {
    const ids = [await ticket(1, { frozenAt: BEFORE }), await ticket(2, { erasedAt: BEFORE }), await ticket(3, {}, OTHER_TENANT_ID)];
    await freezer.freeze(ids, NOW);
    expect(await marks(...ids)).toEqual([[BEFORE, false, 3], [null, false, 3], [null, false, 3]]);
  });

  it('lets an open one go on until it ends, one that was frozen included, and freezes the one that ended meanwhile', async () => {
    const ids = [await ticket(1, open), await ticket(2, { ...open, frozenAt: BEFORE }), await ticket(3, triage), await ticket(4, { statusCategory: 'SOLVED' }), await ticket(5, { ...discarded, frozenAt: BEFORE })];
    await freezer.goOn(ids, NOW);
    expect(await marks(...ids)).toEqual([[null, true, 4], [null, true, 4], [null, true, 4], [NOW, false, 4], [BEFORE, false, 3]]);
    await freezer.goOn(ids, NOW); // again: nothing changes
    expect((await marks(...ids)).map(([, , version]) => version)).toEqual([4, 4, 4, 4, 3]);
  });

  it('marks only the ones that carry no mark, as if they had been there', async () => {
    const ids = [await ticket(1, open), await ticket(2), await ticket(3, { ...open, frozenAt: BEFORE }), await ticket(4, { ...open, freezesAtEnd: true }), await ticket(5, { frozenAt: BEFORE }), await ticket(6, { erasedAt: BEFORE })];
    await freezer.freezeMissing(ids, NOW);
    expect(await marks(...ids)).toEqual([[null, true, 4], [NOW, false, 4], [BEFORE, false, 3], [null, true, 3], [BEFORE, false, 3], [null, false, 3]]);
  });

  it('takes every mark away', async () => {
    const ids = [await ticket(1, { frozenAt: BEFORE }), await ticket(2, { ...open, freezesAtEnd: true }), await ticket(3)];
    await freezer.unfreeze(ids);
    expect(await marks(...ids)).toEqual([[null, false, 4], [null, false, 4], [null, false, 3]]);
    expect(await db.connection.collection('tickets').countDocuments({ $or: [{ frozenAt: { $exists: true } }, { freezesAtEnd: { $exists: true } }] })).toBe(0);
  });

  it('asks nothing of the store without tickets', async () => {
    const open = await ticket(1);
    for (const asked of [freezer.freeze([], NOW), freezer.goOn([], NOW), freezer.freezeMissing([], NOW), freezer.unfreeze([])]) await asked;
    expect(await marks(open)).toEqual([[null, false, 3]]);
  });
});
