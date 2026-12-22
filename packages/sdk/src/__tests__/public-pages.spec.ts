import { describe, expect, it } from 'vitest';
import { DEFAULT_PUBLIC_PAGES, DEFAULT_WIDGET_APPEARANCE, MAX_PUBLIC_PAGE_TEXT, MAX_PUBLIC_PAGE_TITLE, PUBLIC_PAGE_TEXT_LIMITS, resolvePublicPages } from '../index.js';

/** ADR-0163 §3, §5: the preview of the panel resolves the public pages as the API does. */
describe('resolvePublicPages', () => {
  it('is the Tasuke look and texts with nothing set at any level, frozen', () => {
    expect(resolvePublicPages({ product: {}, organization: {} })).toEqual(DEFAULT_PUBLIC_PAGES);
    expect(DEFAULT_PUBLIC_PAGES).toMatchObject({
      colors: DEFAULT_WIDGET_APPEARANCE.colors,
      radius: DEFAULT_WIDGET_APPEARANCE.radius,
      theme: 'light',
      header: 'band',
      background: 'tint',
      rating: 'faces',
      logo: { light: null, dark: null },
    });
    expect(DEFAULT_PUBLIC_PAGES.texts).toEqual({
      es: {
        surveyQuestion: '¿Cómo te atendimos?',
        surveyThanks: 'Tu opinión nos ayuda a mejorar.',
        formTitle: 'Completa tu solicitud',
        formIntro: 'Necesitamos estos datos para avanzar.',
        footer: 'Si tienes dudas, responde al correo que recibiste.',
      },
      en: {
        surveyQuestion: 'How did we help you?',
        surveyThanks: 'Your feedback helps us improve.',
        formTitle: 'Complete your request',
        formIntro: 'We need these details to move forward.',
        footer: 'If you have any questions, reply to the e-mail you received.',
      },
    });
    expect(Object.isFrozen(DEFAULT_PUBLIC_PAGES.texts.es)).toBe(true);
  });

  it('lets the closest level win: the pages of the product, its brand, the pages of the organization, its brand', () => {
    const levels = { product: {}, productBrand: { radius: 2 }, organization: { radius: 3, header: 'logo', rating: 'numbers' }, organizationBrand: { radius: 4 } } as const;
    expect(resolvePublicPages({ ...levels, product: { radius: 1, header: 'name' } })).toMatchObject({ radius: 1, header: 'name', rating: 'numbers' });
    expect(resolvePublicPages(levels).radius).toBe(2);
    expect(resolvePublicPages({ ...levels, productBrand: {} }).radius).toBe(3);
    expect(resolvePublicPages({ ...levels, productBrand: {}, organization: {} }).radius).toBe(4);
  });

  it('inherits each text of each language on its own', () => {
    const { texts } = resolvePublicPages({ product: { texts: { es: { footer: 'Del producto' } } }, organization: { texts: { es: { footer: 'De la organización', formTitle: 'Tus datos' }, en: { footer: 'Ours' } } } });
    expect(texts.es).toEqual({ ...DEFAULT_PUBLIC_PAGES.texts.es, footer: 'Del producto', formTitle: 'Tus datos' });
    expect(texts.en).toEqual({ ...DEFAULT_PUBLIC_PAGES.texts.en, footer: 'Ours' });
  });

  it('names the characters each text may have', () => {
    expect([MAX_PUBLIC_PAGE_TITLE, MAX_PUBLIC_PAGE_TEXT]).toEqual([120, 300]);
    expect(PUBLIC_PAGE_TEXT_LIMITS).toEqual({ surveyQuestion: 120, surveyThanks: 300, formTitle: 120, formIntro: 300, footer: 300 });
  });
});
