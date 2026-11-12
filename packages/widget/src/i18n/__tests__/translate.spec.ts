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
    expect(translate('es', 'thread.you')).toBe('Tú escribiste');
    expect(translate('en', 'thread.you')).toBe('You wrote');
  });

  it('fills named parameters', () => {
    expect(translate('es', 'newTicket.sent.title', { number: 'OBR-1042' })).toBe('Enviamos tu consulta OBR-1042');
    expect(translate('en', 'newTicket.sent.title', { number: 'OBR-1042' })).toBe('We sent your request OBR-1042');
  });

  it('keeps a placeholder it was not given, so a missing value is visible instead of silently empty', () => {
    expect(translate('es', 'newTicket.sent.title')).toBe('Enviamos tu consulta {number}');
  });

  it('has the same keys in both languages', () => {
    expect(keysOf(en).sort()).toEqual(keysOf(es).sort());
  });

  // The copy is neutral Spanish (tú, never vos): no voseo forms such as «tenés», «escribí» or «mirá». `\b` is ASCII-only in JavaScript, so a form that ends in an
  // accented vowel would never match it: the boundaries are Unicode letters instead (`\p{L}`, with the `u` flag).
  const VOSEO_FORMS = ['vos', 'tenés', 'podés', 'querés', 'sabés', 'escribí', 'escribinos', 'mirá', 'fijate', 'hacé', 'decí', 'contanos', 'elegí', 'revisá', 'esperá', 'volvé', 'probá', 'enviá', 'ingresá'] as const;
  const voseo = new RegExp(`(?<!\\p{L})(${VOSEO_FORMS.join('|')})(?!\\p{L})`, 'iu');

  it.each(VOSEO_FORMS)('the voseo guard catches «%s», also first in a sentence and before punctuation', (form) => {
    const capitalized = `${form.charAt(0).toUpperCase()}${form.slice(1)}`;
    expect(voseo.test(`Si ${form} algo, avísanos.`)).toBe(true);
    expect(voseo.test(`${capitalized}: es aquí.`)).toBe(true);
    expect(voseo.test(`Listo, ${form}.`)).toBe(true);
  });

  it('the voseo guard leaves neutral Spanish alone, also words that contain a voseo form', () => {
    for (const neutral of ['Escríbenos cuando quieras.', 'Puedes revisar lo que enviaste.', 'Tienes una respuesta.', 'Elige el más cercano.', 'Vosotros no.', 'Envía tu consulta.', 'Espera un momento.']) {
      expect(voseo.test(neutral), neutral).toBe(false);
    }
  });

  it('writes Spanish without voseo', () => {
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
