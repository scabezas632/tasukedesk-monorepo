import { describe, expect, it } from 'vitest';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { SlaClockState } from '../sla-clock.js';
import { SLA_AT_RISK, SLA_BREACHED, Ticket } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';
import { NO_SLA_DUE, slaBreachAtOf, SlaClockName, slaDueKeyOf, SlaNoticeKind, slaNoticeInstantOf } from '../ticket-sla.js';
import type { SlaNotice, TicketSlaTerms } from '../ticket-sla.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const OPEN = '00000000-0000-7000-8000-0000000000c2';
const WAITING = '00000000-0000-7000-8000-0000000000c3';
const HOLD = '00000000-0000-7000-8000-0000000000c4';
const SOLVED = '00000000-0000-7000-8000-0000000000c5';
const CLOSED = '00000000-0000-7000-8000-0000000000c6';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';

const at = (iso: string): Date => new Date(iso);
// Every minute counts in these tests (the calendar has its own); the clock starts on Thursday Oct 15 2026 at 09:00 UTC.
const allDay = [{ start: '00:00', end: '24:00' }];
const calendar = BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { MONDAY: allDay, TUESDAY: allDay, WEDNESDAY: allDay, THURSDAY: allDay, FRIDAY: allDay, SATURDAY: allDay, SUNDAY: allDay } }).unwrap();
const terms = (override: Partial<TicketSlaTerms> = {}): TicketSlaTerms => ({
  policyId: null,
  calendar,
  pauseOnHold: false,
  measureFirstResponse: true,
  targets: {
    URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
    HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
    NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
    LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
  },
  ...override,
});

/** A clock the test sets to the instant of each step. */
const clock = {
  current: at('2026-10-15T09:00:00Z'),
  now(): Date {
    return new Date(this.current);
  },
  set(instant: Date): void {
    this.current = instant;
  },
};
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const later = (iso: string) => {
  clock.set(at(iso));
  return ctx();
};

function opened(priority = 'NORMAL'): Ticket {
  clock.set(at('2026-10-15T09:00:00Z'));
  return expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', 7)),
        productId: PRODUCT,
        ownerTeamId: TEAM,
        statusId: NEW,
        workflowVersion: 1,
        source: 'WEB',
        priority,
        contactId: CONTACT,
        contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
        firstMessageId: '00000000-0000-7000-8000-0000000000d1',
        firstMessageBody: 'Help',
      },
      ctx(),
    ),
  );
}
const move = (ticket: Ticket, statusId: string, statusCategory: StatusCategory, iso: string) => expectOk(ticket.transitionTo({ statusId, statusCategory }, later(iso)));
const keep = (ticket: Ticket, iso: string, override: Partial<TicketSlaTerms> = {}) => ticket.keepSlaClocks(terms(override), later(iso));

