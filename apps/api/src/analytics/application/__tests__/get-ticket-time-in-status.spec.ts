import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryTicketStatusFactStore } from '../../../../test/in-memory/in-memory-ticket-status-fact.store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { GetTicketTimeInStatus } from '../get-ticket-time-in-status.js';
import type { ProductCalendarReader } from '../ports/product-calendar.reader.js';
import type { ProductNameReader } from '../ports/product-name.reader.js';
import type { StatusNamesLookup } from '../ports/status-names.lookup.js';
import type { TicketStatusMark, TicketStatusMarkKind } from '../ports/ticket-status-fact.store.js';
import type { ReadableTicket, TicketSummary, TicketTimeInStatusAccess } from '../ports/ticket-time-in-status.access.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const ORIGIN = '00000000-0000-7000-8000-0000000000a2';
const GRAND_ORIGIN = '00000000-0000-7000-8000-0000000000a3';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const ORIGIN_PRODUCT = '00000000-0000-7000-8000-0000000000b2';
const A = '00000000-0000-7000-8000-0000000000c1';
const B = '00000000-0000-7000-8000-0000000000c2';
const CLOSED = '00000000-0000-7000-8000-0000000000c3';
const ORIGIN_STATUS = '00000000-0000-7000-8000-0000000000c4';
const ORIGIN_ARCHIVED = '00000000-0000-7000-8000-0000000000c5';
const UNNAMED = '00000000-0000-7000-8000-0000000000c6';

// 2026-11-16 is a Monday: Monday to Friday 09:00-18:00 UTC are business hours.
const at = (day: number, hour: number): Date => new Date(Date.UTC(2026, 10, day, hour));
const HOUR = 3600;

const calendar = (open: string, close: string): BusinessCalendar =>
  BusinessCalendar.create({
    timeZone: 'UTC',
    weeklySchedule: Object.fromEntries(['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((day) => [day, [{ start: open, end: close }]])),
  }).unwrap();

const mark = (version: number, when: Date, kind: TicketStatusMarkKind, productId: string | null, statusId: string | null, category: StatusCategory | null, final = false): TicketStatusMark => ({
  version,
  at: when,
  kind,
  productId,
  statusId,
  statusCategory: category,
  final,
});
const status = (version: number, when: Date, statusId: string, category: StatusCategory, productId = PRODUCT): TicketStatusMark => mark(version, when, 'STATUS', productId, statusId, category);
const triage = (version: number, when: Date): TicketStatusMark => mark(version, when, 'TRIAGE', null, null, null);
const discarded = (version: number, when: Date, final = false): TicketStatusMark => mark(version, when, 'DISCARDED', null, null, null, final);

const agent = (): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] });

class FakeAccess implements TicketTimeInStatusAccess {
  readonly readableIds = new Set<string>();
  readonly summaries = new Map<string, TicketSummary>();
  readonly readableCalls: string[] = [];
  readonly summaryCalls: string[] = [];

  readable(_actor: ActorRef, ticketId: string): Promise<Option<ReadableTicket>> {
    this.readableCalls.push(ticketId);
    return Promise.resolve(this.readableIds.has(ticketId) ? Some({ ticketId, productId: PRODUCT }) : None);
  }

  summaryOf(ticketId: string): Promise<Option<TicketSummary>> {
    this.summaryCalls.push(ticketId);
    const summary = this.summaries.get(ticketId);
    return Promise.resolve(summary === undefined ? None : Some(summary));
  }
}

