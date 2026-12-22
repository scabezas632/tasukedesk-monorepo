import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../test/support/tenant.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ReportEntryFilter } from './report-entry-filter.js';
import type { TicketStatusFactStore, TicketStatusMark } from './ticket-status-fact.store.js';

const hex = (n: number): string => n.toString(16).padStart(2, '0');
export const statusFactTicket = (n: number): string => `00000000-0000-7000-8000-0000000006${hex(n)}`;
export const STATUS_FACT_PRODUCT = '00000000-0000-7000-8000-0000000007a1';
export const STATUS_FACT_OTHER_PRODUCT = '00000000-0000-7000-8000-0000000007a2';
const STATUS_A = '00000000-0000-7000-8000-0000000007b1';
const STATUS_B = '00000000-0000-7000-8000-0000000007b2';
const STATUS_CLOSED = '00000000-0000-7000-8000-0000000007b3';
const ORIGIN_TICKET = '00000000-0000-7000-8000-0000000007c1';
const OTHER_ORIGIN_TICKET = '00000000-0000-7000-8000-0000000007c2';
const GROUP = '00000000-0000-7000-8000-0000000007d1';
const OTHER_GROUP = '00000000-0000-7000-8000-0000000007d2';
const ALIAS = '00000000-0000-7000-8000-0000000007d3';
const OTHER_ALIAS = '00000000-0000-7000-8000-0000000007d4';
const BASE = new Date('2026-10-20T10:00:00.000Z');
export const statusFactAt = (hours: number): Date => new Date(BASE.getTime() + hours * 3_600_000);

/** A `STATUS` mark in the category given: `CLOSED` gets the closed status, any other the open one. */
export const statusMark = (version: number, hours: number, statusCategory: StatusCategory | null = StatusCategory.OPEN, productId = STATUS_FACT_PRODUCT): TicketStatusMark => ({
  version,
  at: statusFactAt(hours),
  kind: 'STATUS',
  productId,
  statusId: statusCategory === StatusCategory.CLOSED ? STATUS_CLOSED : STATUS_A,
  statusCategory,
  final: false,
});
export const otherStatusMark = (version: number, hours: number): TicketStatusMark => ({ ...statusMark(version, hours), statusId: STATUS_B, statusCategory: StatusCategory.WAITING_CUSTOMER });
export const triageMark = (version: number, hours: number): TicketStatusMark => ({ version, at: statusFactAt(hours), kind: 'TRIAGE', productId: null, statusId: null, statusCategory: null, final: false });
export const discardMark = (version: number, hours: number, final = false): TicketStatusMark => ({ version, at: statusFactAt(hours), kind: 'DISCARDED', productId: null, statusId: null, statusCategory: null, final });

const collect = async <T>(source: AsyncIterable<T>): Promise<T[]> => {
  const items: T[] = [];
  for await (const item of source) items.push(item);
  return items;
};

/**
 * The same suite for the in-memory store and the Mongo one (tdd-workflow): what the projection handler, the ticket view and the report rely on. Marks are kept once
 * per version in any arrival order, the two derived instants always follow the marks, an imported ticket stays excluded, and each tenant reads only its own rows.
 */