describe('startSlaClocks (ADR-0058 §8: when the ticket enters a product with its SLA on)', () => {
  it('starts both clocks from the creation of the ticket with the targets of its priority', () => {
    const ticket = opened('URGENT');
    expect(ticket.startSlaClocks(terms({ policyId: '00000000-0000-7000-8000-00000000f0a1' }), ctx())).toBe(true);
    expect(ticket.slaClocks).toEqual({
      policyId: '00000000-0000-7000-8000-00000000f0a1', // ADR-0060: the policy the targets came from
      pausedForCustomerReply: false,
      firstResponse: { targetMinutes: 60, elapsedMinutes: 0, state: 'RUNNING', since: at('2026-10-15T09:00:00Z'), dueAt: at('2026-10-15T10:00:00Z'), breachedAt: null, metAt: null },
      resolution: { targetMinutes: 480, elapsedMinutes: 0, state: 'RUNNING', since: at('2026-10-15T09:00:00Z'), dueAt: at('2026-10-15T17:00:00Z'), breachedAt: null, metAt: null },
      noticesSent: [],
      suspended: false,
      firstResponseSuspended: false,
    });
    expect(ticket.toSnapshot().sla).toEqual(ticket.slaClocks);
  });

  it('a ticket classified out of triage counts from its creation, the time in triage included (ADR-0018)', () => {
    clock.set(at('2026-10-15T09:00:00Z'));
    const triaged = expectOk(
      Ticket.openInTriage(
        { number: expectOk(TicketNumber.of('TRI', 3)), source: 'EMAIL', contactId: CONTACT, contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: '00000000-0000-7000-8000-0000000000d1', firstMessageBody: 'Help' },
        ctx(),
      ),
    );
    expect(triaged.startSlaClocks(terms(), ctx())).toBe(false); // no product: no clock
    expectOk(triaged.triage({ productId: PRODUCT, ownerTeamId: TEAM, statusId: NEW, workflowVersion: 1 }, later('2026-10-15T11:00:00Z')));
    expect(triaged.startSlaClocks(terms(), later('2026-10-15T11:00:00Z'))).toBe(true);
    expect(triaged.slaClocks?.firstResponse).toMatchObject({ state: 'RUNNING', since: at('2026-10-15T09:00:00Z'), dueAt: at('2026-10-15T17:00:00Z') });
  });

  it('never starts twice, and a ticket that was not in a status counting time starts paused (a late start keeps the time it counted)', () => {
    const ticket = opened();
    expect(ticket.startSlaClocks(terms(), ctx())).toBe(true);
    expect(ticket.startSlaClocks(terms(), later('2026-10-15T12:00:00Z'))).toBe(false);
    const waiting = opened();
    move(waiting, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T10:00:00Z');
    waiting.startSlaClocks(terms(), later('2026-10-15T10:30:00Z'));
    expect(waiting.slaClocks?.resolution).toMatchObject({ state: 'PAUSED', elapsedMinutes: 90, dueAt: null });
  });
});

describe('keepSlaClocks: pauses and stops by status CATEGORY (golden rule 5, ADR-0058 §3, §8)', () => {
  const started = (priority = 'NORMAL') => {
    const ticket = opened(priority);
    ticket.startSlaClocks(terms(), ctx());
    return ticket;
  };

  it.each([
    [StatusCategory.NEW, false, 'RUNNING'],
    [StatusCategory.OPEN, false, 'RUNNING'],
    [StatusCategory.WAITING_CUSTOMER, false, 'PAUSED'],
    [StatusCategory.WAITING_CUSTOMER, true, 'PAUSED'],
    [StatusCategory.ON_HOLD, false, 'RUNNING'],
    [StatusCategory.ON_HOLD, true, 'PAUSED'],
    [StatusCategory.SOLVED, false, 'STOPPED'],
    [StatusCategory.CLOSED, false, 'STOPPED'],
  ] as const)('category %s with pauseOnHold %s: both clocks %s', (category, pauseOnHold, state) => {
    const ticket = started();
    const target = { NEW, OPEN, WAITING_CUSTOMER: WAITING, ON_HOLD: HOLD, SOLVED, CLOSED }[category];
    if (category !== StatusCategory.NEW) move(ticket, target, category, '2026-10-15T10:00:00Z');
    keep(ticket, '2026-10-15T10:00:00Z', { pauseOnHold });
    expect([ticket.slaClocks?.firstResponse?.state, ticket.slaClocks?.resolution.state]).toEqual([state, state]);
    if (state !== 'RUNNING') expect(ticket.slaClocks?.resolution).toMatchObject({ elapsedMinutes: 60, dueAt: null });
  });

  it('a pause does not count, and the clock resumes with what it had: open → waiting → customer writes', () => {
    const ticket = started();
    move(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T10:00:00Z');
    keep(ticket, '2026-10-15T10:00:00Z');
    move(ticket, OPEN, StatusCategory.OPEN, '2026-10-15T14:00:00Z');
    keep(ticket, '2026-10-15T14:00:00Z');
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 60, since: at('2026-10-15T14:00:00Z'), dueAt: at('2026-10-16T16:00:00Z') });
  });

  it('SOLVED stops the resolution as met; a reopen resumes it with the time it had; CLOSED is final', () => {
    const ticket = started();
    move(ticket, SOLVED, StatusCategory.SOLVED, '2026-10-15T11:00:00Z');
    keep(ticket, '2026-10-15T11:00:00Z');
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'STOPPED', elapsedMinutes: 120, metAt: at('2026-10-15T11:00:00Z') });
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ state: 'STOPPED', elapsedMinutes: 120, metAt: null }); // solved without a reply: not met
    expectOk(ticket.reopen({ statusId: OPEN, statusCategory: StatusCategory.OPEN }, { messageId: '00000000-0000-7000-8000-0000000000d2' }, later('2026-10-15T13:00:00Z')));
    keep(ticket, '2026-10-15T13:00:00Z');
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 120, metAt: null, dueAt: at('2026-10-16T14:00:00Z') });
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ state: 'RUNNING', elapsedMinutes: 120 });
    move(ticket, SOLVED, StatusCategory.SOLVED, '2026-10-15T14:00:00Z');
    keep(ticket, '2026-10-15T14:00:00Z');
    move(ticket, CLOSED, StatusCategory.CLOSED, '2026-10-15T15:00:00Z');
    keep(ticket, '2026-10-15T15:00:00Z');
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'STOPPED', elapsedMinutes: 180, metAt: at('2026-10-15T14:00:00Z') });
  });

  it('the first response is met on the delivery of the first public reply (golden rule 4), counted up to the delivery, and is final', () => {
    const ticket = started();
    expect(ticket.replyDelivered(at('2026-10-15T09:40:00Z'), StatusCategory.NEW)).toBe(true);
    expectOk(ticket.awaitCustomer({ statusId: WAITING, statusCategory: StatusCategory.WAITING_CUSTOMER }, { deliveredAt: at('2026-10-15T09:40:00Z'), customerWroteSince: false }, later('2026-10-15T09:41:00Z')));
    keep(ticket, '2026-10-15T09:41:00Z');
    expect(ticket.slaClocks?.firstResponse).toEqual({ targetMinutes: 480, elapsedMinutes: 40, state: 'STOPPED', since: at('2026-10-15T09:40:00Z'), dueAt: null, breachedAt: null, metAt: at('2026-10-15T09:40:00Z') });
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'PAUSED', elapsedMinutes: 41 });
    move(ticket, OPEN, StatusCategory.OPEN, '2026-10-15T12:00:00Z');
    keep(ticket, '2026-10-15T12:00:00Z', { targets: { ...terms().targets, NORMAL: { firstResponseMinutes: 5, resolutionMinutes: 1620 } } });
    expect(ticket.slaClocks?.firstResponse?.metAt).toEqual(at('2026-10-15T09:40:00Z'));
    expect(ticket.slaClocks?.firstResponse?.state).toBe(SlaClockState.STOPPED);
  });

  it('a priority change recalculates both targets with the targets in force now, from the start of the clocks; the elapsed time does not change (ADR-0059 §2)', () => {
    const ticket = started('NORMAL');
    expectOk(ticket.changePriority('URGENT', StatusCategory.NEW, later('2026-10-15T09:30:00Z')));
    const now = { ...terms().targets, URGENT: { firstResponseMinutes: 90, resolutionMinutes: 600 } };
    ticket.recalculateSlaTargets(terms({ targets: now }), later('2026-10-15T09:30:00Z'));
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ targetMinutes: 90, elapsedMinutes: 30, dueAt: at('2026-10-15T10:30:00Z') });
    expect(ticket.slaClocks?.resolution).toMatchObject({ targetMinutes: 600, elapsedMinutes: 30, dueAt: at('2026-10-15T19:00:00Z') });
  });

  it('a priority change on a SOLVED ticket keeps its met resolution as it was', () => {
    const ticket = started('NORMAL');
    move(ticket, SOLVED, StatusCategory.SOLVED, '2026-10-15T11:00:00Z');
    keep(ticket, '2026-10-15T11:00:00Z');
    const solved = ticket.slaClocks?.resolution;
    expectOk(ticket.changePriority('URGENT', StatusCategory.SOLVED, later('2026-10-15T12:00:00Z')));
    ticket.recalculateSlaTargets(terms(), later('2026-10-15T12:00:00Z'));
    expect(ticket.slaClocks?.resolution).toEqual(solved);
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ state: 'STOPPED', targetMinutes: 60, metAt: null });
  });

  it('keeps the targets a clock started with: a change of the product targets never touches it (ADR-0059 §2)', () => {
    const ticket = started('NORMAL');
    const lowered = { ...terms().targets, NORMAL: { firstResponseMinutes: 5, resolutionMinutes: 10 } };
    move(ticket, OPEN, StatusCategory.OPEN, '2026-10-15T09:30:00Z');
    keep(ticket, '2026-10-15T09:30:00Z', { targets: lowered });
    move(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T10:00:00Z');
    keep(ticket, '2026-10-15T10:00:00Z', { targets: lowered });
    move(ticket, OPEN, StatusCategory.OPEN, '2026-10-15T11:00:00Z');
    keep(ticket, '2026-10-15T11:00:00Z', { targets: lowered });
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ targetMinutes: 480, breachedAt: null, dueAt: at('2026-10-15T18:00:00Z') });
    expect(ticket.slaClocks?.resolution).toMatchObject({ targetMinutes: 1620, breachedAt: null });
  });

  it('touches nothing on a ticket without clocks', () => {
    const plain = opened();
    plain.keepSlaClocks(terms(), later('2026-10-15T10:00:00Z'));
    expect(plain.slaClocks).toBeNull();
  });

  it('pauses the clocks of a discarded ticket; restoring it resumes them with the time counted until the discard (ADR-0059 §4)', () => {
    const discarded = started();
    expectOk(discarded.discard('SPAM', later('2026-10-15T10:00:00Z')));
    keep(discarded, '2026-10-15T10:00:00Z');
    expect(discarded.slaClocks).toMatchObject({ firstResponse: { state: 'PAUSED', elapsedMinutes: 60, dueAt: null }, resolution: { state: 'PAUSED', elapsedMinutes: 60 } });
    expectOk(discarded.restore({ statusId: NEW, statusCategory: StatusCategory.NEW, workflowVersion: 1 }, later('2026-10-16T10:00:00Z')));
    keep(discarded, '2026-10-16T10:00:00Z');
    expect(discarded.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 60, since: at('2026-10-16T10:00:00Z'), dueAt: at('2026-10-17T12:00:00Z') });
  });

  it('pauses the clocks of a ticket moved to another product, as any discard (ADR-0095 §3)', () => {
    const moved = started();
    move(moved, OPEN, StatusCategory.OPEN, '2026-10-15T09:30:00Z');
    expectOk(moved.markMovedTo('00000000-0000-7000-8000-0000000000f9', later('2026-10-15T10:00:00Z')));
    keep(moved, '2026-10-15T10:00:00Z');
    expect(moved.slaClocks).toMatchObject({ firstResponse: { state: 'PAUSED', dueAt: null }, resolution: { state: 'PAUSED', elapsedMinutes: 60 } });
  });
});

