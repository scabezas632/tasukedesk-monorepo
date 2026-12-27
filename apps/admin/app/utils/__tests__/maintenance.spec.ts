import { beforeAll, describe, expect, it } from 'vitest';
import type { BulletinSchedule } from '@tasuke/sdk';
import { i18n, setLocale } from '../../test-support/setup';
import { setDisplayTimeZone } from '../format';
import type { BulletinStage, MaintenanceWindow } from '../bulletins';
import { daysUntil, maintenanceLine, momentOn, overdue, seenDayBefore, unseenUntil, untilWords, windowLength, windowProblems, windowWords, zoneCity } from '../maintenance';

const ZONE = 'America/Santiago';
beforeAll(() => setDisplayTimeZone(ZONE));

/** 26 December 2026, 11:00 in Santiago. */
const NOW = Date.parse('2026-12-26T14:00:00.000Z');
const schedule = (startsAt: string | null, endsAt: string | null): BulletinSchedule => ({ startsAt, endsAt, visibleFrom: null });
const saturday = schedule('2027-01-03T01:00:00.000Z', '2027-01-03T02:30:00.000Z');
const saying = (now = NOW) => ({ t: i18n.global.t as (key: string, named?: Record<string, unknown>) => string, locale: i18n.global.locale.value, now });

describe('when a maintenance is, in words', () => {
  it.each([
    ['its day and its hours', saturday, NOW, 'sábado 2 de enero, 22:00 a 23:30'],
    ['«hoy» on its day', saturday, Date.parse('2027-01-02T14:00:00.000Z'), 'hoy, 22:00 a 23:30'],
    ['the hour it ends when that is after midnight', schedule('2027-01-03T01:00:00.000Z', '2027-01-03T05:00:00.000Z'), NOW, 'sábado 2 de enero, 22:00 a 02:00'],
    ['the day it ends too, from 24 hours on', schedule('2027-01-03T01:00:00.000Z', '2027-01-04T01:00:00.000Z'), NOW, 'sábado 2 de enero, 22:00 al domingo 3 de enero, 22:00'],
    ['only its start while the end is not known', schedule('2027-01-03T01:00:00.000Z', null), NOW, 'sábado 2 de enero, 22:00'],
    ['nothing while its start is not known', schedule(null, null), NOW, ''],
  ])('says %s', (_, when, now, words) => {
    expect(windowWords(when, saying(now))).toBe(words);
  });

  it('says a moment inside a sentence, in both languages', () => {
    expect(momentOn('2027-01-03T01:00:00.000Z', saying())).toBe('el sábado 2 de enero, 22:00');
    expect(momentOn('2027-01-03T01:00:00.000Z', saying(Date.parse('2027-01-02T14:00:00.000Z')))).toBe('hoy, 22:00');
    setLocale('en');
    expect(momentOn('2027-01-03T01:00:00.000Z', saying())).toBe('on Saturday, January 2, 22:00');
    expect(windowWords(saturday, saying())).toBe('Saturday, January 2, 22:00 to 23:30');
    setLocale('es');
  });

  it('says until when it goes on, with the day when that is not today', () => {
    expect(untilWords(saturday.endsAt!, saying(Date.parse('2027-01-03T01:10:00.000Z')))).toBe('hasta las 23:30');
    expect(untilWords(saturday.endsAt!, saying())).toBe('hasta el sábado 2 de enero, 23:30');
  });

  it('says what it is with its hours, or alone while a draft has none', () => {
    expect(maintenanceLine(saturday, saying())).toBe('Mantención, sábado 2 de enero, 22:00 a 23:30');
    expect([maintenanceLine(schedule(null, null), saying()), maintenanceLine(null, saying())]).toEqual(['Mantención', 'Mantención']);
  });

  it('says how long it lasts, once it does', () => {
    expect([windowLength(saturday), windowLength(schedule(saturday.startsAt, saturday.startsAt)), windowLength(schedule(null, saturday.endsAt))]).toEqual(['1 h 30 min', undefined, undefined]);
  });

  it('names the time zone by its city', () => {
    expect([zoneCity('America/Santiago'), zoneCity('America/Argentina/Buenos_Aires'), zoneCity('UTC')]).toEqual(['Santiago', 'Buenos Aires', 'UTC']);
  });
});

describe('whose hour passed', () => {
  const start = Date.parse(saturday.startsAt!);
  const end = Date.parse(saturday.endsAt!);
  it.each([
    ['nothing before it starts', 'SCHEDULED', start - 1, undefined],
    ['its start, while it is still «Programada»', 'SCHEDULED', start, 'START'],
    ['nothing while it goes on', 'IN_PROGRESS', start, undefined],
    ['its end, while it is not «Terminada»', 'IN_PROGRESS', end, 'END'],
    ['its end too when nobody started it', 'SCHEDULED', end, 'END'],
    ['nothing once it finished', 'FINISHED', end, undefined],
  ] as const)('says %s', (_, stage, now, expected) => {
    expect(overdue({ stage, schedule: saturday }, now)).toBe(expected);
  });

  it('never says it of an incident', () => {
    expect(overdue({ stage: 'IDENTIFIED', schedule: null }, end)).toBeUndefined();
  });
});

