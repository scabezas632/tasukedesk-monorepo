import { describe, expect, it } from 'vitest';
import type { CustomerLanguage } from '../../../../shared/kernel/reply-settings.js';
import { elapsedWords, statusPageTimes } from '../status-page-times.js';

const AT = new Date('2026-12-27T13:42:30.000Z'); // 10:42 in Chile
const LATE = new Date('2026-12-28T02:05:00.000Z'); // 23:05 of the same day there
const chile = (locale: CustomerLanguage) => statusPageTimes(locale, 'America/Santiago', AT);

/** ADR-0173 §8: a page writes every hour in one zone, and says which one. */
describe('the times of a status page', () => {
  it('writes the hour and the day of its zone, in the language of the page', () => {
    const [es, en] = [chile('es'), chile('en')];
    expect([es.clock(AT), es.shortDay(AT), es.day(AT), es.weekday(AT)]).toEqual(['10:42', '27 dic', '27 de diciembre', 'domingo 27 de diciembre']);
    expect([en.clock(AT), en.shortDay(AT), en.day(AT), en.weekday(AT)]).toEqual(['10:42\u00a0AM', 'Dec 27', 'December 27', 'Sunday, December 27']);
    expect([es.clock(LATE), es.shortDay(LATE), en.clock(LATE)]).toEqual(['23:05', '27 dic', '11:05\u00a0PM']);
  });

  it('knows two moments of one day there, whatever the day is in UTC', () => {
    const { sameDay } = chile('es');
    expect([sameDay(AT, LATE), sameDay(LATE, new Date('2026-12-28T04:00:00.000Z'))]).toEqual([true, false]);
  });

  it('names a day by how many ago it was there, also across a change of the clock', () => {
    expect([chile('es').daysAgo(0), chile('es').daysAgo(9), chile('en').daysAgo(89)]).toEqual(['27 dic', '18 dic', 'Sep 29']);
    // Half an hour before midnight in New York, whose clock went back on the 1st of November: 57 times 24 hours before it was past midnight there.
    expect(statusPageTimes('en', 'America/New_York', new Date('2026-12-28T04:30:00.000Z')).daysAgo(57)).toBe('Oct 31');
  });

  it('cuts the date of a calendar into its month, its day and its day of the week', () => {
    const start = new Date('2027-01-03T01:00:00.000Z'); // 22:00 of the 2nd
    expect(chile('es').leaf(start)).toEqual({ month: 'ENE', day: '2', weekday: 'sábado' });
    expect(chile('en').leaf(start)).toEqual({ month: 'JAN', day: '2', weekday: 'Saturday' });
  });

  it('names a month alone while there is one of that name, and with its year from a year before', () => {
    const { month } = chile('es');
    expect([month(AT), month(new Date('2026-01-05T12:00:00.000Z')), month(new Date('2025-12-05T12:00:00.000Z'))]).toEqual(['Diciembre', 'Enero', 'Diciembre de 2025']);
    expect(chile('en').month(AT)).toBe('December');
  });

  it.each([
    ['America/Santiago', 'hora de Chile', 'Chile Time'],
    ['America/Bogota', 'hora de Colombia', 'Colombia Time'],
    ['UTC', 'UTC', 'UTC'],
    ['Etc/UTC', 'UTC', 'UTC'],
    ['Etc/GMT+3', 'GMT-03:00', 'GMT-03:00'],
  ])('calls the zone %s as people do', (zone, es, en) => {
    expect([statusPageTimes('es', zone, AT).zone, statusPageTimes('en', zone, AT).zone]).toEqual([es, en]);
  });

  it.each([[-5000, '0 min'], [59_999, '0 min'], [48 * 60_000, '48 min'], [125 * 60_000, '2 h 5 min'], [180 * 60_000, '3 h'], [27 * 3_600_000 + 60_000, '1 d 3 h'], [48 * 3_600_000, '2 d']])('says that %d ms are «%s»', (milliseconds, words) => {
    expect(elapsedWords(milliseconds)).toBe(words);
  });
});
