import { describe, expect, it } from 'vitest';
import { academyEn, academyEs, translateAcademy } from '../academy-messages.js';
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

  // ADR-0095 section 7: fixed copy, with no placeholder, so it can never name the new request or its product.
  it('tells in both locales that a request moved to another support team, naming nothing', () => {
    expect(translate('es', 'errors.CONVERSATION_MOVED')).toBe(
      'Esta consulta pasó a otro equipo de soporte y ya no recibe mensajes. Tu texto sigue aquí: envíalo desde el producto que corresponde.',
    );
    expect(translate('en', 'errors.CONVERSATION_MOVED')).toBe(
      'This request moved to another support team and no longer takes messages. Your text is still here: send it from the product it belongs to.',
    );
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
    expect(keysOf(academyEn).sort()).toEqual(keysOf(academyEs).sort());
  });

  // ADR-0170 §8: the academy has a catalog of its own, which the widget's file does not carry, and reads the shared one too.
  it("answers the academy with its own copy and with everybody's", () => {
    expect(translateAcademy('es', 'academy.allCourses', { count: '12' })).toBe('Ver los 12 cursos');
    expect(translateAcademy('en', 'academy.search')).toBe('Search the academy');
    expect(translateAcademy('en', 'common.retry')).toBe(translate('en', 'common.retry'));
    expect(keysOf(academyEs).filter((key) => keysOf(es).includes(key))).toEqual([]);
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
    const written = [...keysOf(es), ...keysOf(academyEs)] as Array<Parameters<typeof translateAcademy>[1]>;
    expect(written.filter((key) => voseo.test(translateAcademy('es', key)))).toEqual([]);
  });

  it('has no empty text in either language', () => {
    for (const key of [...keysOf(es), ...keysOf(academyEs)] as Array<Parameters<typeof translateAcademy>[1]>) {
      for (const locale of ['es', 'en'] as const) expect(translateAcademy(locale, key).trim(), key).not.toBe('');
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
