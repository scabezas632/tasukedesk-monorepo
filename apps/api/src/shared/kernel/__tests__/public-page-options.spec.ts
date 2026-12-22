import { describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { changedPublicPageOptions, DEFAULT_PUBLIC_PAGES, MAX_PUBLIC_PAGE_TEXT, MAX_PUBLIC_PAGE_TITLE, parsePublicPageOptions, resolvePublicPages } from '../public-page-options.js';
import type { PublicPageOptions } from '../public-page-options.js';
import { DEFAULT_WIDGET_APPEARANCE } from '../widget-appearance.js';

const pages = (input: unknown): PublicPageOptions => expectOk(parsePublicPageOptions(input));
const problemOf = (input: unknown) => parsePublicPageOptions(input).unwrapErr();

describe('one level of the public pages (ADR-0163 §5)', () => {
  it('takes its own options and replaces any value of the brand', () => {
    const input = {
      colors: { light: { accent: '#0F766E' } }, radius: 4, logo: { light: 'sun' }, theme: 'auto', header: 'logo', background: 'brand', rating: 'numbers',
      texts: { es: { surveyQuestion: '¿Qué tal?' }, en: { footer: 'Reply to us.' } },
    };
    expect(pages(input)).toEqual({ ...input, colors: { light: { accent: '#0f766e' } } });
  });

  it('writes a text as one paragraph and drops a language with none', () => {
    expect(pages({ texts: { es: { formIntro: '  Hola,\n\n  sigue\taquí. ' }, en: {} } })).toEqual({ texts: { es: { formIntro: 'Hola, sigue aquí.' } } });
    expect(pages({ texts: { es: {} } })).toEqual({});
  });

  it('keeps what looks like HTML or a placeholder as the text it is: the page escapes it', () => {
    expect(pages({ texts: { es: { footer: '<b>{{ticket}}</b>' } } })).toEqual({ texts: { es: { footer: '<b>{{ticket}}</b>' } } });
  });

  it.each([
    ['surveyQuestion', MAX_PUBLIC_PAGE_TITLE], ['formTitle', MAX_PUBLIC_PAGE_TITLE], ['surveyThanks', MAX_PUBLIC_PAGE_TEXT], ['formIntro', MAX_PUBLIC_PAGE_TEXT], ['footer', MAX_PUBLIC_PAGE_TEXT],
  ])('takes up to its limit of characters in %s', (text, limit) => {
    expect(parsePublicPageOptions({ texts: { es: { [text]: '😀'.repeat(limit) } } }).isOk()).toBe(true);
    expect(problemOf({ texts: { es: { [text]: 'a'.repeat(limit + 1) } } })).toEqual({ field: `texts.es.${text}`, reason: 'INVALID_TEXT' });
  });

  it.each([
    [{ header: 'big' }, 'header', 'INVALID_OPTION'],
    [{ background: 'photo' }, 'background', 'INVALID_OPTION'],
    [{ rating: 'stars' }, 'rating', 'INVALID_OPTION'],
    [{ theme: 'sepia' }, 'theme', 'INVALID_THEME'],
    [{ radius: 99 }, 'radius', 'INVALID_RADIUS'],
    [{ texts: { es: { footer: '   ' } } }, 'texts.es.footer', 'INVALID_TEXT'],
    [{ texts: { es: { footer: 'a\u0000b' } } }, 'texts.es.footer', 'INVALID_TEXT'],
    [{ texts: { es: { footer: 7 } } }, 'texts.es.footer', 'INVALID_TEXT'],
    [{ texts: { fr: { footer: 'Salut' } } }, 'texts', 'UNKNOWN_FIELD'],
    [{ texts: { es: { error: 'No' } } }, 'texts.es', 'UNKNOWN_FIELD'],
    [{ variant: 'chat' }, 'publicPages', 'UNKNOWN_FIELD'],
    ['blue', 'publicPages', 'MALFORMED'],
  ])('refuses %j without naming the value', (input, field, reason) => {
    expect(problemOf(input)).toEqual({ field, reason });
  });

  it('names what changed, never a text', () => {
    const before = pages({ radius: 4, header: 'logo', texts: { es: { footer: 'Uno' } } });
    expect(changedPublicPageOptions(before, pages({ radius: 4, theme: 'dark', texts: { es: { footer: 'Dos' } } }))).toEqual(['theme', 'header', 'texts']);
    expect(changedPublicPageOptions(before, before)).toEqual([]);
  });
});

describe('what a public page shows (ADR-0163 §3, §5)', () => {
  const nothing = { product: {}, organization: {} };

  it('is the Tasuke look when nobody configured it', () => {
    expect(resolvePublicPages(nothing)).toEqual({
      colors: DEFAULT_WIDGET_APPEARANCE.colors, radius: DEFAULT_WIDGET_APPEARANCE.radius, logo: { light: null, dark: null }, theme: 'light', header: 'band', background: 'tint', rating: 'faces',
      texts: {
        es: {
          surveyQuestion: '¿Cómo te atendimos?', surveyThanks: 'Tu opinión nos ayuda a mejorar.', formTitle: 'Completa tu solicitud', formIntro: 'Necesitamos estos datos para avanzar.',
          footer: 'Si tienes dudas, responde al correo que recibiste.',
        },
        en: {
          surveyQuestion: 'How did we help you?', surveyThanks: 'Your feedback helps us improve.', formTitle: 'Complete your request', formIntro: 'We need these details to move forward.',
          footer: 'If you have any questions, reply to the e-mail you received.',
        },
      },
    });
    expect(DEFAULT_PUBLIC_PAGES).toEqual(resolvePublicPages(nothing));
  });

  it.each([
    ['the pages of the product', {}, 1],
    ['then its brand', { product: {} }, 2],
    ['then the pages of the organization', { product: {}, productBrand: {} }, 3],
    ['then its brand', { product: {}, productBrand: {}, organization: {} }, 4],
  ])('%s', (_, without, radius) => {
    const levels = { product: pages({ radius: 1 }), productBrand: { radius: 2 }, organization: pages({ radius: 3 }), organizationBrand: { radius: 4 } };
    expect(resolvePublicPages({ ...levels, ...without }).radius).toBe(radius);
  });

  it('inherits each option, and each text of each language, on its own', () => {
    const resolved = resolvePublicPages({
      product: pages({ header: 'name', texts: { es: { footer: 'Del producto' } } }),
      organization: pages({ header: 'logo', background: 'surface', rating: 'numbers', theme: 'dark', texts: { es: { footer: 'De la organización', formTitle: 'Falta poco' }, en: { footer: 'From the organization' } } }),
    });
    expect(resolved).toMatchObject({ header: 'name', background: 'surface', rating: 'numbers', theme: 'dark' });
    expect(resolved.texts.es).toMatchObject({ footer: 'Del producto', formTitle: 'Falta poco', surveyQuestion: '¿Cómo te atendimos?' });
    expect(resolved.texts.en).toMatchObject({ footer: 'From the organization', formTitle: 'Complete your request' });
  });
});
