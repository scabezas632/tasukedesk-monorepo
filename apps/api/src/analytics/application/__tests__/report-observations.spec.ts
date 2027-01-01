import { describe, expect, it } from 'vitest';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { ReportEscalation } from '../ports/report-escalations.reader.js';
import type { ReportTicket } from '../ports/report-tickets.reader.js';
import type { TicketDependencyFact } from '../ports/ticket-dependency-fact.store.js';
import type { TicketStatusMark, TicketStatusMeasuredFact } from '../ports/ticket-status-fact.store.js';
import type { ReportObservation } from '../report-observation.js';
import {
  createdTickets,
  escalationsClosed,
  escalationsOpened,
  firstResponseTargets,
  firstResponseTimes,
  matchesFilters,
  openTickets,
  reopenedTickets,
  requestsReceived,
  requestsSent,
  requestWaits,
  resolutionTargets,
  resolutionTimes,
  timesInStatus,
} from '../report-observations.js';
import type { ReportPeriod } from '../report-observations.js';
import { timeSlicesOf } from '../report-time-slices.js';

const PRODUCT = 'product';
const OTHER = 'other-product';
const at = (hours: number): Date => new Date(Date.parse('2026-10-05T00:00:00Z') + hours * 3_600_000);
/** Two days of October, long finished. */
const period = (over: Partial<ReportPeriod> = {}): ReportPeriod => ({ productId: PRODUCT, from: at(0), to: at(48), now: at(1000), slices: [], ...over });
const byDay = (from = 0, to = 48): ReportPeriod => period({ from: at(from), to: at(to), slices: timeSlicesOf('UTC', 'DAY', at(from), at(to)) });

const ticket = (ticketId: string, over: Partial<ReportTicket> = {}): ReportTicket => ({
  ticketId,
  createdAt: at(1),
  discarded: false,
  imported: false,
  statusId: 'status-now',
  statusCategory: StatusCategory.OPEN,
  priority: 'NORMAL',
  topicId: null,
  assigneeId: null,
  companyId: null,
  source: 'WEB',
  tagIds: [],
  groupId: null,
  aliasId: null,
  options: new Map(),
  firstResponseAt: null,
  firstResponseClock: null,
  resolutionClock: null,
  ...over,
});
const known = (...tickets: ReportTicket[]): ReadonlyMap<string, ReportTicket> => new Map(tickets.map((one) => [one.ticketId, one]));

/** The marks of a ticket: `[hours, category]`, each in a status named after its category. */
const fact = (ticketId: string, ...marks: [number, StatusCategory, string?][]): TicketStatusMeasuredFact => ({
  ticketId,
  productId: PRODUCT,
  marks: marks.map(([hours, statusCategory, productId = PRODUCT], index): TicketStatusMark => ({ version: index + 1, at: at(hours), kind: 'STATUS', productId, statusId: `status-${statusCategory}`, statusCategory, final: false })),
});
const { NEW, OPEN, SOLVED, CLOSED, ON_HOLD } = StatusCategory;

const ids = (observations: Iterable<ReportObservation>): string[] => [...observations].map(({ subjectId }) => subjectId);
const clock = (over: { breachedAt?: Date; metAt?: Date; dueAt?: Date } = {}) => ({ breachedAt: null, metAt: null, dueAt: null, ...over });

