import { describe, expect, it } from 'vitest';
import type { TicketStatusMark } from '../ports/ticket-status-fact.store.js';
import { InMemoryTicketStatusFactStore } from '../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { ticketStatusFactStoreContract } from '../ports/ticket-status-fact.store.contract.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000c2';
const ORIGIN_TICKET = '00000000-0000-7000-8000-0000000000c3';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const STATUS_A = '00000000-0000-7000-8000-0000000000b1';
const STATUS_CLOSED = '00000000-0000-7000-8000-0000000000b2';
const at = (hours: number): Date => new Date(new Date('2026-10-01T00:00:00.000Z').getTime() + hours * 3_600_000);

const status = (version: number, hours: number, statusCategory: StatusCategory = StatusCategory.OPEN, productId = PRODUCT): TicketStatusMark => ({
  version,
  at: at(hours),
  kind: 'STATUS',
  productId,
  statusId: statusCategory === StatusCategory.CLOSED ? STATUS_CLOSED : STATUS_A,
  statusCategory,
  final: false,
});
const discarded = (version: number, hours: number): TicketStatusMark => ({ version, at: at(hours), kind: 'DISCARDED', productId: null, statusId: null, statusCategory: null, final: false });

const collect = async <T>(source: AsyncIterable<T>): Promise<T[]> => {
  const items: T[] = [];
  for await (const item of source) items.push(item);
  return items;
};

describe('InMemoryTicketStatusFactStore (the fake of TicketStatusFactStore)', () => {
  it('keeps a mark once per version whatever order and how many times it arrives, sorted by version', async () => {
    const store = new InMemoryTicketStatusFactStore();
    await store.recordMark(TICKET, status(2, 12, StatusCategory.CLOSED));
    await store.recordMark(TICKET, status(1, 10));
    await store.recordMark(TICKET, status(1, 99));
    await store.recordMark(TICKET, status(2, 12, StatusCategory.CLOSED));
    const fact = (await store.factOf(TICKET)).unwrap();
    expect(fact.marks.map((mark) => [mark.version, mark.at])).toEqual([
      [1, at(10)],
      [2, at(12)],
    ]);
  });

  it('derives the product and the measured instants from the marks, as the Mongo store does', async () => {
    const store = new InMemoryTicketStatusFactStore();
    await store.recordMark(TICKET, status(1, 10));
    expect((await store.factOf(TICKET)).unwrap()).toMatchObject({ productId: PRODUCT, measuredFrom: at(10), measuredUntil: null });
    await store.recordMark(TICKET, discarded(2, 14));
    expect((await store.factOf(TICKET)).unwrap()).toMatchObject({ productId: PRODUCT, measuredFrom: at(10), measuredUntil: at(14) });
  });

  it('answers None for a ticket that was never projected', async () => {
    expect((await new InMemoryTicketStatusFactStore().factOf(TICKET)).isNone()).toBe(true);
  });

  it('keeps the origin of the first call that carries one', async () => {
    const store = new InMemoryTicketStatusFactStore();
    await store.recordMark(TICKET, status(1, 10), { ticketId: ORIGIN_TICKET });
    await store.recordMark(TICKET, status(2, 11), { ticketId: OTHER_TICKET });
    await store.recordMark(OTHER_TICKET, status(1, 10), null);
    expect((await store.factOf(TICKET)).unwrap().origin).toEqual({ ticketId: ORIGIN_TICKET });
    expect((await store.factOf(OTHER_TICKET)).unwrap().origin).toBeNull();
  });

  describe('an imported ticket is excluded for good', () => {
    it('drops the marks it had and ignores the ones that arrive after', async () => {
      const store = new InMemoryTicketStatusFactStore();
      await store.recordMark(TICKET, status(1, 10));
      await store.markImported(TICKET);
      await store.recordMark(TICKET, status(2, 12));
      expect((await store.factOf(TICKET)).unwrap()).toMatchObject({ excluded: true, marks: [], measuredFrom: null, measuredUntil: null });
    });

    it('excludes a ticket whose import is the first event it sees', async () => {
      const store = new InMemoryTicketStatusFactStore();
      await store.markImported(TICKET);
      await store.recordMark(TICKET, status(1, 10));
      expect((await store.factOf(TICKET)).unwrap()).toMatchObject({ excluded: true, marks: [] });
    });
  });

  describe('streamMeasuredBetween', () => {
    const seeded = async () => {
      const store = new InMemoryTicketStatusFactStore();
      await store.recordMark(TICKET, status(1, 10)); // measured from 10, still running
      await store.recordMark(OTHER_TICKET, status(1, 0));
      await store.recordMark(OTHER_TICKET, status(2, 5, StatusCategory.CLOSED)); // measured 0..5
      return store;
    };

    it('answers the product tickets whose measured time may overlap the period, with only what the report reads', async () => {
      const store = await seeded();
      const facts = await collect(store.streamMeasuredBetween(PRODUCT, at(8), at(20), 10));
      expect(facts.map((fact) => fact.ticketId)).toEqual([TICKET]);
      expect(facts[0]).toEqual({ ticketId: TICKET, productId: PRODUCT, marks: [status(1, 10)] });
      expect((await collect(store.streamMeasuredBetween(PRODUCT, at(3), at(20), 10))).map((fact) => fact.ticketId)).toEqual([TICKET, OTHER_TICKET].sort());
    });

    it('leaves out a ticket first measured at the end of the period, one that ended at the start, other products and excluded tickets', async () => {
      const store = await seeded();
      await store.recordMark(ORIGIN_TICKET, status(1, 3, StatusCategory.OPEN, OTHER_PRODUCT));
      expect(await collect(store.streamMeasuredBetween(PRODUCT, at(0), at(10), 10))).toHaveLength(1);
      expect(await collect(store.streamMeasuredBetween(PRODUCT, at(5), at(20), 10))).toHaveLength(2);
      expect(await collect(store.streamMeasuredBetween(PRODUCT, at(6), at(9), 10))).toEqual([]);
      await store.markImported(TICKET);
      expect((await collect(store.streamMeasuredBetween(PRODUCT, at(0), at(100), 10))).map((fact) => fact.ticketId)).toEqual([OTHER_TICKET]);
    });

    it('yields at most the limit it was given and nothing for a product that is not an id', async () => {
      const store = await seeded();
      expect(await collect(store.streamMeasuredBetween(PRODUCT, at(0), at(100), 1))).toHaveLength(1);
      expect(await collect(store.streamMeasuredBetween('not-an-id', at(0), at(100), 10))).toEqual([]);
    });
  });
});

describe('InMemoryTicketStatusFactStore', () =>
  ticketStatusFactStoreContract(() => {
    let store = new InMemoryTicketStatusFactStore();
    return Promise.resolve({
      get store() { return store; },
      reset: () => {
        store = new InMemoryTicketStatusFactStore();
        return Promise.resolve();
      },
    });
  }));