describe('since when it is told', () => {
  const day = '2027-01-01T03:00:00.000Z';
  const told = (visibleFrom: string | null, stages: BulletinStage[], closedAt: string | null = null) => ({
    schedule: { ...saturday, visibleFrom },
    updates: stages.map((stage, index) => ({ id: String(index), stage, text: '', at: day, author: { agentId: 'a1', displayName: null }, editedAt: null })),
    closedAt,
  });
  it.each<[string, ReturnType<typeof told>, number, string | undefined]>([
    ['the day chosen, until it comes', told(day, ['SCHEDULED']), Date.parse(day) - 1, day],
    ['nothing from that day on', told(day, ['SCHEDULED']), Date.parse(day), undefined],
    ['nothing of one seen since it was published', told(null, ['SCHEDULED']), NOW, undefined],
    ['nothing of one that began before that day', told(day, ['SCHEDULED', 'IN_PROGRESS', 'SCHEDULED']), NOW, undefined],
    ['that day for ever, when it closed before it', told(day, ['SCHEDULED', 'FINISHED'], '2026-12-30T12:00:00.000Z'), Date.parse('2027-02-01T00:00:00.000Z'), day],
    ['nothing when it closed after it', told(day, ['SCHEDULED', 'FINISHED'], '2027-01-01T12:00:00.000Z'), Date.parse('2027-02-01T00:00:00.000Z'), undefined],
  ])('answers %s', (_, bulletin, now, expected) => {
    expect(unseenUntil(bulletin, now)).toBe(expected);
  });

  it('counts the days left on the calendar of the agent', () => {
    expect([daysUntil('2027-01-02', NOW, ZONE), daysUntil('2026-12-26', NOW, ZONE), daysUntil('2026-12-25', NOW, ZONE), daysUntil('', NOW, ZONE)]).toEqual([7, 0, -1, undefined]);
    // 23:30 of the 26th in Santiago is already the 27th in UTC.
    expect(daysUntil('2026-12-27', Date.parse('2026-12-27T02:30:00.000Z'), ZONE)).toBe(1);
  });

  it('offers the day before it, and never one that passed', () => {
    expect([seenDayBefore('2027-01-02', NOW, ZONE), seenDayBefore('2026-12-26', NOW, ZONE), seenDayBefore('', NOW, ZONE)]).toEqual(['2027-01-01', '2026-12-26', '']);
  });
});

describe('what a window cannot say', () => {
  const hours = (over: Partial<MaintenanceWindow> = {}): MaintenanceWindow => ({ day: '2027-01-02', from: '22:00', to: '23:30', endDay: null, seenDay: null, ...over });
  const none = { day: '', from: '', to: '' };

  it.each<[string, MaintenanceWindow, ReturnType<typeof windowProblems>]>([
    ['nothing when it is whole', hours(), {}],
    ['nothing of a draft that says none of it', hours(none), {}],
    ['the hour a day needs to be kept', hours({ from: '', to: '' }), { from: 'required' }],
    ['the day the hours need to be kept', hours({ day: '' }), { day: 'required' }],
    ['the other day it ends on, and its hour', hours({ endDay: '', to: '' }), { endDay: 'required', to: 'required' }],
    ['an end that is not after the start', hours({ endDay: '2027-01-02', to: '21:00' }), { endDay: 'endsBefore' }],
    ['the day it is seen from', hours({ ...none, seenDay: '' }), { seenDay: 'required' }],
    ['a day it is seen from after it starts', hours({ seenDay: '2027-01-03' }), { seenDay: 'seenLate' }],
    ['nothing of one seen from its own day', hours({ seenDay: '2027-01-02' }), {}],
    ['nothing of an end that passed, in a draft', hours({ day: '2026-12-20' }), {}],
  ])('says %s', (_, form, problems) => {
    expect(windowProblems(form, ZONE)).toEqual(problems);
  });

  it('asks for every hour, and for an end to come, to publish it', () => {
    expect(windowProblems(hours(none), ZONE, { whole: true, after: NOW })).toEqual({ day: 'required', from: 'required', to: 'required' });
    expect(windowProblems(hours({ day: '2026-12-26', from: '09:00', to: '10:59' }), ZONE, { whole: true, after: NOW })).toEqual({ to: 'past' });
    expect(windowProblems(hours({ day: '2026-12-26', from: '09:00', to: '11:01' }), ZONE, { whole: true, after: NOW })).toEqual({});
    expect(windowProblems(hours({ day: '2026-12-20', to: '' }), ZONE, { whole: true })).toEqual({ to: 'required' }); // a published one is corrected though it began
  });
});