describe('what each measure sees (ADR-0192 §2)', () => {
  it('places a created ticket at its creation, an imported one too, and never a discarded one', () => {
    const seen = [...createdTickets([ticket('a', { createdAt: at(3) }), ticket('b', { imported: true }), ticket('c', { discarded: true })])];

    expect(seen.map(({ subjectId, ticketIds, at: when }) => [subjectId, ticketIds, when])).toEqual([['a', ['a'], at(3)], ['b', ['b'], at(1)]]);
  });

  it('times the first response from the creation, only of the answered ones and never of an imported ticket', () => {
    const answered = { createdAt: at(1), firstResponseAt: at(3) };
    const [seen, ...others] = firstResponseTimes([ticket('a', answered), ticket('b'), ticket('c', { ...answered, imported: true })]);

    expect(seen).toMatchObject({ subjectId: 'a', at: at(1), span: { start: at(1), end: at(3) } });
    expect(others).toEqual([]);
  });

  it('counts an unanswered ticket as breached once its target passed, and leaves out the one that still has time', () => {
    const seen = firstResponseTargets(
      [
        ticket('met', { firstResponseClock: clock({ metAt: at(2) }) }),
        ticket('late', { firstResponseClock: clock({ breachedAt: at(2), metAt: at(3) }) }),
        ticket('waiting', { firstResponseClock: clock({ dueAt: at(1001) }) }),
        ticket('forgotten', { firstResponseClock: clock({ dueAt: at(999) }) }),
        ticket('without'),
        ticket('imported', { imported: true, firstResponseClock: clock({ metAt: at(2) }) }),
      ],
      at(1000),
    );

    expect([...seen].map(({ subjectId, met }) => [subjectId, met])).toEqual([['met', true], ['late', false], ['forgotten', false]]);
  });

  describe('a resolution', () => {
    const solvedTwice = fact('twice', [1, NEW], [5, SOLVED], [10, OPEN], [30, SOLVED]);

    it('is the first one: solving a ticket again changes no past figure', () => {
      const [seen, ...others] = resolutionTimes([solvedTwice, fact('before', [-9, NEW], [-5, SOLVED], [3, OPEN], [6, SOLVED])], known(ticket('twice'), ticket('before')), period());

      expect(seen).toMatchObject({ subjectId: 'twice', at: at(5), span: { start: at(1), end: at(5) } });
      expect(others).toEqual([]);
    });

    it('leaves out what was discarded later, or is not known any more', () => {
      expect(ids(resolutionTimes([fact('a', [1, NEW], [5, SOLVED]), fact('b', [1, NEW], [5, SOLVED])], known(ticket('a', { discarded: true })), period()))).toEqual([]);
    });

    it('met its target or not by its own clock, as the resolution indicators read it (ADR-0165)', () => {
      const facts = ['met', 'late', 'reopened', 'without'].map((id) => fact(id, [1, NEW], [5, SOLVED]));
      const tickets = known(
        ticket('met', { resolutionClock: clock({ metAt: at(5) }) }),
        ticket('late', { resolutionClock: clock({ breachedAt: at(4), metAt: at(5) }) }),
        ticket('reopened', { resolutionClock: clock({ dueAt: at(2000) }) }),
        ticket('without'),
      );

      expect([...resolutionTargets(facts, tickets, period())].map(({ subjectId, met }) => [subjectId, met])).toEqual([['met', true], ['late', false]]);
    });
  });

  it('sees every reopening of the period: back to work from solved or closed, not a move between those two', () => {
    const facts = [fact('a', [1, NEW], [2, SOLVED], [3, OPEN], [4, CLOSED], [30, OPEN]), fact('b', [1, NEW], [2, SOLVED], [3, CLOSED]), fact('c', [-9, NEW], [-8, SOLVED], [-7, OPEN])];

    expect([...reopenedTickets(facts, known(ticket('a'), ticket('b'), ticket('c')), period())].map(({ subjectId, at: when }) => [subjectId, when])).toEqual([['a', at(3)], ['a', at(30)]]);
  });

  describe('the open tickets', () => {
    const facts = [fact('all', [1, NEW]), fact('first', [1, NEW], [20, SOLVED]), fact('day', [1, NEW], [30, SOLVED]), fact('second', [26, NEW])];
    const tickets = known(...facts.map(({ ticketId }) => ticket(ticketId)));

    it('are the ones that were open when each slice ended', () => {
      const seen = [...openTickets(facts, [], tickets, byDay())];

      expect(seen.filter(({ at: when }) => when < at(24)).map(({ subjectId }) => subjectId)).toEqual(['all', 'day']);
      expect(seen.filter(({ at: when }) => when >= at(24)).map(({ subjectId }) => subjectId)).toEqual(['all', 'second']);
    });

    it('are the ones of the end of the period without slices', () => {
      expect(ids(openTickets(facts, [], tickets, period()))).toEqual(['all', 'second']);
    });

    it('include the imported ones, until they left the queue', () => {
      const imported = [{ ticket: ticket('open', { imported: true, createdAt: at(-90) }), leftAt: null }, { ticket: ticket('left', { imported: true, createdAt: at(-90) }), leftAt: at(30) }];
      const seen = [...openTickets([], imported, known(), byDay())];

      expect(seen.filter(({ at: when }) => when < at(24)).map(({ subjectId }) => subjectId)).toEqual(['open', 'left']);
      expect(seen.filter(({ at: when }) => when >= at(24)).map(({ subjectId }) => subjectId)).toEqual(['open']);
    });
  });

  it('gives the time in each status its own status, clipped to the period, one stretch per slice', () => {
    const seen = [...timesInStatus([fact('a', [-5, NEW], [12, ON_HOLD], [30, SOLVED], [40, CLOSED])], known(ticket('a')), byDay())];

    expect(seen.map(({ values, span }) => [values({ by: 'STATUS_CATEGORY' }), values({ by: 'STATUS' }), span])).toEqual([
      [[NEW], ['status-NEW'], { start: at(0), end: at(12) }],
      [[ON_HOLD], ['status-ON_HOLD'], { start: at(12), end: at(24) }],
      [[ON_HOLD], ['status-ON_HOLD'], { start: at(24), end: at(30) }],
      [[SOLVED], ['status-SOLVED'], { start: at(30), end: at(40) }],
    ]);
    expect(seen.every(({ at: when, span }) => when.getTime() === span?.start.getTime())).toBe(true);
  });

  it('reads the values of a ticket: one, several or none of each', () => {
    const [one] = [...createdTickets([ticket('a', { topicId: 'topic', tagIds: ['x', 'y'], groupId: 'group', aliasId: 'alias', options: new Map([['field', [{ value: 'north', label: 'North' }, { value: 'south', label: null }]]]) })])] as [ReportObservation];

    expect(one.values({ by: 'TOPIC' })).toEqual(['topic']);
    expect(one.values({ by: 'COMPANY' })).toEqual([null]);
    expect(one.values({ by: 'TAG' })).toEqual(['x', 'y']);
    expect([one.values({ by: 'PRODUCT_GROUP' }), one.values({ by: 'ALIAS' })]).toEqual([['group'], ['alias']]);
    expect(one.values({ by: 'CUSTOM_FIELD', fieldId: 'field' })).toEqual(['north', 'south']);
    expect(one.values({ by: 'CUSTOM_FIELD', fieldId: 'unanswered' })).toEqual([null]);
  });

  it('meets every filter with any of its values', () => {
    const [one] = [...createdTickets([ticket('a', { priority: 'HIGH', tagIds: ['x', 'y'] })])] as [ReportObservation];

    expect(matchesFilters(one, [])).toBe(true);
    expect(matchesFilters(one, [{ by: 'PRIORITY', values: ['HIGH', 'URGENT'] }, { by: 'TAG', values: ['y'] }])).toBe(true);
    expect(matchesFilters(one, [{ by: 'PRIORITY', values: ['HIGH'] }, { by: 'TAG', values: ['z'] }])).toBe(false);
    expect(matchesFilters(one, [{ by: 'TOPIC', values: [null] }])).toBe(true);
    expect(matchesFilters(one, [{ by: 'PRODUCT_GROUP', values: [null] }, { by: 'ALIAS', values: [null] }])).toBe(true); // it came in by none
  });

  it('sees the escalations where they were opened or closed, by their team', () => {
    const escalation = (escalationId: string, over: Partial<ReportEscalation> = {}): ReportEscalation => ({ escalationId, ticketIds: ['t1', 't2'], teamId: 'tech', openedAt: at(1), closure: null, ...over });
    const [opened] = [...escalationsOpened([escalation('a')])] as [ReportObservation];
    const closed = [escalation('a', { closure: { at: at(9), kind: 'RESOLVED' } }), escalation('b', { closure: { at: at(8), kind: 'RETURNED' } })];

    expect(opened).toMatchObject({ subjectId: 'a', ticketIds: ['t1', 't2'], at: at(1) });
    expect(opened.values({ by: 'TEAM' })).toEqual(['tech']);
    expect([...escalationsClosed(closed, 'RESOLVED')]).toMatchObject([{ subjectId: 'a', at: at(9), span: { start: at(1), end: at(9) } }]);
    expect(ids(escalationsClosed(closed, 'RETURNED'))).toEqual(['b']);
  });

  describe('the internal requests', () => {
    const request = (dependencyId: string, over: Partial<TicketDependencyFact> = {}): TicketDependencyFact => ({
      dependencyId,
      originTicketId: 'mine',
      originProductId: PRODUCT,
      dependentTicketId: 'theirs',
      dependentProductId: OTHER,
      transitions: [{ kind: 'OPENED', at: at(2), version: 1 }, { kind: 'RESOLVED', at: at(30), version: 2 }],
      ...over,
    });

    it('lead to the ticket of the product, never to the one of the other product (§6)', () => {
      const [sent] = [...requestsSent([request('a')], period())] as [ReportObservation];
      const received = request('b', { originTicketId: 'theirs', originProductId: OTHER, dependentTicketId: 'mine', dependentProductId: PRODUCT });
      const [got] = [...requestsReceived([received], period())] as [ReportObservation];

      expect(sent).toMatchObject({ subjectId: 'a', ticketIds: ['mine'], at: at(2) });
      expect(sent.values({ by: 'PRODUCT' })).toEqual([OTHER]);
      expect(got).toMatchObject({ subjectId: 'b', ticketIds: ['mine'], at: at(2) });
      expect(got.values({ by: 'PRODUCT' })).toEqual([OTHER]);
    });

    it('count where they were first opened: a reopening is not another request', () => {
      const transitions = [{ kind: 'OPENED', at: at(-9), version: 1 }, { kind: 'RESOLVED', at: at(-5), version: 2 }, { kind: 'REOPENED', at: at(5), version: 3 }] as const;

      expect(ids(requestsSent([request('a', { transitions })], period()))).toEqual([]);
    });

    it('wait inside the period, by ticket, one stretch per slice', () => {
      expect([...requestWaits([request('a')], byDay())]).toMatchObject([
        { subjectId: 'mine', at: at(2), span: { start: at(2), end: at(24) } },
        { subjectId: 'mine', at: at(24), span: { start: at(24), end: at(30) } },
      ]);
    });
  });
});