describe('the reply marked «Esperar respuesta del cliente» (ADR-0058 §3, D11)', () => {
  const escalated = () => {
    const ticket = opened();
    ticket.startSlaClocks(terms(), ctx());
    move(ticket, HOLD, StatusCategory.ON_HOLD, '2026-10-15T10:00:00Z');
    keep(ticket, '2026-10-15T10:00:00Z');
    return ticket;
  };

  it('pauses both clocks while the ticket stays escalated, whatever its category, until the customer writes', () => {
    const ticket = escalated();
    expect(ticket.pauseSlaUntilCustomerWrites()).toBe(true);
    keep(ticket, '2026-10-15T11:00:00Z');
    expect(ticket.slaClocks).toMatchObject({ pausedForCustomerReply: true, firstResponse: { state: 'PAUSED', elapsedMinutes: 120 }, resolution: { state: 'PAUSED', elapsedMinutes: 120 } });
    expect(ticket.ticketState).toMatchObject({ statusId: HOLD }); // the status does not change
    expect(ticket.endCustomerReplyPause()).toBe(true);
    keep(ticket, '2026-10-15T15:00:00Z');
    expect(ticket.slaClocks).toMatchObject({ pausedForCustomerReply: false, resolution: { state: 'RUNNING', elapsedMinutes: 120, since: at('2026-10-15T15:00:00Z') } });
  });

  it('marks nothing on a ticket without clocks, and ending a pause that is not there changes nothing', () => {
    expect(opened().pauseSlaUntilCustomerWrites()).toBe(false);
    expect(escalated().endCustomerReplyPause()).toBe(false);
  });

  it('a snapshot keeps the clocks as copies: changing what it returned changes nothing', () => {
    const ticket = escalated();
    const snapshot = ticket.toSnapshot();
    (snapshot.sla?.resolution.since as Date).setTime(0);
    expect(ticket.slaClocks?.resolution.since).toEqual(at('2026-10-15T09:00:00Z')); // running since the creation: ON_HOLD does not pause it by default
    expect(Ticket.fromSnapshot(ticket.toSnapshot()).toSnapshot()).toEqual(ticket.toSnapshot());
  });
});

