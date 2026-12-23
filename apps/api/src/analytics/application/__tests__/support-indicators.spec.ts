import { describe, expect, it } from 'vitest';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { TicketDependencyFact, TicketDependencyTransition } from '../ports/ticket-dependency-fact.store.js';
import type { TicketStatusMark, TicketStatusMeasuredFact } from '../ports/ticket-status-fact.store.js';
import { firstResolutionsBetween, internalRequestsOfDay, localDayOf, openTicketsAt, resolutionTally } from '../support-indicators.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const OTHER = '00000000-0000-7000-8000-0000000000b2';
const TI = '00000000-0000-7000-8000-0000000000b3';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const HOUR = 3_600_000;
const FROM = new Date('2026-12-21T03:00:00.000Z');
const TO = new Date('2026-12-22T03:00:00.000Z');
const NOW = new Date('2026-12-23T12:00:00.000Z');
const at = (hours: number): Date => new Date(FROM.getTime() + hours * HOUR);

const mark = (version: number, hours: number, category: StatusCategory | null, overrides: Partial<TicketStatusMark> = {}): TicketStatusMark => ({
  version, at: at(hours), kind: 'STATUS', productId: PRODUCT, statusId: STATUS, statusCategory: category, final: false, ...overrides,
});
const triage = (version: number, hours: number) => mark(version, hours, null, { kind: 'TRIAGE', productId: null, statusId: null });
const discard = (version: number, hours: number, final = false) => mark(version, hours, null, { kind: 'DISCARDED', productId: null, statusId: null, final });
const ticket = (...marks: TicketStatusMark[]): TicketStatusMeasuredFact => ({ ticketId: 'ticket', productId: PRODUCT, marks });
const { NEW, OPEN, WAITING_CUSTOMER, ON_HOLD, SOLVED, CLOSED } = StatusCategory;

describe('the local day of the support indicators (ADR-0164)', () => {
  it('cuts the day in the zone of the product', () => {
    expect(localDayOf('America/Santiago', '2026-12-21')).toEqual({ from: FROM, to: TO });
    expect(localDayOf('UTC', '2026-12-21')).toEqual({ from: new Date('2026-12-21T00:00:00.000Z'), to: new Date('2026-12-22T00:00:00.000Z') });
  });

  it('gives the day of a change of offset its real length', () => {
    const hoursOf = (date: string): number => {
      const { from, to } = localDayOf('America/Santiago', date);
      return (to.getTime() - from.getTime()) / HOUR;
    };
    // Chile goes back at the end of Saturday 2026-04-04 and forward at the end of Saturday 2026-09-05.
    expect([hoursOf('2026-04-04'), hoursOf('2026-04-05'), hoursOf('2026-09-05'), hoursOf('2026-09-06')]).toEqual([25, 24, 24, 23]);
  });
});