describe('GetTicketTimeInStatus: the time a ticket spent in each status (ADR-0114)', () => {
  const NOW = at(16, 16);
  let facts: InMemoryTicketStatusFactStore;
  let access: FakeAccess;
  let calendars: Map<string, BusinessCalendar>;
  let names: Map<string, Map<string, string>>;
  let productNames: Map<string, string>;
  let view: GetTicketTimeInStatus;

  const read = (ticketId = TICKET) => view.execute({ actor: agent(), ticketId });
  const record = async (ticketId: string, marks: readonly TicketStatusMark[], origin: string | null = null) => {
    for (const next of marks) await facts.recordMark(ticketId, next, origin === null ? null : { ticketId: origin });
  };

  beforeEach(() => {
    facts = new InMemoryTicketStatusFactStore();
    access = new FakeAccess();
    access.readableIds.add(TICKET);
    calendars = new Map([[PRODUCT, calendar('09:00', '18:00')], [ORIGIN_PRODUCT, calendar('09:00', '18:00')]]);
    names = new Map([
      [PRODUCT, new Map([[A, 'Triaged'], [B, 'In review'], [CLOSED, 'Closed']])],
      [ORIGIN_PRODUCT, new Map([[ORIGIN_STATUS, 'Working'], [ORIGIN_ARCHIVED, 'Old queue (archived)']])],
    ]);
    productNames = new Map([[ORIGIN_PRODUCT, 'Onboarding']]);
    const statusNames: StatusNamesLookup = { namesOf: (productId) => Promise.resolve(names.get(productId) ?? new Map()) };
    const calendarReader: ProductCalendarReader = { calendarOf: (productId) => Promise.resolve(calendars.has(productId) ? Some(calendars.get(productId) as BusinessCalendar) : None) };
    const productNameReader: ProductNameReader = { namesOf: (ids) => Promise.resolve(new Map(ids.flatMap((id) => (productNames.has(id) ? [[id, productNames.get(id) as string] as const] : [])))) };
    view = new GetTicketTimeInStatus(facts, access, statusNames, calendarReader, productNameReader, new FakeClock(NOW));
  });

  describe('access follows the ticket read rule (ADR-0063)', () => {
    it('answers not found for a ticket the actor may not read, and an unknown one, with the same error as reading the ticket', async () => {
      await record(TICKET, [status(1, at(16, 10), A, StatusCategory.OPEN)]);
      expectErr(await read('00000000-0000-7000-8000-0000000000ff'), TicketNotFoundError);
      access.readableIds.clear();
      expectErr(await read(), TicketNotFoundError);
    });

    it('asks the access port with the canonical id', async () => {
      await read(TICKET.toUpperCase());
      expect(access.readableCalls).toEqual([TICKET]);
    });

    it('exposes no origin section when the destination is not readable', async () => {
      access.readableIds.clear();
      await record(TICKET, [status(1, at(16, 10), A, StatusCategory.OPEN)], ORIGIN);
      expectErr(await read(), TicketNotFoundError);
      expect(access.summaryCalls).toEqual([]);
    });
  });

  describe('measurement states', () => {
    it('is PENDING, with no intervals, when the projection has not seen the ticket yet', async () => {
      expect(expectOk(await read())).toEqual({ ticketId: TICKET, measurement: 'PENDING', intervals: [], totals: [], origin: null });
    });

    it('is IMPORTED, with no intervals and no totals, for an imported ticket (decision 7)', async () => {
      await facts.markImported(TICKET);
      expect(expectOk(await read())).toEqual({ ticketId: TICKET, measurement: 'IMPORTED', intervals: [], totals: [], origin: null });
    });
  });

  describe('time per status and ordered intervals', () => {
    it('adds the intervals of a status that was visited twice and keeps them in version order, the last one open up to now', async () => {
      await record(TICKET, [
        status(1, at(16, 10), A, StatusCategory.OPEN),
        status(2, at(16, 11), B, StatusCategory.ON_HOLD),
        status(3, at(16, 13), A, StatusCategory.OPEN),
      ]);
      const result = expectOk(await read());
      expect(result.measurement).toBe('MEASURED');
      expect(result.intervals.map((interval) => [interval.statusId, interval.statusName, interval.seconds, interval.exitedAt])).toEqual([
        [A, 'Triaged', HOUR, at(16, 11).toISOString()],
        [B, 'In review', 2 * HOUR, at(16, 13).toISOString()],
        [A, 'Triaged', 3 * HOUR, null],
      ]);
      expect(result.totals).toEqual([
        { statusId: A, statusName: 'Triaged', statusCategory: StatusCategory.OPEN, seconds: 4 * HOUR, businessSeconds: 4 * HOUR },
        { statusId: B, statusName: 'In review', statusCategory: StatusCategory.ON_HOLD, seconds: 2 * HOUR, businessSeconds: 2 * HOUR },
      ]);
      expect(result.intervals.every((interval) => interval.kind === 'STATUS')).toBe(true);
    });

    it('shows an archived status by its name and a status without a name as null', async () => {
      await record(TICKET, [status(1, at(16, 10), UNNAMED, StatusCategory.OPEN), status(2, at(16, 11), A, StatusCategory.OPEN)]);
      const result = expectOk(await read());
      expect(result.intervals[0]).toMatchObject({ statusId: UNNAMED, statusName: null });
      expect(result.totals[0]).toMatchObject({ statusId: UNNAMED, statusName: null });
    });

    it('shows triage and discard as system intervals with no status or category and keeps them out of the totals (decision 5)', async () => {
      await record(TICKET, [triage(1, at(16, 9)), status(2, at(16, 10), A, StatusCategory.OPEN), discarded(3, at(16, 11)), status(4, at(16, 12), B, StatusCategory.OPEN)]);
      const result = expectOk(await read());
      expect(result.intervals.map((interval) => [interval.kind, interval.statusId, interval.statusName, interval.statusCategory])).toEqual([
        ['TRIAGE', null, null, null],
        ['STATUS', A, 'Triaged', StatusCategory.OPEN],
        ['DISCARDED', null, null, null],
        ['STATUS', B, 'In review', StatusCategory.OPEN],
      ]);
      expect(result.intervals[0]).toMatchObject({ seconds: HOUR, businessSeconds: null });
      expect(result.totals.map((total) => total.statusId)).toEqual([A, B]);
    });

    it('shows a reopening out of a SOLVED status as an ordinary interval', async () => {
      await record(TICKET, [status(1, at(16, 9), A, StatusCategory.SOLVED), status(2, at(16, 11), B, StatusCategory.OPEN)]);
      const result = expectOk(await read());
      expect(result.intervals.map((interval) => interval.statusId)).toEqual([A, B]);
      expect(result.totals.map((total) => total.statusId)).toEqual([A, B]);
    });

    it('ends the measurement at CLOSED: the interval is listed with no duration and is absent from the totals (decision 11)', async () => {
      await record(TICKET, [status(1, at(16, 10), A, StatusCategory.OPEN), status(2, at(16, 12), CLOSED, StatusCategory.CLOSED)]);
      const result = expectOk(await read());
      expect(result.intervals[1]).toEqual({
        kind: 'STATUS',
        statusId: CLOSED,
        statusName: 'Closed',
        statusCategory: StatusCategory.CLOSED,
        enteredAt: at(16, 12).toISOString(),
        exitedAt: null,
        seconds: null,
        businessSeconds: null,
      });
      expect(result.totals).toEqual([{ statusId: A, statusName: 'Triaged', statusCategory: StatusCategory.OPEN, seconds: 2 * HOUR, businessSeconds: 2 * HOUR }]);
    });

    it('resumes after a reopen out of CLOSED: the CLOSED interval has its exit and no duration, the new status counts', async () => {
      await record(TICKET, [
        status(1, at(16, 8), A, StatusCategory.OPEN),
        status(2, at(16, 10), CLOSED, StatusCategory.CLOSED),
        status(3, at(16, 15), B, StatusCategory.OPEN),
      ]);
      const result = expectOk(await read());
      expect(result.intervals[1]).toMatchObject({ statusId: CLOSED, exitedAt: at(16, 15).toISOString(), seconds: null, businessSeconds: null });
      expect(result.totals.map((total) => [total.statusId, total.seconds])).toEqual([[A, 2 * HOUR], [B, HOUR]]);
    });
  });

  describe('wall-clock and business hours at read time (decision 13)', () => {
    it('counts only the open hours of the product calendar as business time, and the stored instants as wall-clock', async () => {
      // Friday 17:00 to Monday 10:00: 65 h on the clock, one open hour on Friday and one on Monday.
      await record(TICKET, [status(1, at(13, 17), A, StatusCategory.OPEN), status(2, at(16, 10), B, StatusCategory.OPEN)]);
      const first = expectOk(await read()).intervals[0];
      expect(first).toMatchObject({ seconds: 65 * HOUR, businessSeconds: 2 * HOUR });
    });

    it('changes business hours and never wall-clock when the calendar changes', async () => {
      await record(TICKET, [status(1, at(16, 7), A, StatusCategory.OPEN), status(2, at(16, 12), B, StatusCategory.OPEN)]);
      const before = expectOk(await read());
      calendars.set(PRODUCT, calendar('06:00', '20:00'));
      const after = expectOk(await read());
      expect(before.intervals[0]).toMatchObject({ seconds: 5 * HOUR, businessSeconds: 3 * HOUR });
      expect(after.intervals[0]).toMatchObject({ seconds: 5 * HOUR, businessSeconds: 5 * HOUR });
      expect(after.totals[0]).toMatchObject({ seconds: 5 * HOUR, businessSeconds: 5 * HOUR });
    });

    it('measures an open interval up to now with the clock', async () => {
      await record(TICKET, [status(1, at(16, 12), A, StatusCategory.OPEN)]);
      expect(expectOk(await read()).intervals[0]).toMatchObject({ exitedAt: null, seconds: 4 * HOUR, businessSeconds: 4 * HOUR });
    });
  });

  describe('moved ticket: the origin section (decisions 9 and 14)', () => {
    beforeEach(async () => {
      access.summaries.set(ORIGIN, { number: 'ONB-7', productId: ORIGIN_PRODUCT });
      await record(ORIGIN, [
        status(1, at(13, 10), ORIGIN_ARCHIVED, StatusCategory.OPEN, ORIGIN_PRODUCT),
        status(2, at(13, 12), ORIGIN_STATUS, StatusCategory.OPEN, ORIGIN_PRODUCT),
        discarded(3, at(13, 14), true),
      ]);
      await record(TICKET, [status(1, at(16, 10), A, StatusCategory.OPEN)], ORIGIN);
    });

    it('carries the origin id, number, product and intervals, apart from the own time, which has no origin time', async () => {
      const result = expectOk(await read());
      expect(result.intervals.map((interval) => interval.statusId)).toEqual([A]);
      expect(result.totals.map((total) => total.statusId)).toEqual([A]);
      expect(result.origin).toEqual({
        kind: 'MOVE',
        ticketId: ORIGIN,
        number: 'ONB-7',
        productId: ORIGIN_PRODUCT,
        productName: 'Onboarding',
        intervals: [
          { kind: 'STATUS', statusId: ORIGIN_ARCHIVED, statusName: 'Old queue (archived)', statusCategory: StatusCategory.OPEN, enteredAt: at(13, 10).toISOString(), exitedAt: at(13, 12).toISOString(), seconds: 2 * HOUR, businessSeconds: 2 * HOUR },
          { kind: 'STATUS', statusId: ORIGIN_STATUS, statusName: 'Working', statusCategory: StatusCategory.OPEN, enteredAt: at(13, 12).toISOString(), exitedAt: at(13, 14).toISOString(), seconds: 2 * HOUR, businessSeconds: 2 * HOUR },
          { kind: 'DISCARDED', statusId: null, statusName: null, statusCategory: null, enteredAt: at(13, 14).toISOString(), exitedAt: null, seconds: null, businessSeconds: null },
        ],
      });
    });

    it('answers the origin to a reader with no role in the origin product: the use case checks no role there, only the ticket it was asked for', async () => {
      expect(access.readableCalls).toEqual([]);
      const result = expectOk(await read());
      expect(result.origin?.ticketId).toBe(ORIGIN);
      expect(access.readableCalls).toEqual([TICKET]);
      expect(access.summaryCalls).toEqual([ORIGIN]);
    });

    it('lists only the restricted fields: nothing but the number, the product and the intervals of the origin, and no ticket content', async () => {
      const origin = expectOk(await read()).origin;
      expect(Object.keys(origin ?? {}).sort()).toEqual(['intervals', 'kind', 'number', 'productId', 'productName', 'ticketId']);
      for (const interval of origin?.intervals ?? []) {
        expect(Object.keys(interval).sort()).toEqual(['businessSeconds', 'enteredAt', 'exitedAt', 'kind', 'seconds', 'statusCategory', 'statusId', 'statusName']);
      }
    });

    it('reaches one level only: the origin of the origin is not read and not shown (decision 14)', async () => {
      await record(ORIGIN, [], GRAND_ORIGIN);
      await facts.recordMark(ORIGIN, status(1, at(13, 10), ORIGIN_ARCHIVED, StatusCategory.OPEN, ORIGIN_PRODUCT), { ticketId: GRAND_ORIGIN });
      const origin = expectOk(await read()).origin;
      expect(origin?.ticketId).toBe(ORIGIN);
      expect(origin).not.toHaveProperty('origin');
      expect(access.summaryCalls).not.toContain(GRAND_ORIGIN);
    });

    it('has no origin section when the ticket was not created by a move', async () => {
      await record(GRAND_ORIGIN, [status(1, at(16, 10), A, StatusCategory.OPEN)]);
      access.readableIds.add(GRAND_ORIGIN);
      expect(expectOk(await read(GRAND_ORIGIN)).origin).toBeNull();
    });

    it('shows no intervals for an origin the projection never saw or that was imported, and no section when the origin ticket is gone', async () => {
      const fresh = new InMemoryTicketStatusFactStore();
      await fresh.recordMark(TICKET, status(1, at(16, 10), A, StatusCategory.OPEN), { ticketId: ORIGIN });
      view = new GetTicketTimeInStatus(fresh, access, { namesOf: () => Promise.resolve(new Map()) }, { calendarOf: () => Promise.resolve(None) }, { namesOf: () => Promise.resolve(new Map()) }, new FakeClock(NOW));
      expect(expectOk(await read()).origin).toMatchObject({ ticketId: ORIGIN, number: 'ONB-7', intervals: [], productName: null });
      await fresh.markImported(ORIGIN);
      expect(expectOk(await read()).origin?.intervals).toEqual([]);
      access.summaries.delete(ORIGIN);
      expect(expectOk(await read()).origin).toBeNull();
    });
  });
});