describe('a change of the product calendar (ADR-0059 §3)', () => {
  // Every minute counted until Thursday 12:00; from then on, Monday to Friday 09:00 to 18:00 UTC.
  const office = BusinessCalendar.defaultIn('UTC').unwrap();
  const changed = (): TicketSlaTerms => ({ ...terms(), calendar: office, calendarHistory: [{ calendar, until: at('2026-10-15T12:00:00Z') }] });

  it('rescheduleSlaClocks recomputes the due instant of every running clock from now with the new calendar, keeping the time it counted; once', () => {
    const ticket = opened('URGENT'); // created Thursday 09:00: 60 / 480 minutes
    ticket.startSlaClocks(terms(), ctx());
    expect(ticket.rescheduleSlaClocks(changed(), later('2026-10-15T13:00:00Z'))).toBe(true);
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 240, since: at('2026-10-15T13:00:00Z'), dueAt: at('2026-10-15T17:00:00Z') });
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ elapsedMinutes: 240, dueAt: at('2026-10-15T10:00:00Z'), breachedAt: at('2026-10-15T10:00:00Z') }); // breached on the old one: stays
    const after = ticket.slaClocks;
    expect(ticket.rescheduleSlaClocks(changed(), later('2026-10-15T14:00:00Z'))).toBe(false);
    expect(ticket.slaClocks).toEqual(after);
  });

  it('a pause after the change counts the time before it with the calendar it replaced, even before the recompute ran', () => {
    const ticket = opened();
    ticket.startSlaClocks(terms(), ctx());
    move(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T20:00:00Z');
    ticket.keepSlaClocks({ ...changed(), calendarHistory: [{ calendar, until: at('2026-10-15T19:00:00Z') }] }, later('2026-10-15T20:00:00Z'));
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'PAUSED', elapsedMinutes: 600 }); // 09-19 on the old calendar, 19-20 closed on the new one
  });

  it('a paused clock has no due instant to move: it resumes on the calendar in force', () => {
    const ticket = opened();
    ticket.startSlaClocks(terms(), ctx());
    move(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T10:00:00Z');
    keep(ticket, '2026-10-15T10:00:00Z');
    expect(ticket.rescheduleSlaClocks(changed(), later('2026-10-15T13:00:00Z'))).toBe(false);
    move(ticket, OPEN, StatusCategory.OPEN, '2026-10-15T17:00:00Z');
    ticket.keepSlaClocks(changed(), later('2026-10-15T17:00:00Z'));
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ elapsedMinutes: 60, dueAt: at('2026-10-16T15:00:00Z') }); // 420 left: 17-18, then 09-15 on Friday
  });

  it('two changes before a clock is rebased: each stretch counts with the calendar that was in force then (ADR-0059 §3)', () => {
    const closed = BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { SUNDAY: [{ start: '00:00', end: '01:00' }] } }).unwrap(); // closed on Thursday
    const ticket = opened(); // Thursday 09:00, every minute counting
    ticket.startSlaClocks(terms(), ctx());
    // every minute until 11:00, nothing from 11:00 to 15:00, office hours from 15:00
    const twice: TicketSlaTerms = { ...terms(), calendar: office, calendarHistory: [{ calendar, until: at('2026-10-15T11:00:00Z') }, { calendar: closed, until: at('2026-10-15T15:00:00Z') }] };
    move(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T17:00:00Z');
    ticket.keepSlaClocks(twice, later('2026-10-15T17:00:00Z'));
    expect(ticket.slaClocks?.resolution.elapsedMinutes).toBe(120 + 0 + 120);
  });
});

