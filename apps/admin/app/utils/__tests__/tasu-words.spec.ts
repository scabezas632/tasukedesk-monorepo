import { TasuCategory } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import en from '../../../i18n/locales/en.json';
import es from '../../../i18n/locales/es.json';
import { GREETING_KEYS } from '../greeting';
import { TASU_CATEGORIES } from '../tasu';
import { TASU_MOMENTS, tasuGreetingKey, tasuLineKey, tasuLineKeys } from '../tasu-words';

const lookup = (catalog: unknown, key: string): unknown => key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], catalog);
const DRESSED = TASU_CATEGORIES.filter((category) => category !== TasuCategory.general);
/** Local days: the line follows the calendar of whoever reads. */
const on = (day: number, hour = 9): Date => new Date(2026, 10, day, hour);

/** ADR-0190: what Tasu says beside a message of the panel, in the words of the category it is dressed for. */
describe('what Tasu says at a moment', () => {
  it('says nothing dressed as General, at any moment', () => {
    for (const moment of TASU_MOMENTS) expect(tasuLineKey(TasuCategory.general, moment, on(2)), moment).toBeUndefined();
  });

  it('keeps one line all day long and changes it the next day where a moment has several, so an empty inbox does not repeat itself', () => {
    const said = [2, 3, 4, 5].map((day) => tasuLineKey(TasuCategory.construction, 'allClear', on(day)));
    expect(tasuLineKey(TasuCategory.construction, 'allClear', on(2, 23))).toBe(said[0]);
    expect(new Set(said.slice(0, 3)).size).toBe(3);
    expect(said[3], 'and starts again').toBe(said[0]);
  });

  it('says the same line every day where a moment has only one', () => {
    expect(tasuLineKey(TasuCategory.construction, 'noResults', on(2))).toBe(tasuLineKey(TasuCategory.construction, 'noResults', on(3)));
  });
});

describe('the greeting of the sign-in in the words of a category', () => {
  it('is the usual one for General', () => {
    expect(tasuGreetingKey(TasuCategory.general, 'auth.greeting.morning.coffee')).toBe('auth.greeting.morning.coffee');
  });

  it('is the version of that same greeting for another category', () => {
    expect(tasuGreetingKey(TasuCategory.construction, 'auth.greeting.morning.coffee')).toBe('tasu.construction.greeting.morning.coffee');
  });
});

describe.each(DRESSED)('the words of %s', (category) => {
  it.each([
    ['es', es],
    ['en', en],
  ] as const)('has every line and every greeting in %s', (_, catalog) => {
    for (const key of [...tasuLineKeys(category), ...GREETING_KEYS.map((greeting) => tasuGreetingKey(category, greeting))]) {
      expect(lookup(catalog, key), key).toEqual(expect.stringMatching(/\S/));
    }
  });
});
