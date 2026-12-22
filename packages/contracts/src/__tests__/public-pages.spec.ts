import { describe, expect, it } from 'vitest';
import { organizationPublicPagesSchema, productPublicPagesSchema, publicPageOptionsSchema } from '../index.js';

const palette = { accent: '#1e3a8a', accentInk: '#ffffff', ink: '#111827', surface: '#ffffff', edge: '#858a92', headerBackground: '#1e3a8a', headerInk: '#ffffff' };
const texts = { surveyQuestion: '¿Qué tal?', surveyThanks: 'Gracias.', formTitle: 'Falta poco', formIntro: 'Necesitamos esto.', footer: 'Escríbenos.' };
const resolved = { colors: { light: palette, dark: palette }, radius: 10, logo: { light: null, dark: null }, theme: 'light', header: 'band', background: 'tint', rating: 'faces', texts: { es: texts, en: texts } };

describe('the public pages (ADR-0163 §5)', () => {
  it('takes every option and replaces any value of the brand, dropping the groups left empty', () => {
    const body = { colors: { light: { accent: '#0F766E' }, dark: {} }, radius: 4, theme: 'auto', header: 'logo', background: 'brand', rating: 'numbers', texts: { es: { footer: ' Escríbenos. ' }, en: {} } };
    expect(publicPageOptionsSchema.parse(body)).toEqual({ ...body, colors: { light: { accent: '#0f766e' } }, texts: { es: { footer: 'Escríbenos.' } } });
    expect(publicPageOptionsSchema.parse({ texts: { es: {} }, colors: {} })).toEqual({});
  });

  it.each([
    [{ header: 'big' }], [{ background: 'photo' }], [{ rating: 'stars' }], [{ theme: 'sepia' }], [{ variant: 'chat' }], [{ texts: { fr: { footer: 'Salut' } } }], [{ texts: { es: { error: 'No' } } }],
    [{ texts: { es: { footer: '  ' } } }], [{ texts: { es: { formTitle: 'a'.repeat(121) } } }], [{ texts: { es: { formIntro: 'a'.repeat(301) } } }],
  ])('refuses %j', (body) => {
    expect(publicPageOptionsSchema.safeParse(body).success).toBe(false);
  });

  it('answers the levels, what they resolve to and the contrast warnings', () => {
    const level = { header: 'name', texts: { en: { footer: 'Reply to us.' } } };
    const product = { options: level, organization: {}, brand: { radius: 4 }, organizationBrand: {}, resolved, contrastWarnings: [] };
    expect(productPublicPagesSchema.parse(product)).toEqual(product);
    const organization = { options: {}, brand: {}, resolved, contrastWarnings: [] };
    expect(organizationPublicPagesSchema.parse(organization)).toEqual(organization);
    expect(organizationPublicPagesSchema.safeParse({ ...organization, options: { tasu: true } }).success).toBe(false);
  });
});