describe('the tickets resolved in a day', () => {
  const resolved = (fact: TicketStatusMeasuredFact) => firstResolutionsBetween([fact], PRODUCT, FROM, TO);

  it('takes the first entry into SOLVED, from the creation of the ticket', () => {
    expect(resolved(ticket(mark(1, -10, NEW), mark(2, -9, OPEN), mark(3, 2, SOLVED)))).toEqual([{ ticketId: 'ticket', startedAt: at(-10), resolvedAt: at(2) }]);
  });

  it('counts a ticket closed without being solved, and one closed after it keeps its resolution', () => {
    expect(resolved(ticket(mark(1, 1, NEW), mark(2, 3, CLOSED)))).toEqual([{ ticketId: 'ticket', startedAt: at(1), resolvedAt: at(3) }]);
    expect(resolved(ticket(mark(1, 1, NEW), mark(2, 3, SOLVED), mark(3, 100, CLOSED)))).toEqual([{ ticketId: 'ticket', startedAt: at(1), resolvedAt: at(3) }]);
  });

  it('counts a reopened ticket on the day of its first resolution only', () => {
    const reopened = ticket(mark(1, -50, NEW), mark(2, -40, SOLVED), mark(3, 1, OPEN), mark(4, 2, SOLVED));
    expect(resolved(reopened)).toEqual([]);
    expect(firstResolutionsBetween([reopened], PRODUCT, at(-48), FROM)).toHaveLength(1);
  });

  it('starts at the triage of a ticket that waited there', () => {
    expect(resolved(ticket(triage(1, -30), mark(2, 1, NEW), mark(3, 2, SOLVED)))).toEqual([{ ticketId: 'ticket', startedAt: at(-30), resolvedAt: at(2) }]);
  });

  it('takes [from, to), and neither a discard nor a resolution in another product', () => {
    expect(resolved(ticket(mark(1, -1, NEW), mark(2, 0, SOLVED)))).toHaveLength(1);
    expect(resolved(ticket(mark(1, -1, NEW), mark(2, 24, SOLVED)))).toEqual([]);
    expect(resolved(ticket(mark(1, -1, NEW), discard(2, 2)))).toEqual([]);
    expect(resolved(ticket(mark(1, -1, NEW, { productId: OTHER }), mark(2, 2, SOLVED, { productId: OTHER })))).toEqual([]);
  });
});

describe('the resolutions under the target', () => {
  it('counts calendar hours, and exactly the target is not less than it', () => {
    const took = (hours: number) => ({ startedAt: at(0), resolvedAt: at(hours) });
    const justUnder = { startedAt: at(0), resolvedAt: new Date(at(24).getTime() - 1) };
    const all = [took(1), justUnder, took(24), took(30)];
    expect(resolutionTally(all, 24)).toEqual({ resolvedCount: 4, resolvedWithinTargetCount: 2 });
    expect(resolutionTally(all, 1)).toEqual({ resolvedCount: 4, resolvedWithinTargetCount: 0 });
    expect(resolutionTally(all, 48)).toEqual({ resolvedCount: 4, resolvedWithinTargetCount: 4 });
    expect(resolutionTally([], 24)).toEqual({ resolvedCount: 0, resolvedWithinTargetCount: 0 });
  });
});

describe('the tickets open at the end of a day', () => {
  const open = (...marks: TicketStatusMark[]) => openTicketsAt([ticket(...marks)], PRODUCT, TO, at(-144), NOW);

  it.each([NEW, OPEN, WAITING_CUSTOMER, ON_HOLD])('counts one in %s', (category) => {
    expect(open(mark(1, 1, category))).toEqual({ openCount: 1, olderCount: 0 });
  });

  it('counts one resolved or discarded later, and one reopened before', () => {
    expect(open(mark(1, 1, OPEN), mark(2, 24, SOLVED)).openCount).toBe(1);
    expect(open(mark(1, 1, OPEN), discard(2, 30)).openCount).toBe(1);
    expect(open(mark(1, 1, OPEN), mark(2, 2, SOLVED), mark(3, 3, OPEN)).openCount).toBe(1);
  });

  it('leaves out one resolved, closed, discarded or in triage then, one of another product and one that did not exist yet', () => {
    const none = { openCount: 0, olderCount: 0 };
    expect(open(mark(1, 1, OPEN), mark(2, 23, SOLVED), mark(3, 30, OPEN))).toEqual(none); // reopened after it
    expect(open(mark(1, 1, OPEN), mark(2, 3, CLOSED))).toEqual(none);
    expect(open(mark(1, 1, OPEN), discard(2, 3, true))).toEqual(none);
    expect(open(triage(1, 1), mark(2, 30, NEW))).toEqual(none);
    expect(open(mark(1, 1, OPEN, { productId: OTHER }))).toEqual(none);
    expect(open(mark(1, 24, NEW))).toEqual(none);
  });

  it('counts apart the ones created before the older limit, by the creation and not by the last status', () => {
    expect(open(mark(1, -145, NEW), mark(2, 1, OPEN))).toEqual({ openCount: 1, olderCount: 1 });
    expect(open(mark(1, -144, NEW))).toEqual({ openCount: 1, olderCount: 0 });
  });
});