describe('at-risk and breach notices (ADR-0058 §5): when each is due, and once per due stretch', () => {
  const FIRST_AT_RISK = { clock: SlaClockName.FIRST_RESPONSE, kind: SlaNoticeKind.AT_RISK } as const;
  const FIRST_BREACHED = { clock: SlaClockName.FIRST_RESPONSE, kind: SlaNoticeKind.BREACHED } as const;
  const RESOLUTION_BREACHED = { clock: SlaClockName.RESOLUTION, kind: SlaNoticeKind.BREACHED } as const;
  const started = (priority = 'URGENT'): Ticket => {
    const ticket = opened(priority); // URGENT: first response 60 min, resolution 480 min, every minute counting
    ticket.startSlaClocks(terms(), ctx());
    ticket.pullEvents();
    return ticket;
  };
  const instantOf = (ticket: Ticket, notice: SlaNotice): Date | null => slaNoticeInstantOf(ticket.slaClocks, notice, calendar);

  it('an at-risk notice is due when a quarter of the target is left, a breach notice when the target is reached, for a running clock', () => {
    const ticket = started();
    expect(instantOf(ticket, FIRST_AT_RISK)).toEqual(at('2026-10-15T09:45:00Z'));
    expect(instantOf(ticket, FIRST_BREACHED)).toEqual(at('2026-10-15T10:00:00Z'));
    expect(instantOf(ticket, RESOLUTION_BREACHED)).toEqual(at('2026-10-15T17:00:00Z'));
  });

  it('none is due for a paused or met clock, nor for a ticket without clocks', () => {
    const ticket = started();
    move(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T09:10:00Z');
    keep(ticket, '2026-10-15T09:10:00Z');
    expect(instantOf(ticket, FIRST_AT_RISK)).toBeNull();
    expect(instantOf(ticket, RESOLUTION_BREACHED)).toBeNull();
    expect(slaNoticeInstantOf(null, FIRST_AT_RISK, calendar)).toBeNull();
  });

  it('a notice asked for before it is due records nothing and says when it is due (a stale task)', () => {
    const ticket = started();
    expect(ticket.noteSlaNotice(FIRST_AT_RISK, terms(), later('2026-10-15T09:30:00Z'))).toEqual({ outcome: 'NOT_DUE', dueAt: at('2026-10-15T09:45:00Z') });
    expect(ticket.pullEvents()).toEqual([]);
  });

  it('a due notice records its event with the ticket, the product and the clock (ids only, golden rule 7), once', () => {
    const ticket = started();
    expect(ticket.noteSlaNotice(FIRST_AT_RISK, terms(), later('2026-10-15T09:45:00Z'))).toEqual({ outcome: 'SENT' });
    const [event] = ticket.pullEvents();
    expect(event).toMatchObject({ type: SLA_AT_RISK, payload: { ticketId: ticket.id, productId: PRODUCT, clock: 'FIRST_RESPONSE', targetMinutes: 60 } });
    expect(ticket.slaClocks?.noticesSent).toEqual(['FIRST_RESPONSE.AT_RISK']);
    expect(ticket.noteSlaNotice(FIRST_AT_RISK, terms(), later('2026-10-15T09:46:00Z'))).toEqual({ outcome: 'NONE' });
    expect(ticket.pullEvents()).toEqual([]);
    expect(instantOf(ticket, FIRST_AT_RISK)).toBeNull();
  });

  it('is never repeated within one due stretch, even when the clock pauses, resumes and is still at risk', () => {
    const ticket = started();
    ticket.noteSlaNotice(FIRST_AT_RISK, terms(), later('2026-10-15T09:50:00Z'));
    move(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T09:51:00Z');
    keep(ticket, '2026-10-15T09:51:00Z');
    move(ticket, OPEN, StatusCategory.OPEN, '2026-10-15T12:00:00Z');
    keep(ticket, '2026-10-15T12:00:00Z');
    expect(instantOf(ticket, FIRST_AT_RISK)).toBeNull();
    expect(instantOf(ticket, FIRST_BREACHED)).toEqual(at('2026-10-15T12:09:00Z'));
  });

  it('the breach notice records its own event; an at-risk notice of a clock that is already breached is dropped without an event', () => {
    const ticket = started();
    expect(ticket.noteSlaNotice(FIRST_BREACHED, terms(), later('2026-10-15T10:00:00Z'))).toEqual({ outcome: 'SENT' });
    expect(ticket.pullEvents()).toMatchObject([{ type: SLA_BREACHED, payload: { clock: 'FIRST_RESPONSE', targetMinutes: 60 } }]);
    expect(ticket.noteSlaNotice(FIRST_AT_RISK, terms(), later('2026-10-15T10:01:00Z'))).toEqual({ outcome: 'SUPPRESSED' });
    expect(ticket.pullEvents()).toEqual([]);
    expect(ticket.slaClocks?.noticesSent).toEqual(['FIRST_RESPONSE.BREACHED', 'FIRST_RESPONSE.AT_RISK']);
  });

  it('a notice of a clock that is not running any more does nothing (the task was stale)', () => {
    const ticket = started();
    move(ticket, SOLVED, StatusCategory.SOLVED, '2026-10-15T09:20:00Z');
    keep(ticket, '2026-10-15T09:20:00Z');
    ticket.pullEvents();
    expect(ticket.noteSlaNotice(RESOLUTION_BREACHED, terms(), later('2026-10-15T17:00:00Z'))).toEqual({ outcome: 'NONE' });
    expect(ticket.pullEvents()).toEqual([]);
    const without = opened();
    without.pullEvents();
    expect(without.noteSlaNotice(RESOLUTION_BREACHED, terms(), later('2026-10-15T17:00:00Z'))).toEqual({ outcome: 'NONE' });
  });

  // Product decision (2026-10-15): a clock that gets a NEW due stretch notifies again; never twice within one.
  it('notifies again after a priority change took the clock out of risk and it enters risk again', () => {
    const ticket = started('NORMAL'); // first response 480 min: at risk from 15:00
    expect(ticket.noteSlaNotice(FIRST_AT_RISK, terms(), later('2026-10-15T15:00:00Z'))).toEqual({ outcome: 'SENT' });
    ticket.pullEvents();
    expectOk(ticket.changePriority('LOW', StatusCategory.NEW, later('2026-10-15T15:10:00Z'))); // 1080 min: 370 of them counted, on time again
    ticket.recalculateSlaTargets(terms(), later('2026-10-15T15:10:00Z'));
    ticket.pullEvents();
    expect(ticket.slaClocks?.noticesSent).toEqual([]);
    expect(instantOf(ticket, FIRST_AT_RISK)).toEqual(at('2026-10-15T22:30:00Z')); // 810 of 1080 minutes
    expect(ticket.noteSlaNotice(FIRST_AT_RISK, terms(), later('2026-10-15T22:30:00Z'))).toEqual({ outcome: 'SENT' });
    expect(ticket.pullEvents()).toMatchObject([{ type: SLA_AT_RISK, payload: { clock: 'FIRST_RESPONSE', targetMinutes: 1080 } }]); // the target in force, not the one of the first notice
  });

  it('keeps a breach notice while the clock stays breached, and the at-risk one while it stays at risk', () => {
    const ticket = started(); // URGENT
    ticket.noteSlaNotice(FIRST_BREACHED, terms(), later('2026-10-15T10:00:00Z'));
    expectOk(ticket.changePriority('HIGH', StatusCategory.NEW, later('2026-10-15T10:10:00Z'))); // 240 min: 70 counted, on time: both re-armed
    ticket.recalculateSlaTargets(terms(), later('2026-10-15T10:10:00Z'));
    expect(ticket.slaClocks?.noticesSent).toEqual([]);
    ticket.noteSlaNotice(FIRST_AT_RISK, terms(), later('2026-10-15T12:00:00Z'));
    keep(ticket, '2026-10-15T12:30:00Z');
    expect(ticket.slaClocks?.noticesSent).toEqual(['FIRST_RESPONSE.AT_RISK']);
  });

  it('notifies the resolution again after a reopen: the met clock ends its stretch', () => {
    const ticket = started(); // URGENT resolution 480 min: at risk from 15:00
    const RESOLUTION_AT_RISK = { clock: SlaClockName.RESOLUTION, kind: SlaNoticeKind.AT_RISK } as const;
    expect(ticket.noteSlaNotice(RESOLUTION_AT_RISK, terms(), later('2026-10-15T15:00:00Z'))).toEqual({ outcome: 'SENT' });
    move(ticket, SOLVED, StatusCategory.SOLVED, '2026-10-15T15:30:00Z');
    keep(ticket, '2026-10-15T15:30:00Z');
    move(ticket, OPEN, StatusCategory.OPEN, '2026-10-16T09:00:00Z');
    keep(ticket, '2026-10-16T09:00:00Z');
    expect(instantOf(ticket, RESOLUTION_AT_RISK)).toEqual(at('2026-10-16T09:00:00Z')); // still at risk: due again at once
  });
});

// Product decision (2026-10-15): while the product's SLA is off, its tickets' clocks keep counting but are not shown, sorted or filtered as breached.
describe('a product whose SLA is turned off (ADR-0058 §8)', () => {
  it('suspends the clocks of a ticket: no due key, no breach instant, no notice; and turning it on again restores them', () => {
    const ticket = opened('URGENT');
    ticket.startSlaClocks(terms(), ctx());
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(at('2026-10-15T10:00:00Z'));
    expect(ticket.followSlaSwitch(false)).toBe(true);
    expect(ticket.slaClocks?.suspended).toBe(true);
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(NO_SLA_DUE);
    expect(slaBreachAtOf(ticket.slaClocks)).toBeNull();
    expect(slaNoticeInstantOf(ticket.slaClocks, { clock: SlaClockName.FIRST_RESPONSE, kind: SlaNoticeKind.BREACHED }, calendar)).toBeNull();
    expect(ticket.followSlaSwitch(false)).toBe(false);
    expect(ticket.followSlaSwitch(true)).toBe(true);
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(at('2026-10-15T10:00:00Z'));
    expect(opened().followSlaSwitch(false)).toBe(false); // no clocks: nothing to suspend
  });
});

// ADR-0135 §2, §3: the product's first-response switch, read when the clocks start and followed by the clocks that run.
describe('the first-response switch of the product (ADR-0135 §2, §3)', () => {
  it('a ticket that enters a product that does not measure the first response gets only the resolution clock', () => {
    const ticket = opened('URGENT');
    expect(ticket.startSlaClocks(terms({ measureFirstResponse: false }), ctx())).toBe(true);
    expect(ticket.slaClocks?.firstResponse).toBeNull();
    expect(ticket.slaClocks?.firstResponseSuspended).toBe(false);
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', targetMinutes: 480 });
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(at('2026-10-15T17:00:00Z')); // the resolution's: the first response would have been 10:00
    expect(slaNoticeInstantOf(ticket.slaClocks, { clock: SlaClockName.FIRST_RESPONSE, kind: SlaNoticeKind.AT_RISK }, calendar)).toBeNull();
  });

  it('a ticket that enters a product that measures it gets both clocks, as before (ADR-0135 §6)', () => {
    const ticket = opened('URGENT');
    ticket.startSlaClocks(terms({ measureFirstResponse: true }), ctx());
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ state: 'RUNNING', targetMinutes: 60 });
    expect(ticket.slaClocks?.firstResponseSuspended).toBe(false);
  });

  it('turning it off suspends the first-response clock, which keeps counting; turning it on lifts it, and a second call changes nothing', () => {
    const ticket = opened('URGENT');
    ticket.startSlaClocks(terms(), ctx());
    expect(ticket.followFirstResponseSwitch(false)).toBe(true);
    expect(ticket.slaClocks?.firstResponseSuspended).toBe(true);
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ state: 'RUNNING', targetMinutes: 60 }); // still counting
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(at('2026-10-15T17:00:00Z')); // left out of the due key
    expect(ticket.followFirstResponseSwitch(false)).toBe(false);
    expect(ticket.followFirstResponseSwitch(true)).toBe(true);
    expect(ticket.slaClocks?.firstResponseSuspended).toBe(false);
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(at('2026-10-15T10:00:00Z'));
    expect(ticket.followFirstResponseSwitch(true)).toBe(false);
  });

  it('changes nothing for a ticket with no first-response clock or with no clocks at all: a ticket created while it was off never gets one', () => {
    const without = opened('URGENT');
    without.startSlaClocks(terms({ measureFirstResponse: false }), ctx());
    expect(without.followFirstResponseSwitch(true)).toBe(false);
    expect(without.slaClocks?.firstResponse).toBeNull();
    expect(opened().followFirstResponseSwitch(false)).toBe(false);
  });

  it('is independent of the suspension of the whole SLA: the clock is live only when neither applies', () => {
    const ticket = opened('URGENT');
    ticket.startSlaClocks(terms(), ctx());
    ticket.followFirstResponseSwitch(false);
    ticket.followSlaSwitch(false);
    ticket.followSlaSwitch(true); // the whole SLA is back: the first response still is not measured
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(at('2026-10-15T17:00:00Z'));
    ticket.followFirstResponseSwitch(true);
    ticket.followSlaSwitch(false); // and the whole SLA off hides both
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(NO_SLA_DUE);
  });
});

