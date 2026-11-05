import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { GREETING_KEYS, greetingKey, greetingSlot } from '../greeting';

/** A local date and time: the greeting reads the browser's own clock, so the tests build it from local parts and never depend on the time zone of the machine. */
const at = (day: number, hour: number, minute = 0): Date => new Date(2026, 10, day, hour, minute); // November 2026: the 2nd is a Monday, the 6th a Friday, the 8th a Sunday
const WEDNESDAY = 4;
const MONDAY = 2;
const FRIDAY = 6;
const SUNDAY = 8;
const first = (): number => 0;
const last = (): number => 0.999_999;

describe('the slot of the day a greeting belongs to', () => {
  it.each([
    [0, 0, 'night'],
    [5, 59, 'night'],
    [6, 0, 'morning'],
    [11, 59, 'morning'],
    [12, 0, 'midday'],
    [14, 59, 'midday'],
    [15, 0, 'afternoon'],
    [19, 59, 'afternoon'],
    [20, 0, 'evening'],
    [23, 59, 'evening'],
  ])('%i:%i is %s', (hour, minute, slot) => {
    expect(greetingSlot(at(WEDNESDAY, hour, minute))).toBe(slot);
  });
});

describe('the greeting of the sign-in', () => {
  it.each([
    [0, 0, 'auth.greeting.night.upEarly', 'auth.greeting.night.onCall'],
    [5, 59, 'auth.greeting.night.upEarly', 'auth.greeting.night.onCall'],
    [6, 0, 'auth.greeting.morning.goodMorning', 'auth.greeting.morning.letsGo'],
    [11, 59, 'auth.greeting.morning.goodMorning', 'auth.greeting.morning.letsGo'],
    [12, 0, 'auth.greeting.midday.lunch', 'auth.greeting.midday.halfway'],
    [14, 59, 'auth.greeting.midday.lunch', 'auth.greeting.midday.halfway'],
    [15, 0, 'auth.greeting.afternoon.goodAfternoon', 'auth.greeting.afternoon.howIsItGoing'],
    [19, 59, 'auth.greeting.afternoon.goodAfternoon', 'auth.greeting.afternoon.howIsItGoing'],
    [20, 0, 'auth.greeting.evening.ticketNight', 'auth.greeting.evening.nightShift'],
    [23, 59, 'auth.greeting.evening.ticketNight', 'auth.greeting.evening.nightShift'],
  ])('at %i:%i picks among the phrases of its slot, from the first to the last', (hour, minute, lowest, highest) => {
    expect(greetingKey(at(WEDNESDAY, hour, minute), first)).toBe(lowest);
    expect(greetingKey(at(WEDNESDAY, hour, minute), last)).toBe(highest);
  });

  it('picks the middle phrase for a draw in the middle', () => {
    expect(greetingKey(at(WEDNESDAY, 9), () => 0.5)).toBe('auth.greeting.morning.coffee');
  });

  it('stays inside the list for a random source that answers 1 or more', () => {
    expect(greetingKey(at(WEDNESDAY, 9), () => 1)).toBe('auth.greeting.morning.letsGo');
  });

  it('says «new week» all Monday morning, whatever the draw, and nothing special before or after it', () => {
    expect(greetingKey(at(MONDAY, 6, 0), first)).toBe('auth.greeting.special.mondayMorning');
    expect(greetingKey(at(MONDAY, 11, 59), last)).toBe('auth.greeting.special.mondayMorning');
    expect(greetingKey(at(MONDAY, 5, 59), first)).toBe('auth.greeting.night.upEarly');
    expect(greetingKey(at(MONDAY, 12, 0), first)).toBe('auth.greeting.midday.lunch');
  });

  it('says «almost the weekend» all Friday afternoon, whatever the draw, and nothing special before or after it', () => {
    expect(greetingKey(at(FRIDAY, 15, 0), first)).toBe('auth.greeting.special.fridayAfternoon');
    expect(greetingKey(at(FRIDAY, 19, 59), last)).toBe('auth.greeting.special.fridayAfternoon');
    expect(greetingKey(at(FRIDAY, 14, 59), first)).toBe('auth.greeting.midday.lunch');
    expect(greetingKey(at(FRIDAY, 20, 0), first)).toBe('auth.greeting.evening.ticketNight');
  });

  it('keeps the specials to their own day', () => {
    expect(greetingKey(at(SUNDAY, 9), first)).toBe('auth.greeting.morning.goodMorning');
    expect(greetingKey(at(WEDNESDAY, 16), first)).toBe('auth.greeting.afternoon.goodAfternoon');
  });

  it('only answers keys both catalogs have', () => {
    const lookup = (catalog: unknown, key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog);
    expect(GREETING_KEYS.length).toBe(17);
    for (const key of GREETING_KEYS) {
      expect(typeof lookup(es, key), `es ${key}`).toBe('string');
      expect(typeof lookup(en, key), `en ${key}`).toBe('string');
    }
  });
});
