import { describe, expect, it } from 'vitest';
import { en, es } from '../messages.js';
import { resolveLocale, translate } from '../translate.js';

/** Every leaf key of a catalog, dotted. */
function keysOf(catalog: object, prefix = ''): string[] {
  return Object.entries(catalog).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : keysOf(value as object, `${prefix}${key}.`),
  );
}

describe('translate', () => {
  it('speaks Spanish by default and English on request', () => {
    expect(translate('es', 'thread.you')).toBe('Tú');
    expect(translate('en', 'thread.you')).toBe('You');
  });

  it('fills named parameters', () => {
    expect(translate('es', 'newTicket.created', { number: 'OBR-1042' })).toBe('Enviamos tu consulta OBR-1042.');
    expect(translate('en', 'newTicket.created', { number: 'OBR-1042' })).toBe('We sent your request OBR-1042.');
  });

  it('keeps a placeholder it was not given, so a missing value is visible instead of silently empty', () => {
    expect(translate('es', 'newTicket.created')).toBe('Enviamos tu consulta {number}.');
  });

  it('has the same keys in both languages', () => {
    expect(keysOf(en).sort()).toEqual(keysOf(es).sort());
  });

  // The copy is neutral Spanish (tú, never vos): no voseo forms such as «tenés», «escribí» or «mirá».
  it('writes Spanish without voseo', () => {
    const voseo = /\b(vos|tenés|podés|querés|sabés|escribí|escribinos|mirá|fijate|hacé|decí|contanos|elegí|revisá|esperá|volvé|probá|enviá|ingresá)\b/i;
    expect(keysOf(es).filter((key) => voseo.test(translate('es', key as Parameters<typeof translate>[1])))).toEqual([]);
  });

  it('has no empty text in either language', () => {
    for (const catalog of [es, en]) {
      for (const key of keysOf(catalog)) {
        expect(translate(catalog === es ? 'es' : 'en', key as Parameters<typeof translate>[1]).trim(), key).not.toBe('');
      }
    }
  });
});

describe('resolveLocale', () => {
  it.each([
    [null, 'es'],
    ['', 'es'],
    ['es', 'es'],
    ['es-CL', 'es'],
    ['en', 'en'],
    ['EN-us', 'en'],
    ['fr', 'es'],
  ] as const)('reads lang=%j as %s', (lang, locale) => {
    expect(resolveLocale(lang)).toBe(locale);
  });
});
