import { describe, expect, it } from 'vitest';
import { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import type { LocalInterval } from '../../../shared/kernel/business-calendar.js';
import { atRiskFrom, calendarAcross, elapsedAt, meetClock, rebaseClock, SlaClockState, SlaStanding, standingOf, startedClock, steerClock } from '../sla-clock.js';
import type { SlaClockSnapshot } from '../sla-clock.js';

const at = (iso: string): Date => new Date(iso);
const allDay: readonly LocalInterval[] = [{ start: '00:00', end: '24:00' }];
/** Every minute counts: the arithmetic of the clock without the calendar in the way. */
const always = BusinessCalendar.create({ timeZone: 'UTC', weeklySchedule: { MONDAY: allDay, TUESDAY: allDay, WEDNESDAY: allDay, THURSDAY: allDay, FRIDAY: allDay, SATURDAY: allDay, SUNDAY: allDay } }).unwrap();
/** ADR-0058 §8 default, in UTC: Monday to Friday 09:00 to 18:00. Oct 15 2026 is a Thursday. */
const office = BusinessCalendar.defaultIn('UTC').unwrap();

describe('startedClock (ADR-0058 §8: the clock counts from the creation of the ticket)', () => {
  it('runs from the instant given, with nothing elapsed and its due instant in business time', () => {
    expect(startedClock(at('2026-10-15T17:00:00Z'), 120, office)).toEqual({
      targetMinutes: 120,
      elapsedMinutes: 0,
      state: SlaClockState.RUNNING,
      since: at('2026-10-15T17:00:00Z'),
      dueAt: at('2026-10-16T10:00:00Z'), // one hour on Thursday, one on Friday morning
      breachedAt: null,
      metAt: null,
    });
  });

  it('a clock created out of hours is due counting from the next opening', () => {
    expect(startedClock(at('2026-10-17T12:00:00Z'), 60, office).dueAt).toEqual(at('2026-10-19T10:00:00Z')); // Saturday → Monday 10:00
  });
});

describe('steerClock: run, pause and stop by what the ticket is doing (ADR-0058 §3, §8)', () => {
  const running = startedClock(at('2026-10-15T09:00:00Z'), 480, office);

  it('pausing keeps the business minutes it ran and forgets the due instant', () => {
    expect(steerClock(running, 'PAUSE', 480, at('2026-10-15T11:30:00Z'), office)).toEqual({
      ...running,
      elapsedMinutes: 150,
      state: SlaClockState.PAUSED,
      since: at('2026-10-15T11:30:00Z'),
      dueAt: null,
    });
  });

  it('resuming counts the rest of the target from the instant it resumes, and the pause does not count', () => {
    const paused = steerClock(running, 'PAUSE', 480, at('2026-10-15T11:30:00Z'), office);
    const resumed = steerClock(paused, 'RUN', 480, at('2026-10-19T09:00:00Z'), office); // Monday
    expect(resumed).toMatchObject({ elapsedMinutes: 150, state: SlaClockState.RUNNING, since: at('2026-10-19T09:00:00Z'), dueAt: at('2026-10-19T14:30:00Z') });
  });

  it('stopping keeps the minutes too, and resuming a stopped clock goes on from them (a reopened ticket)', () => {
    const stopped = steerClock(running, 'STOP', 480, at('2026-10-15T10:00:00Z'), office);
    expect(stopped).toMatchObject({ elapsedMinutes: 60, state: SlaClockState.STOPPED, dueAt: null, metAt: null });
    expect(steerClock(stopped, 'RUN', 480, at('2026-10-15T12:00:00Z'), office)).toMatchObject({ elapsedMinutes: 60, state: SlaClockState.RUNNING, dueAt: at('2026-10-16T10:00:00Z') }); // 6 h on Thursday, 1 h on Friday
  });

  it('changes nothing, and answers the same clock, when it is already where it is told to be with the same target', () => {
    expect(steerClock(running, 'RUN', 480, at('2026-10-15T12:00:00Z'), office)).toBe(running);
    const paused = steerClock(running, 'PAUSE', 480, at('2026-10-15T11:30:00Z'), office);
    expect(steerClock(paused, 'PAUSE', 480, at('2026-10-16T11:30:00Z'), office)).toBe(paused);
  });

  it('a new target counts from the start of the clock: the elapsed time stays and the due instant moves (ADR-0058 §8, priority change)', () => {
    const retargeted = steerClock(running, 'RUN', 60, at('2026-10-15T09:30:00Z'), office);
    expect(retargeted).toMatchObject({ targetMinutes: 60, elapsedMinutes: 30, state: SlaClockState.RUNNING, dueAt: at('2026-10-15T10:00:00Z') });
    const paused = steerClock(running, 'PAUSE', 480, at('2026-10-15T09:30:00Z'), office);
    expect(steerClock(paused, 'PAUSE', 240, at('2026-10-15T10:00:00Z'), office)).toMatchObject({ targetMinutes: 240, elapsedMinutes: 30, state: SlaClockState.PAUSED, dueAt: null });
  });

  it('keeps the instant it breached across a pause, so a breached clock that resumes is still due when it breached', () => {
    const short = startedClock(at('2026-10-15T09:00:00Z'), 60, always);
    const paused = steerClock(short, 'PAUSE', 60, at('2026-10-15T11:00:00Z'), always);
    expect(paused).toMatchObject({ elapsedMinutes: 120, breachedAt: at('2026-10-15T10:00:00Z') });
    expect(steerClock(paused, 'RUN', 60, at('2026-10-15T12:00:00Z'), always)).toMatchObject({ state: SlaClockState.RUNNING, dueAt: at('2026-10-15T10:00:00Z'), breachedAt: at('2026-10-15T10:00:00Z') });
  });

  it('a target raised above what elapsed is no longer breached; one lowered under it is breached from the instant it changed', () => {
    const short = startedClock(at('2026-10-15T09:00:00Z'), 60, always);
    const paused = steerClock(short, 'PAUSE', 60, at('2026-10-15T11:00:00Z'), always);
    expect(steerClock(paused, 'RUN', 600, at('2026-10-15T12:00:00Z'), always)).toMatchObject({ breachedAt: null, dueAt: at('2026-10-15T20:00:00Z') });
    const long = startedClock(at('2026-10-15T09:00:00Z'), 600, always);
    expect(steerClock(long, 'RUN', 60, at('2026-10-15T11:00:00Z'), always)).toMatchObject({ elapsedMinutes: 120, dueAt: at('2026-10-15T11:00:00Z'), breachedAt: at('2026-10-15T11:00:00Z') });
  });
});

describe('meetClock: the target is met (first response on ReplyDelivered, resolution on SOLVED)', () => {
  it('stops at the instant it was met, counting up to it, and keeps when', () => {
    const running = startedClock(at('2026-10-15T09:00:00Z'), 480, office);
    expect(meetClock(running, at('2026-10-15T09:45:00Z'), office)).toEqual({ ...running, elapsedMinutes: 45, state: SlaClockState.STOPPED, since: at('2026-10-15T09:45:00Z'), dueAt: null, metAt: at('2026-10-15T09:45:00Z') });
  });

  it('a target met late keeps when it breached', () => {
    const running = startedClock(at('2026-10-15T09:00:00Z'), 30, office);
    expect(meetClock(running, at('2026-10-15T09:45:00Z'), office)).toMatchObject({ elapsedMinutes: 45, metAt: at('2026-10-15T09:45:00Z'), breachedAt: at('2026-10-15T09:30:00Z') });
  });

  it('a paused clock met adds nothing for the pause', () => {
    const paused = steerClock(startedClock(at('2026-10-15T09:00:00Z'), 480, office), 'PAUSE', 480, at('2026-10-15T10:00:00Z'), office);
    expect(meetClock(paused, at('2026-10-15T15:00:00Z'), office)).toMatchObject({ elapsedMinutes: 60, state: SlaClockState.STOPPED, metAt: at('2026-10-15T15:00:00Z') });
  });

  it('a delivery older than the last restart counts nothing before that restart', () => {
    const resumed = steerClock(steerClock(startedClock(at('2026-10-15T09:00:00Z'), 480, office), 'PAUSE', 480, at('2026-10-15T10:00:00Z'), office), 'RUN', 480, at('2026-10-15T12:00:00Z'), office);
    expect(meetClock(resumed, at('2026-10-15T11:00:00Z'), office)).toMatchObject({ elapsedMinutes: 60, metAt: at('2026-10-15T11:00:00Z') });
  });
});

describe('standingOf and atRiskFrom (ADR-0058 §4: at risk with a quarter of the target or less left)', () => {
  const clock = startedClock(at('2026-10-15T09:00:00Z'), 100, always);

  it.each([
    ['on time with more than a quarter left', '2026-10-15T10:00:00Z', SlaStanding.ON_TIME],
    ['on time a minute before a quarter is left', '2026-10-15T10:14:00Z', SlaStanding.ON_TIME],
    ['at risk with exactly a quarter left: the instant atRiskFrom names', '2026-10-15T10:15:00Z', SlaStanding.AT_RISK],
    ['at risk with less than a quarter left', '2026-10-15T10:16:00Z', SlaStanding.AT_RISK],
    ['breached at its due instant', '2026-10-15T10:40:00Z', SlaStanding.BREACHED],
  ])('%s', (_, instant, standing) => {
    expect(standingOf(clock, at(instant), always)).toBe(standing);
  });

  it('a paused clock is paused, unless it breached before the pause; a met one is met; a stopped one is stopped', () => {
    expect(standingOf(steerClock(clock, 'PAUSE', 100, at('2026-10-15T09:10:00Z'), always), at('2026-10-16T00:00:00Z'), always)).toBe(SlaStanding.PAUSED);
    expect(standingOf(steerClock(clock, 'PAUSE', 100, at('2026-10-15T11:00:00Z'), always), at('2026-10-16T00:00:00Z'), always)).toBe(SlaStanding.BREACHED);
    expect(standingOf(meetClock(clock, at('2026-10-15T11:00:00Z'), always), at('2026-10-16T00:00:00Z'), always)).toBe(SlaStanding.MET);
    expect(standingOf(steerClock(clock, 'STOP', 100, at('2026-10-15T09:10:00Z'), always), at('2026-10-16T00:00:00Z'), always)).toBe(SlaStanding.STOPPED);
  });

  it('atRiskFrom: the instant a running clock has a quarter of its target left; none for a clock that is not running', () => {
    expect(atRiskFrom(clock, always)).toEqual(at('2026-10-15T10:15:00Z'));
    expect(standingOf(clock, atRiskFrom(clock, always) as Date, always)).toBe(SlaStanding.AT_RISK); // the two agree at the boundary
    const late = steerClock(steerClock(clock, 'PAUSE', 100, at('2026-10-15T10:30:00Z'), always), 'RUN', 100, at('2026-10-15T12:00:00Z'), always);
    expect(atRiskFrom(late, always)).toEqual(at('2026-10-15T12:00:00Z'));
    expect(atRiskFrom(steerClock(clock, 'PAUSE', 100, at('2026-10-15T09:10:00Z'), always), always)).toBeNull();
  });

  it('elapsedAt counts the running stretch up to the instant asked, in business minutes', () => {
    const paused: SlaClockSnapshot = steerClock(startedClock(at('2026-10-15T17:00:00Z'), 600, office), 'PAUSE', 600, at('2026-10-16T10:00:00Z'), office);
    expect(elapsedAt(paused, at('2026-10-20T00:00:00Z'), office)).toBe(120);
    expect(elapsedAt(startedClock(at('2026-10-15T17:00:00Z'), 600, office), at('2026-10-16T10:00:00Z'), office)).toBe(120);
  });
});

describe('calendarAcross and rebaseClock: a calendar change applies to the time still to run (ADR-0059 §3)', () => {
  // Until Thursday 12:00 every minute counted; from then on only the office hours do.
  const changedAt = at('2026-10-15T12:00:00Z');
  const across = calendarAcross(always, changedAt, office);

  it('counts the time before the change with the calendar it replaced and the time after with the new one', () => {
    expect(across.businessMinutesBetween(at('2026-10-15T08:00:00Z'), at('2026-10-15T20:00:00Z'))).toBe(4 * 60 + 6 * 60);
    expect(across.businessMinutesBetween(at('2026-10-15T13:00:00Z'), at('2026-10-15T14:00:00Z'))).toBe(60);
    expect(across.businessMinutesBetween(at('2026-10-14T20:00:00Z'), at('2026-10-14T21:00:00Z'))).toBe(60); // Wednesday night: the old calendar counted it
  });

  it('adds minutes across the change: the old calendar up to it, the new one after', () => {
    expect(across.addBusinessMinutes(at('2026-10-15T11:00:00Z'), 30)).toEqual(at('2026-10-15T11:30:00Z'));
    expect(across.addBusinessMinutes(at('2026-10-15T11:00:00Z'), 120)).toEqual(at('2026-10-15T13:00:00Z'));
    expect(across.addBusinessMinutes(at('2026-10-15T17:00:00Z'), 120)).toEqual(at('2026-10-16T10:00:00Z'));
  });

  it('rebaseClock keeps the minutes a running clock counted and computes its due instant from now with the calendar in force; nothing for a clock that is not running', () => {
    const running = startedClock(at('2026-10-15T08:00:00Z'), 900, always); // due 23:00 on the old calendar
    const rebased = rebaseClock(running, at('2026-10-15T13:00:00Z'), across);
    expect(rebased).toMatchObject({ state: 'RUNNING', elapsedMinutes: 300, since: at('2026-10-15T13:00:00Z'), dueAt: at('2026-10-16T14:00:00Z') }); // 10 h left: 13-18, then Friday 09-14
    const paused = steerClock(running, 'PAUSE', 900, at('2026-10-15T10:00:00Z'), always);
    expect(rebaseClock(paused, at('2026-10-15T13:00:00Z'), across)).toBe(paused);
  });
});

describe('meetClock when the met instant is earlier than the last change of the clock (the effects of a delivery run after it)', () => {
  it('a clock paused after the delivery counts only up to the delivery: no time after it, no breach that never happened', () => {
    const running = startedClock(at('2026-10-15T09:00:00Z'), 90, office);
    const paused = steerClock(running, 'PAUSE', 90, at('2026-10-15T11:00:00Z'), office); // breached at 10:30 by then
    expect(paused.breachedAt).toEqual(at('2026-10-15T10:30:00Z'));
    expect(meetClock(paused, at('2026-10-15T10:00:00Z'), office)).toMatchObject({ elapsedMinutes: 60, state: 'STOPPED', metAt: at('2026-10-15T10:00:00Z'), breachedAt: null });
    expect(standingOf(meetClock(paused, at('2026-10-15T10:00:00Z'), office), at('2026-10-15T12:00:00Z'), office)).toBe(SlaStanding.MET);
  });

  it('a clock stopped after the delivery counts only up to the delivery too', () => {
    const stopped = steerClock(startedClock(at('2026-10-15T09:00:00Z'), 480, office), 'STOP', 480, at('2026-10-15T12:00:00Z'), office);
    expect(meetClock(stopped, at('2026-10-15T09:45:00Z'), office)).toMatchObject({ elapsedMinutes: 45, metAt: at('2026-10-15T09:45:00Z') });
  });
});