// ADR-0135 §4, §5: a ticket whose first-response clock is missing (`null`) or suspended on its own. Nothing builds one yet but a stored snapshot.
describe('a ticket without a live first-response clock (ADR-0135)', () => {
  const FIRST_AT_RISK = { clock: SlaClockName.FIRST_RESPONSE, kind: SlaNoticeKind.AT_RISK } as const;
  const FIRST_BREACHED = { clock: SlaClockName.FIRST_RESPONSE, kind: SlaNoticeKind.BREACHED } as const;
  const RESOLUTION_AT_RISK = { clock: SlaClockName.RESOLUTION, kind: SlaNoticeKind.AT_RISK } as const;
  /** A ticket with both clocks (URGENT: 60 and 480 minutes) whose stored snapshot is then changed, as a ticket stored with the field would come back. */
  function started(change: (sla: NonNullable<Ticket['slaClocks']>) => NonNullable<Ticket['slaClocks']>): Ticket {
    const ticket = opened('URGENT');
    ticket.startSlaClocks(terms(), ctx());
    const snapshot = ticket.toSnapshot();
    return Ticket.fromSnapshot({ ...snapshot, sla: change(snapshot.sla as NonNullable<typeof snapshot.sla>) });
  }
  const withoutClock = () => started((sla) => ({ ...sla, firstResponse: null }));
  const suspendedClock = () => started((sla) => ({ ...sla, firstResponseSuspended: true }));

  it('a missing clock leaves the due key, the breach instant and the notices to the resolution clock', () => {
    const ticket = withoutClock();
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(at('2026-10-15T17:00:00Z'));
    expect(slaBreachAtOf(ticket.slaClocks)).toEqual(at('2026-10-15T17:00:00Z'));
    expect(slaNoticeInstantOf(ticket.slaClocks, FIRST_AT_RISK, calendar)).toBeNull();
    expect(slaNoticeInstantOf(ticket.slaClocks, FIRST_BREACHED, calendar)).toBeNull();
    expect(slaNoticeInstantOf(ticket.slaClocks, RESOLUTION_AT_RISK, calendar)).toEqual(at('2026-10-15T15:00:00Z'));
  });

  it('a suspended clock is left out the same way, while the whole SLA stays on', () => {
    const ticket = suspendedClock();
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(at('2026-10-15T17:00:00Z'));
    expect(slaBreachAtOf(ticket.slaClocks)).toEqual(at('2026-10-15T17:00:00Z'));
    expect(slaNoticeInstantOf(ticket.slaClocks, FIRST_BREACHED, calendar)).toBeNull();
    expect(slaNoticeInstantOf(ticket.slaClocks, RESOLUTION_AT_RISK, calendar)).toEqual(at('2026-10-15T15:00:00Z'));
  });

  it('a missing clock and a met resolution leave no due instant and no breach instant', () => {
    const ticket = withoutClock();
    move(ticket, SOLVED, StatusCategory.SOLVED, '2026-10-15T09:30:00Z');
    keep(ticket, '2026-10-15T09:30:00Z');
    expect(slaDueKeyOf(ticket.slaClocks)).toEqual(NO_SLA_DUE);
    expect(slaBreachAtOf(ticket.slaClocks)).toBeNull();
  });

  it('keepSlaClocks, retargeting, rebasing and the first reply leave a missing clock missing, and still record firstResponseAt', () => {
    const ticket = withoutClock();
    keep(ticket, '2026-10-15T09:20:00Z');
    ticket.recalculateSlaTargets(terms(), later('2026-10-15T09:25:00Z'));
    ticket.retargetSlaForCompany(terms(), later('2026-10-15T09:26:00Z'));
    expect(ticket.rescheduleSlaClocks(terms({ calendarHistory: [{ calendar, until: at('2026-10-15T09:40:00Z') }] }), later('2026-10-15T09:50:00Z'))).toBe(true); // the resolution moves
    expect(ticket.slaClocks?.firstResponse).toBeNull();
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 50 });
    expect(ticket.slaClocks?.noticesSent).toEqual([]);
  });

  it('a suspended clock keeps counting, like the whole-SLA suspension: a pause still pauses it and a resume restores its due instant', () => {
    const ticket = suspendedClock();
    keep(ticket, '2026-10-15T09:20:00Z');
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ state: 'RUNNING', dueAt: at('2026-10-15T10:00:00Z') });
    move(ticket, WAITING, StatusCategory.WAITING_CUSTOMER, '2026-10-15T09:30:00Z');
    keep(ticket, '2026-10-15T09:30:00Z');
    expect(ticket.slaClocks?.firstResponse).toMatchObject({ state: 'PAUSED', elapsedMinutes: 30 });
    expect(ticket.slaClocks?.firstResponseSuspended).toBe(true);
  });

  it('a notice already scheduled for the suspended clock is not sent when it runs, and one of the resolution clock still is', () => {
    const ticket = suspendedClock();
    expect(ticket.noteSlaNotice(FIRST_BREACHED, terms(), later('2026-10-15T10:30:00Z'))).toEqual({ outcome: 'NONE' });
    expect(ticket.pullEvents().filter((event) => event.type === SLA_BREACHED)).toEqual([]);
    expect(withoutClock().noteSlaNotice(FIRST_BREACHED, terms(), later('2026-10-15T10:30:00Z'))).toEqual({ outcome: 'NONE' });
    expect(suspendedClock().noteSlaNotice(RESOLUTION_AT_RISK, terms(), later('2026-10-15T16:00:00Z'))).toEqual({ outcome: 'SENT' });
  });

  it('copies the snapshot with the suspension and a null clock', () => {
    const ticket = withoutClock();
    const copy = ticket.slaClocks;
    expect(copy).toMatchObject({ firstResponse: null, firstResponseSuspended: false });
    expect(ticket.toSnapshot().sla).toEqual(copy);
  });
});
