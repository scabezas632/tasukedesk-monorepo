import { describe, expect, it } from 'vitest';
import { atRiskFrom, SlaStanding, standingOf, startedClock } from '../sla-clock.js';
import type { ClockCalendar } from '../sla-clock.js';

const everyMinute: ClockCalendar = {
  businessMinutesBetween: (from, to) => Math.max(0, (to.getTime() - from.getTime()) / 60_000),
  addBusinessMinutes: (from, minutes) => new Date(from.getTime() + minutes * 60_000),
};
const T0 = new Date('2026-10-15T09:00:00.000Z');
const at = (minutes: number): Date => new Date(T0.getTime() + minutes * 60_000);

/** ADR-0058 §4: at risk once a quarter of the target or less is left; the badge and the at-risk notice agree on the instant. */
describe('the at-risk boundary', () => {
  const clock = startedClock(T0, 100, everyMinute);

  it.each([
    ['on time with more than a quarter left', 74, SlaStanding.ON_TIME],
    ['at risk with exactly a quarter left', 75, SlaStanding.AT_RISK],
    ['at risk with less than a quarter left', 76, SlaStanding.AT_RISK],
    ['breached at its due instant', 100, SlaStanding.BREACHED],
  ])('%s', (_, minutes, standing) => {
    expect(standingOf(clock, at(minutes), everyMinute)).toBe(standing);
  });

  it('is at risk from the very instant the at-risk notice is due', () => {
    const from = atRiskFrom(clock, everyMinute) as Date;
    expect(from).toEqual(at(75));
    expect(standingOf(clock, from, everyMinute)).toBe(SlaStanding.AT_RISK);
  });
});
