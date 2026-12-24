import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { slaOn } from '../../../../test/fakes/fake-ticketing-ports.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../shared/kernel/status-category.js';
import { Ticket } from '../ticket.js';
import type { TicketSnapshot } from '../ticket.js';
import { TicketNumber } from '../ticket-number.js';
import type { SlaStatusStep } from '../ticket-sla.js';

const at = (time: string): Date => new Date(`2026-10-15T${time}:00Z`);
const ON = slaOn({ pauseOnHold: true });
const OFF = slaOn();
const opened: SlaStatusStep = { type: 'OPENED', at: at('09:00') };
const moved = (time: string, from: StatusCategory, to: StatusCategory): SlaStatusStep => ({ type: 'MOVED', at: at(time), from, to });

/** A ticket opened at 09:00 with clocks that never paused on hold, now in `category` since `since`; every minute is business time. */
function aTicketIn(category: StatusCategory, since: string, overrides: (snapshot: TicketSnapshot) => Partial<TicketSnapshot> = () => ({})): Ticket {
  const clock = new FakeClock(at('09:00'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ticket = expectOk(
    Ticket.open(
      { number: expectOk(TicketNumber.of('IBU', 1)), productId: '00000000-0000-7000-8000-0000000000aa', ownerTeamId: '00000000-0000-7000-8000-0000000000b1', statusId: '00000000-0000-7000-8000-0000000000c1', workflowVersion: 1, source: 'WEB', contactId: '00000000-0000-7000-8000-0000000000cc', contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null }, firstMessageId: new FakeIdGenerator().next(), firstMessageBody: 'Help' },
      contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
    ),
  );
  ticket.startSlaClocks(OFF, contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const snapshot = ticket.toSnapshot();
  const state = { ...(snapshot.state as Extract<TicketSnapshot['state'], { type: 'PRODUCT' }>), statusCategory: category };
  return Ticket.fromSnapshot({ ...snapshot, state, statusChangedAt: at(since), ...overrides(snapshot) });
}

const ctxAt = (time: string) =>
  new DefaultDomainContextFactory(new FakeClock(at(time)), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('Ticket.followHoldPause (ADR-0168)', () => {
  it('pauses a ticket on hold at once and keeps only the time spent in NEW and OPEN (S10)', () => {
    const ticket = aTicketIn(StatusCategory.ON_HOLD, '10:00');
    const history = [opened, moved('10:00', StatusCategory.NEW, StatusCategory.ON_HOLD)];
    expect(ticket.followHoldPause(ON, history, ctxAt('12:00'))).toBe('CHANGED');
    expect(ticket.slaClocks).toMatchObject({ pauseOnHoldFollowed: true, resolution: { state: 'PAUSED', elapsedMinutes: 60, dueAt: null }, firstResponse: { state: 'PAUSED', elapsedMinutes: 60 } });
  });

  it('gives back the on-hold time of a ticket already back in OPEN and moves its due instant (S10, S13)', () => {
    const ticket = aTicketIn(StatusCategory.OPEN, '11:00');
    const history = [opened, moved('10:00', StatusCategory.NEW, StatusCategory.ON_HOLD), moved('11:00', StatusCategory.ON_HOLD, StatusCategory.OPEN)];
    ticket.followHoldPause(ON, history, ctxAt('12:00'));
    // 1620 minutes of target, 120 spent outside the hold: 1500 left from 12:00.
    expect(ticket.slaClocks?.resolution).toMatchObject({ state: 'RUNNING', elapsedMinutes: 120, since: at('12:00'), dueAt: new Date('2026-10-16T13:00:00Z') });
  });

  it.each([
    ['removes the breach of a clock that is no longer past its target, re-arming its notices', '17:30', false, []],
    ['keeps the breach of a clock that is still past its target and its handled notice', '23:00', true, ['FIRST_RESPONSE.BREACHED']],
  ])('%s', (_, readAt, breached, noticesSent) => {
    // NORMAL first response: 480 minutes, on hold from 10:00 to 11:00.
    const ticket = aTicketIn(StatusCategory.OPEN, '11:00', (snapshot) => ({ sla: { ...snapshot.sla!, noticesSent: ['FIRST_RESPONSE.BREACHED'] } }));
    const history = [opened, moved('10:00', StatusCategory.NEW, StatusCategory.ON_HOLD), moved('11:00', StatusCategory.ON_HOLD, StatusCategory.OPEN)];
    ticket.followHoldPause(ON, history, ctxAt(readAt));
    expect(ticket.slaClocks?.firstResponse?.breachedAt !== null).toBe(breached);
    expect(ticket.slaClocks?.noticesSent).toEqual(noticesSent);
  });

  it('does not give back twice the hold a marked customer-reply pause already left out (S12)', () => {
    // NEW 09-10, ON_HOLD 10-12 with the clock paused by the marked reply from 11:00: it counted 120 minutes, 60 of them on hold.
    const ticket = aTicketIn(StatusCategory.OPEN, '12:00', (snapshot) => ({
      sla: { ...snapshot.sla!, resolution: { ...snapshot.sla!.resolution, elapsedMinutes: 120, since: at('12:00') } },
    }));
    const history = [opened, moved('10:00', StatusCategory.NEW, StatusCategory.ON_HOLD), moved('12:00', StatusCategory.ON_HOLD, StatusCategory.OPEN)];
    ticket.followHoldPause(ON, history, ctxAt('12:00'));
    expect(ticket.slaClocks?.resolution.elapsedMinutes).toBe(60);
  });

  it.each([
    ['solved', StatusCategory.SOLVED],
    ['closed', StatusCategory.CLOSED],
  ])('never touches a %s ticket (S10)', (_, category) => {
    const ticket = aTicketIn(category, '10:00');
    const before = ticket.toSnapshot();
    expect(ticket.followHoldPause(ON, [opened], ctxAt('12:00'))).toBe('UNCHANGED');
    expect(ticket.toSnapshot()).toEqual(before);
  });

  it('never touches a discarded ticket (S10)', () => {
    const ticket = aTicketIn(StatusCategory.OPEN, '10:00', () => ({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: at('10:00'), previous: null } }));
    const before = ticket.toSnapshot();
    expect(ticket.followHoldPause(ON, [opened], ctxAt('12:00'))).toBe('UNCHANGED');
    expect(ticket.toSnapshot()).toEqual(before);
  });

  const hold = [opened, moved('10:00', StatusCategory.NEW, StatusCategory.ON_HOLD)];
  it.each([
    ['has no opening', hold.slice(1), {}],
    ['has a gap', [opened, moved('10:00', StatusCategory.OPEN, StatusCategory.ON_HOLD)], {}],
    ['is too long to read', null, {}],
    ['belongs to an imported ticket', hold, { importedFrom: 'ZENDESK' as const }],
    ['names an import', [...hold, { type: 'IMPORTED' as const, at: at('10:00') }], {}],
    ['ends in another category than the ticket', [opened, moved('10:00', StatusCategory.NEW, StatusCategory.OPEN)], {}],
  ])('only pauses from now on when the history %s (S11)', (_, history, overrides) => {
    const ticket = aTicketIn(StatusCategory.ON_HOLD, '10:00', () => overrides);
    expect(ticket.followHoldPause(ON, history, ctxAt('12:00'))).toBe('CHANGED_NO_REFUND');
    expect(ticket.slaClocks).toMatchObject({ pauseOnHoldFollowed: true, resolution: { state: 'PAUSED', elapsedMinutes: 180 } });
  });

  it('counts the time in triage and leaves out the time discarded', () => {
    const ticket = aTicketIn(StatusCategory.OPEN, '12:00');
    const history: SlaStatusStep[] = [opened, { type: 'TRIAGED', at: at('09:30') }, { type: 'DISCARDED', at: at('10:00') }, { type: 'RESTORED', at: at('11:00') }, moved('12:00', StatusCategory.NEW, StatusCategory.OPEN)];
    ticket.followHoldPause(ON, history, ctxAt('12:00'));
    expect(ticket.slaClocks?.resolution.elapsedMinutes).toBe(120); // 09-10 and 11-12
  });

  it('waits for a history that has not caught up with the last change, and settles without a refund after the grace', () => {
    const ticket = aTicketIn(StatusCategory.ON_HOLD, '10:00');
    const before = ticket.toSnapshot();
    expect(ticket.followHoldPause(ON, [opened], ctxAt('10:01'))).toBe('HISTORY_LAGGING');
    expect(ticket.toSnapshot()).toEqual(before);
    expect(ticket.followHoldPause(ON, [opened], ctxAt('12:00'))).toBe('CHANGED_NO_REFUND');
  });

  it('changes nothing the second time (S12)', () => {
    const ticket = aTicketIn(StatusCategory.ON_HOLD, '10:00');
    ticket.followHoldPause(ON, hold, ctxAt('12:00'));
    const before = ticket.toSnapshot();
    expect(ticket.followHoldPause(ON, hold, ctxAt('13:00'))).toBe('UNCHANGED');
    expect(ticket.toSnapshot()).toEqual(before);
  });

  it('runs the paused clocks again from now when turned off, taking nothing back (S12)', () => {
    const ticket = aTicketIn(StatusCategory.ON_HOLD, '10:00');
    ticket.followHoldPause(ON, hold, ctxAt('12:00'));
    expect(ticket.followHoldPause(OFF, [], ctxAt('13:00'))).toBe('CHANGED');
    expect(ticket.slaClocks).toMatchObject({ pauseOnHoldFollowed: false, resolution: { state: 'RUNNING', elapsedMinutes: 60, since: at('13:00') } });
  });

  it('reaches a ticket solved while the pause was turned off and reopened after it, when it is turned on again (S10)', () => {
    // The walk that turned it off never touched the solved ticket, which still says it follows the pause.
    const ticket = aTicketIn(StatusCategory.ON_HOLD, '11:00', (snapshot) => ({ sla: { ...snapshot.sla!, pauseOnHoldFollowed: true } }));
    ticket.keepSlaClocks(OFF, ctxAt('11:00')); // reopened, and put on hold: its clock runs there
    expect(ticket.slaClocks).toMatchObject({ pauseOnHoldFollowed: false, resolution: { state: 'RUNNING' } });
    const history = [opened, moved('10:00', StatusCategory.NEW, StatusCategory.SOLVED), moved('10:30', StatusCategory.SOLVED, StatusCategory.OPEN), moved('11:00', StatusCategory.OPEN, StatusCategory.ON_HOLD)];
    expect(ticket.followHoldPause(ON, history, ctxAt('12:00'))).toBe('CHANGED');
    expect(ticket.slaClocks).toMatchObject({ pauseOnHoldFollowed: true, resolution: { state: 'PAUSED', elapsedMinutes: 90 } });
  });

  it('keeps what a met first response had (S13)', () => {
    const ticket = aTicketIn(StatusCategory.ON_HOLD, '10:00');
    const snapshot = ticket.toSnapshot();
    const met = { ...snapshot.sla!.firstResponse!, state: 'STOPPED' as const, elapsedMinutes: 600, dueAt: null, breachedAt: at('17:00'), metAt: at('19:00') };
    const answered = Ticket.fromSnapshot({ ...snapshot, sla: { ...snapshot.sla!, firstResponse: met } });
    answered.followHoldPause(ON, hold, ctxAt('20:00'));
    expect(answered.slaClocks?.firstResponse).toEqual(met);
  });

  it('starts new clocks already following the product value, and keeping them never loses it', () => {
    const clocks = aTicketIn(StatusCategory.NEW, '09:00').toSnapshot();
    const fresh = Ticket.fromSnapshot({ ...clocks, sla: null });
    fresh.startSlaClocks(ON, ctxAt('09:00'));
    fresh.keepSlaClocks(ON, ctxAt('10:00'));
    fresh.pauseSlaUntilCustomerWrites();
    expect(fresh.slaClocks?.pauseOnHoldFollowed).toBe(true);
  });
});