describe('the internal requests of a day', () => {
  let next = 0;
  const step = (kind: TicketDependencyTransition['kind'], hours: number, version: number): TicketDependencyTransition => ({ kind, at: at(hours), version });
  const request = (transitions: TicketDependencyTransition[], dependentProductId = TI, originTicketId = `origin-${++next}`): TicketDependencyFact => ({
    dependencyId: `dependency-${++next}`, originTicketId, originProductId: PRODUCT, dependentTicketId: `dependent-${next}`, dependentProductId, transitions,
  });
  const day = (...facts: TicketDependencyFact[]) => internalRequestsOfDay(facts, PRODUCT, FROM, TO, NOW, 24);
  const none = { openedCount: 0, resolvedCount: 0, resolvedWithinTargetCount: 0, pendingCount: 0, waitingSeconds: 0 };

  it('counts what was opened, resolved and still pending, with the time waited inside the day', () => {
    const computed = day(
      request([step('OPENED', 1, 1), step('RESOLVED', 3, 2)]),
      request([step('OPENED', -30, 1), step('RESOLVED', 1, 2)]),
      request([step('OPENED', 20, 1)]),
    );
    expect(computed).toMatchObject({ openedCount: 2, resolvedCount: 2, resolvedWithinTargetCount: 1, pendingCount: 1, waitingSeconds: 7 * 3600 });
  });

  it('counts as pending one that was resolved after the day ended', () => {
    expect(day(request([step('OPENED', 1, 1), step('RESOLVED', 30, 2)]))).toMatchObject({ openedCount: 1, resolvedCount: 0, pendingCount: 1, waitingSeconds: 23 * 3600 });
    expect(day(request([step('OPENED', 1, 1), step('RESOLVED', 24, 2)]))).toMatchObject({ resolvedCount: 0, pendingCount: 1 }); // the last instant is the next day's
  });

  it('breaks them down by destination, the longest wait first', () => {
    const { byProduct } = day(request([step('OPENED', 1, 1), step('RESOLVED', 2, 2)], OTHER), request([step('OPENED', 1, 1), step('RESOLVED', 5, 2)]));
    expect(byProduct).toEqual([
      { productId: TI, openedCount: 1, resolvedCount: 1, resolvedWithinTargetCount: 1, pendingCount: 0, waitingSeconds: 4 * 3600 },
      { productId: OTHER, openedCount: 1, resolvedCount: 1, resolvedWithinTargetCount: 1, pendingCount: 0, waitingSeconds: 3600 },
    ]);
  });

  it('counts a reopened request once: opened and resolved the first time, pending while it is open again', () => {
    const reopened = request([step('OPENED', -50, 1), step('RESOLVED', -40, 2), step('REOPENED', 22, 3)]);
    expect(day(reopened)).toMatchObject({ openedCount: 0, resolvedCount: 0, pendingCount: 1, waitingSeconds: 2 * 3600 });
  });

  it('counts one resolved at the very start of the day, and drops the destinations with nothing that day', () => {
    expect(day(request([step('OPENED', -5, 1), step('RESOLVED', 0, 2)])).byProduct).toEqual([{ productId: TI, ...none, resolvedCount: 1, resolvedWithinTargetCount: 1 }]);
    expect(day(request([step('OPENED', -50, 1), step('RESOLVED', -40, 2), step('REOPENED', 30, 3)]))).toEqual({ ...none, byProduct: [] });
  });

  it('ignores a request of another product', () => {
    expect(day({ ...request([step('OPENED', 1, 1)]), originProductId: OTHER })).toEqual({ ...none, byProduct: [] });
  });
});