export function ticketStatusFactStoreContract(make: () => Promise<{ readonly store: TicketStatusFactStore; readonly reset: () => Promise<void> }>): void {
  let store: TicketStatusFactStore;
  const factOf = async (n: number) => (await store.factOf(statusFactTicket(n))).unwrap();
  const measured = async (from: number, to: number, limit = 100, productId = STATUS_FACT_PRODUCT, filter: ReportEntryFilter = {}) =>
    collect(store.streamMeasuredBetween(productId, statusFactAt(from), statusFactAt(to), limit, filter));
  const idsMeasured = async (from: number, to: number) => (await measured(from, to)).map((fact) => fact.ticketId).sort();

  beforeEach(async () => {
    const made = await make();
    await made.reset();
    store = made.store;
  });

  it('answers None for a ticket nothing was projected for', async () => {
    expect((await store.factOf(statusFactTicket(1))).isNone()).toBe(true);
  });

  it('keeps a mark once per version, in version order, whatever order and how many times it arrives', async () => {
    await store.recordMark(statusFactTicket(1), statusMark(3, 12, StatusCategory.CLOSED));
    await store.recordMark(statusFactTicket(1), statusMark(1, 10));
    await store.recordMark(statusFactTicket(1), statusMark(1, 99)); // the same version again, with other data: no second mark, the first one stays
    await store.recordMark(statusFactTicket(1), otherStatusMark(2, 11));
    await store.recordMark(statusFactTicket(1), statusMark(3, 12, StatusCategory.CLOSED));
    expect((await factOf(1)).marks).toEqual([statusMark(1, 10), otherStatusMark(2, 11), statusMark(3, 12, StatusCategory.CLOSED)]);
  });

  it('stores a ticket with its id, its product and no origin when none was given', async () => {
    await store.recordMark(statusFactTicket(1), statusMark(1, 10));
    expect(await factOf(1)).toEqual({ ticketId: statusFactTicket(1), productId: STATUS_FACT_PRODUCT, excluded: false, origin: null, groupId: null, aliasId: null, marks: [statusMark(1, 10)], measuredFrom: statusFactAt(10), measuredUntil: null });
  });

  it('keeps the origin of the first call that carries one', async () => {
    await store.recordMark(statusFactTicket(1), statusMark(2, 11)); // no origin yet
    await store.recordMark(statusFactTicket(1), statusMark(1, 10), { ticketId: ORIGIN_TICKET });
    await store.recordMark(statusFactTicket(1), statusMark(3, 12), { ticketId: OTHER_ORIGIN_TICKET });
    await store.recordMark(statusFactTicket(2), statusMark(1, 10), null);
    expect((await factOf(1)).origin).toEqual({ ticketId: ORIGIN_TICKET });
    expect((await factOf(2)).origin).toBeNull();
  });

  it('derives the product from the latest mark that has one, and measures from the first product status', async () => {
    await store.recordMark(statusFactTicket(1), triageMark(1, 10));
    expect(await factOf(1)).toMatchObject({ productId: null, measuredFrom: null, measuredUntil: null });
    await store.recordMark(statusFactTicket(1), statusMark(2, 12));
    expect(await factOf(1)).toMatchObject({ productId: STATUS_FACT_PRODUCT, measuredFrom: statusFactAt(12), measuredUntil: null });
    await store.recordMark(statusFactTicket(1), statusMark(3, 13, StatusCategory.WAITING_CUSTOMER, STATUS_FACT_OTHER_PRODUCT));
    expect(await factOf(1)).toMatchObject({ productId: STATUS_FACT_OTHER_PRODUCT, measuredFrom: statusFactAt(12) });
  });

  it('measures from a first status that arrives after the later ones', async () => {
    await store.recordMark(statusFactTicket(1), otherStatusMark(2, 12));
    expect(await factOf(1)).toMatchObject({ measuredFrom: statusFactAt(12) });
    await store.recordMark(statusFactTicket(1), statusMark(1, 10));
    expect(await factOf(1)).toMatchObject({ measuredFrom: statusFactAt(10), measuredUntil: null });
  });

  it('ends the measured time at a CLOSED status or a discard, and measures again after a reopen or a restore', async () => {
    await store.recordMark(statusFactTicket(1), statusMark(1, 10));
    await store.recordMark(statusFactTicket(1), statusMark(2, 14, StatusCategory.CLOSED));
    expect(await factOf(1)).toMatchObject({ measuredFrom: statusFactAt(10), measuredUntil: statusFactAt(14) });
    await store.recordMark(statusFactTicket(1), statusMark(3, 16)); // reopened
    expect(await factOf(1)).toMatchObject({ measuredUntil: null });
    await store.recordMark(statusFactTicket(1), discardMark(4, 18));
    expect(await factOf(1)).toMatchObject({ measuredUntil: statusFactAt(18) });
    await store.recordMark(statusFactTicket(1), statusMark(5, 20)); // restored
    expect(await factOf(1)).toMatchObject({ measuredFrom: statusFactAt(10), measuredUntil: null });
  });

  it('ignores every mark after a MOVED discard, which no restore ends', async () => {
    await store.recordMark(statusFactTicket(1), statusMark(1, 10));
    await store.recordMark(statusFactTicket(1), statusMark(3, 20)); // arrives before the discard it follows
    await store.recordMark(statusFactTicket(1), discardMark(2, 14, true));
    expect(await factOf(1)).toMatchObject({ measuredFrom: statusFactAt(10), measuredUntil: statusFactAt(14) });
    await store.recordMark(statusFactTicket(1), statusMark(4, 22));
    expect(await factOf(1)).toMatchObject({ measuredUntil: statusFactAt(14) });
  });

  describe('an imported ticket is excluded for good', () => {
    it('drops the marks it had and ignores the ones that arrive after', async () => {
      await store.recordMark(statusFactTicket(1), statusMark(1, 10), { ticketId: ORIGIN_TICKET });
      await store.markImported(statusFactTicket(1));
      await store.recordMark(statusFactTicket(1), statusMark(2, 12));
      expect(await factOf(1)).toMatchObject({ excluded: true, marks: [], productId: null, measuredFrom: null, measuredUntil: null });
    });

    it('excludes a ticket whose import is the first event it sees, and stays excluded when imported twice', async () => {
      await store.markImported(statusFactTicket(1));
      await store.recordMark(statusFactTicket(1), statusMark(1, 10));
      await store.markImported(statusFactTicket(1));
      expect(await factOf(1)).toMatchObject({ excluded: true, marks: [] });
    });
  });

  describe('streamActiveBetween', () => {
    const active = async (from: number, to: number, limit = 100, productId = STATUS_FACT_PRODUCT) =>
      (await collect(store.streamActiveBetween(productId, statusFactAt(from), statusFactAt(to), limit))).map((fact) => fact.ticketId).sort();
    const marks = async (n: number, ...recorded: TicketStatusMark[]) => {
      for (const mark of recorded) await store.recordMark(statusFactTicket(n), mark);
    };
    const { OPEN, SOLVED, CLOSED } = StatusCategory;

    it('leaves out the tickets resolved before the period that stayed so until it ended, whatever came later', async () => {
      await marks(1, statusMark(1, 1, OPEN), statusMark(2, 2, SOLVED)); // never closed: it rests for good
      await marks(2, statusMark(1, 1, OPEN), statusMark(2, 2, SOLVED), statusMark(3, 40, CLOSED));
      await marks(3, statusMark(1, 1, OPEN), statusMark(2, 2, SOLVED), statusMark(3, 40, OPEN));
      expect(await active(10, 34)).toEqual([]);
    });

    it('keeps the ones open at some moment of the period, resolved in it or changed in it', async () => {
      await marks(1, statusMark(1, 1, OPEN));
      await marks(2, statusMark(1, 1, OPEN), statusMark(2, 10, SOLVED));
      await marks(3, statusMark(1, 1, OPEN), statusMark(2, 2, SOLVED), statusMark(3, 12, OPEN));
      await marks(4, statusMark(1, 1, OPEN), statusMark(2, 2, SOLVED), statusMark(3, 12, CLOSED));
      await marks(5, statusMark(1, 33, OPEN));
      await marks(6, statusMark(1, 34, OPEN)); // after it
      expect(await active(10, 34)).toEqual([1, 2, 3, 4, 5].map(statusFactTicket));
    });

    it('answers at most the limit, with the marks, and nothing for another product or an id that is not one', async () => {
      await marks(1, statusMark(1, 1, OPEN));
      await marks(2, statusMark(1, 2, OPEN));
      expect(await active(0, 10, 1)).toHaveLength(1);
      expect((await collect(store.streamActiveBetween(STATUS_FACT_PRODUCT, statusFactAt(0), statusFactAt(10), 5)))[0]?.marks).toHaveLength(1);
      expect(await active(0, 10, 5, 'not-an-id')).toEqual([]);
    });
  });

  describe('streamMeasuredBetween', () => {
    const seed = async (): Promise<void> => {
      await store.recordMark(statusFactTicket(1), statusMark(1, 10)); // measured from 10, still running
      await store.recordMark(statusFactTicket(2), statusMark(1, 0));
      await store.recordMark(statusFactTicket(2), statusMark(2, 5, StatusCategory.CLOSED)); // measured 0..5
    };

    it('answers the tickets whose measured time may overlap [from, to) with only the ticket, its product and its marks', async () => {
      await seed();
      expect(await measured(8, 20)).toEqual([{ ticketId: statusFactTicket(1), productId: STATUS_FACT_PRODUCT, marks: [statusMark(1, 10)] }]);
      expect(await idsMeasured(3, 20)).toEqual([statusFactTicket(1), statusFactTicket(2)]);
    });

    it('leaves out a ticket first measured at `to`, still lists one that ended exactly at `from`, and skips one that ended before it', async () => {
      await seed();
      expect(await idsMeasured(0, 10)).toEqual([statusFactTicket(2)]);
      expect(await idsMeasured(5, 20)).toEqual([statusFactTicket(1), statusFactTicket(2)]);
      expect(await idsMeasured(6, 9)).toEqual([]);
    });

    it('never lists another product, a triage ticket, an excluded ticket or a product that is not an id', async () => {
      await seed();
      await store.recordMark(statusFactTicket(3), statusMark(1, 3, StatusCategory.OPEN, STATUS_FACT_OTHER_PRODUCT));
      await store.recordMark(statusFactTicket(4), triageMark(1, 3));
      await store.recordMark(statusFactTicket(5), statusMark(1, 3));
      await store.markImported(statusFactTicket(5));
      expect(await idsMeasured(0, 100)).toEqual([statusFactTicket(1), statusFactTicket(2)]);
      expect((await measured(0, 100, 10, STATUS_FACT_OTHER_PRODUCT)).map((fact) => fact.ticketId)).toEqual([statusFactTicket(3)]);
      expect(await measured(0, 100, 10, 'not-an-id')).toEqual([]);
    });

    it('lists a ticket again once a reopen removes its end, and drops it once an import excludes it', async () => {
      await seed();
      expect(await idsMeasured(20, 30)).toEqual([statusFactTicket(1)]);
      await store.recordMark(statusFactTicket(2), statusMark(3, 8)); // reopened
      expect(await idsMeasured(20, 30)).toEqual([statusFactTicket(1), statusFactTicket(2)]);
      await store.markImported(statusFactTicket(2));
      expect(await idsMeasured(20, 30)).toEqual([statusFactTicket(1)]);
    });

    it('yields at most the limit it was given', async () => {
      await seed();
      expect(await measured(0, 100, 1)).toHaveLength(1);
      expect(await measured(0, 100, 2)).toHaveLength(2);
      expect(await measured(0, 100, 3)).toHaveLength(2);
    });
  });

  describe('the group and the alias the ticket entered through (ADR-0116 §15)', () => {
    it('keeps them in any order with the marks, and the first entry recorded wins', async () => {
      await store.recordEntry(statusFactTicket(1), { groupId: GROUP, aliasId: ALIAS });
      await store.recordMark(statusFactTicket(1), statusMark(1, 10));
      await store.recordEntry(statusFactTicket(1), { groupId: OTHER_GROUP, aliasId: OTHER_ALIAS });
      await store.recordMark(statusFactTicket(2), statusMark(1, 10));
      await store.recordEntry(statusFactTicket(2), { groupId: GROUP, aliasId: OTHER_ALIAS });
      expect(await factOf(1)).toMatchObject({ groupId: GROUP, aliasId: ALIAS, marks: [statusMark(1, 10)] });
      expect(await factOf(2)).toMatchObject({ groupId: GROUP, aliasId: OTHER_ALIAS, measuredFrom: statusFactAt(10) });
    });

    it('lists only the tickets of the group, of the alias, or of both together', async () => {
      await store.recordEntry(statusFactTicket(1), { groupId: GROUP, aliasId: ALIAS });
      await store.recordMark(statusFactTicket(1), statusMark(1, 10));
      await store.recordEntry(statusFactTicket(2), { groupId: GROUP, aliasId: OTHER_ALIAS });
      await store.recordMark(statusFactTicket(2), statusMark(1, 10));
      await store.recordEntry(statusFactTicket(3), { groupId: OTHER_GROUP, aliasId: OTHER_ALIAS });
      await store.recordMark(statusFactTicket(3), statusMark(1, 10));
      await store.recordMark(statusFactTicket(4), statusMark(1, 10));
      const ids = async (filter: ReportEntryFilter) => (await measured(0, 100, 100, STATUS_FACT_PRODUCT, filter)).map((fact) => fact.ticketId).sort();
      expect(await ids({})).toHaveLength(4);
      expect(await ids({ groupId: GROUP })).toEqual([statusFactTicket(1), statusFactTicket(2)]);
      expect(await ids({ aliasId: OTHER_ALIAS })).toEqual([statusFactTicket(2), statusFactTicket(3)]);
      expect(await ids({ groupId: OTHER_GROUP, aliasId: OTHER_ALIAS })).toEqual([statusFactTicket(3)]);
      expect(await ids({ groupId: OTHER_GROUP, aliasId: ALIAS })).toEqual([]);
      expect(await ids({ groupId: GROUP.toUpperCase() })).toEqual([statusFactTicket(1), statusFactTicket(2)]);
      expect(await ids({ aliasId: 'not-an-id' })).toEqual([]);
    });

    it('applies the limit to the tickets of the filter', async () => {
      for (const n of [1, 2, 3]) await store.recordMark(statusFactTicket(n), statusMark(1, 10));
      await store.recordEntry(statusFactTicket(3), { groupId: GROUP, aliasId: ALIAS });
      expect((await measured(0, 100, 1, STATUS_FACT_PRODUCT, { groupId: GROUP })).map((fact) => fact.ticketId)).toEqual([statusFactTicket(3)]);
    });
  });

  it('keeps each tenant to its own tickets', async () => {
    await inTenant(OTHER_TENANT_ID, () => store.recordMark(statusFactTicket(1), statusMark(1, 10)));
    expect((await store.factOf(statusFactTicket(1))).isNone()).toBe(true);
    expect(await measured(0, 100)).toEqual([]);
    expect((await inTenant(OTHER_TENANT_ID, () => store.factOf(statusFactTicket(1)))).unwrap().marks).toEqual([statusMark(1, 10)]);
    expect(await inTenant(OTHER_TENANT_ID, () => idsMeasured(0, 100))).toEqual([statusFactTicket(1)]);
  });
}
