import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { publicPageLevelSchema, publicPageOptionsSchema } from '../public-pages.js';
import {
  brandLevelSchema,
  brandOptionsSchema,
  organizationBrandSchema,
  productBrandSchema,
  organizationWidgetAppearanceSchema,
  productWidgetAppearanceSchema,
  publicWidgetAppearanceSchema,
  resolvedWidgetAppearanceSchema,
  widgetAppearanceLevelSchema,
  widgetAppearanceOptionsSchema,
  widgetContrastWarningSchema,
  widgetContrastWarningsSchema,
} from '../widget-appearance.js';

const colors = { accent: '#1e3a8a', accentInk: '#ffffff', ink: '#111827', surface: '#ffffff', edge: '#868991', headerBackground: '#1e3a8a', headerInk: '#ffffff' };
const resolved = {
  colors: { light: colors, dark: { ...colors, accent: '#a5b4fc' } },
  radius: 10,
  font: 'brand',
  variant: 'case',
  tasu: true,
  seal: true,
  theme: 'light',
  logo: { light: null, dark: null },
  tasuCategory: 'general',
};

describe('widget appearance (ADR-0107 §15, §22)', () => {
  describe('options (the admin PUT body)', () => {
    it('accepts an empty body: every option inherits', () => {
      expect(widgetAppearanceOptionsSchema.parse({})).toEqual({});
    });

    it('accepts every option and lower-cases colours', () => {
      const parsed = widgetAppearanceOptionsSchema.parse({
        colors: { light: { accent: '#0F766E' }, dark: { headerInk: '#FFFFFF' } },
        radius: 24,
        font: 'host',
        variant: 'chat',
        tasu: false,
        seal: false,
        theme: 'auto',
        logo: { light: 'abc_123', dark: 'def-456' },
      });
      expect(parsed.colors?.light?.accent).toBe('#0f766e');
      expect(parsed.colors?.dark?.headerInk).toBe('#ffffff');
      expect(parsed.radius).toBe(24);
    });

    it('drops empty colour and logo groups, as the API does: an empty group sets nothing', () => {
      expect(widgetAppearanceOptionsSchema.parse({ colors: { light: {}, dark: {} }, logo: {} })).toStrictEqual({});
      expect(widgetAppearanceOptionsSchema.parse({ colors: {} })).toStrictEqual({});
      expect(widgetAppearanceOptionsSchema.parse({ radius: 3, colors: { light: { accent: '#0F766E' }, dark: {} } })).toStrictEqual({ radius: 3, colors: { light: { accent: '#0f766e' } } });
    });

    it.each([
      { radius: 25 },
      { radius: 2.5 },
      { font: 'serif' },
      { variant: 'bubble' },
      { theme: 'sepia' },
      { tasu: 'off' },
      { colors: { light: { accent: '#fff' } } },
      { colors: { light: { shadow: '#000000' } } },
      { colors: { sepia: {} } },
      { logo: { light: '../x' } },
      { logo: { light: '' } },
      { extra: true },
    ])('rejects %j', (body) => {
      expect(widgetAppearanceOptionsSchema.safeParse(body).success).toBe(false);
    });
  });

  describe('resolved appearance (the API output)', () => {
    it('parses a fully populated appearance', () => {
      expect(resolvedWidgetAppearanceSchema.parse(resolved)).toEqual(resolved);
    });

    it('requires every option', () => {
      expect(resolvedWidgetAppearanceSchema.safeParse({ ...resolved, radius: undefined }).success).toBe(false);
      expect(resolvedWidgetAppearanceSchema.safeParse({ ...resolved, colors: { light: colors, dark: { accent: '#a5b4fc' } } }).success).toBe(false);
    });

    it('carries a logo reference or null per theme', () => {
      expect(resolvedWidgetAppearanceSchema.parse({ ...resolved, logo: { light: 'abc', dark: 'abc' } }).logo).toEqual({ light: 'abc', dark: 'abc' });
    });
  });

  describe('the admin views (ADR-0107 §17, §22)', () => {
    const level = { colors: { light: { accent: '#0f766e' } }, radius: 4 };

    const warning = { theme: 'dark', pair: 'ink/surface', ratio: 2.1, required: 4.5, field: 'colors.dark.ink', suggestion: '#9ca3af' };

    it('reads a product: its own options, the organization options, the resolved appearance and its contrast warnings', () => {
      const view = { options: level, organization: { variant: 'chat' }, brand: level, organizationBrand: { radius: 2 }, resolved, contrastWarnings: [warning] };
      expect(productWidgetAppearanceSchema.parse(view)).toEqual(view);
      const empty = { options: {}, organization: {}, brand: {}, organizationBrand: {}, resolved, contrastWarnings: [] };
      expect(productWidgetAppearanceSchema.parse(empty)).toEqual(empty);
      expect(productWidgetAppearanceSchema.safeParse({ options: {}, organization: {}, brand: {}, organizationBrand: {}, resolved }).success).toBe(false);
    });

    it('reads the organization: its options, the resolved appearance, its warnings and the inheriting products below their contrast', () => {
      const view = {
        options: level,
        brand: {},
        resolved,
        contrastWarnings: [],
        productContrastWarnings: [{ productId: '019a0000-0000-7000-8000-0000000000a1', productName: 'iBuilder', contrastWarnings: [warning] }],
      };
      expect(organizationWidgetAppearanceSchema.parse(view)).toEqual(view);
      expect(organizationWidgetAppearanceSchema.safeParse({ options: level, brand: {}, resolved, contrastWarnings: [] }).success).toBe(false);
    });

    it('reads the brand of a product and of the organization: colours, radius, logos and the category of Tasu only (ADR-0163 §1, ADR-0185)', () => {
      const brand = { colors: resolved.colors, radius: resolved.radius, logo: resolved.logo, tasuCategory: 'construction' };
      const view = { options: level, organization: {}, resolved: brand, contrastWarnings: [warning] };
      expect(productBrandSchema.parse(view)).toEqual(view);
      expect(productBrandSchema.safeParse({ ...view, options: { theme: 'dark' } }).success).toBe(false);
      const organization = { options: {}, resolved: brand, contrastWarnings: [], productContrastWarnings: [] };
      expect(organizationBrandSchema.parse(organization)).toEqual(organization);
      expect(brandOptionsSchema.parse({ colors: { light: { accent: '#0F766E' }, dark: {} } })).toEqual({ colors: { light: { accent: '#0f766e' } } });
      expect(brandOptionsSchema.safeParse({ font: 'host' }).success).toBe(false);
    });

    it('has the highlight only in the brand, optional in what it resolves to, with what is written on it (ADR-0182 §1)', () => {
      const chosen = { colors: { light: { highlight: '#ffc53d' } } };
      expect(brandOptionsSchema.parse({ colors: { light: { highlight: '#FFC53D' }, dark: {} } })).toEqual(chosen);
      expect(brandLevelSchema.parse(chosen)).toEqual(chosen);
      for (const schema of [widgetAppearanceOptionsSchema, widgetAppearanceLevelSchema, publicPageOptionsSchema, publicPageLevelSchema]) expect(schema.safeParse(chosen).success).toBe(false);
      const highlighted = { ...resolved, colors: { ...resolved.colors, light: { ...colors, highlight: '#ffc53d', highlightInk: '#111827' } } };
      expect(resolvedWidgetAppearanceSchema.parse(highlighted)).toEqual(highlighted);
      const pairs = ['highlight/headerBackground', 'highlightInk/highlight'].map((pair) => ({ ...warning, pair, field: 'colors.dark.highlight' }));
      expect(widgetContrastWarningsSchema.parse(pairs)).toEqual(pairs);
    });

    it('has the category of Tasu only in the brand, one of the known ones, decided in what it resolves to (ADR-0185 §1)', () => {
      const chosen = { tasuCategory: 'construction' };
      expect(brandOptionsSchema.parse(chosen)).toEqual(chosen);
      expect(brandLevelSchema.parse(chosen)).toEqual(chosen);
      expect(brandOptionsSchema.parse({ tasuCategory: 'general' })).toEqual({ tasuCategory: 'general' }); // a product may go back to it over its organization
      for (const schema of [brandOptionsSchema, brandLevelSchema]) expect(schema.safeParse({ tasuCategory: 'space' }).success).toBe(false);
      for (const schema of [widgetAppearanceOptionsSchema, widgetAppearanceLevelSchema, publicPageOptionsSchema, publicPageLevelSchema]) expect(schema.safeParse(chosen).success).toBe(false);
      expect(resolvedWidgetAppearanceSchema.safeParse({ ...resolved, tasuCategory: undefined }).success).toBe(false);
    });

    it('keeps a level as stored: lower-case colours only and no unknown option', () => {
      expect(widgetAppearanceLevelSchema.safeParse({ colors: { light: { accent: '#0F766E' } } }).success).toBe(false);
      expect(widgetAppearanceLevelSchema.safeParse({ size: 3 }).success).toBe(false);
    });

    it('describes a level without a transform, so the output side can be documented', () => {
      expect(() => z.toJSONSchema(widgetAppearanceLevelSchema, { io: 'output' })).not.toThrow();
      expect(() => z.toJSONSchema(productWidgetAppearanceSchema, { io: 'output' })).not.toThrow();
    });

    it('describes the PUT body by its input side: the options object', () => {
      const document = z.toJSONSchema(widgetAppearanceOptionsSchema, { io: 'input' }) as { $ref?: string; $defs?: Record<string, { type?: string; properties?: Record<string, unknown> }> };
      expect(document.$ref).toBe('#/$defs/WidgetAppearanceOptions');
      const body = document.$defs?.['WidgetAppearanceOptions'];
      expect(body?.type).toBe('object');
      expect(Object.keys(body?.properties ?? {}).sort()).toEqual(['colors', 'font', 'logo', 'radius', 'seal', 'tasu', 'theme', 'variant']);
    });
  });

  describe('the contrast warnings (ADR-0107 §20, §22, ADR-0119)', () => {
    const violation = { theme: 'dark', pair: 'ink/surface', ratio: 2.1, required: 4.5, field: 'colors.dark.ink', suggestion: '#9ca3af' };

    it('describes a resolved pair below its ratio, the customer tint included', () => {
      expect(widgetContrastWarningSchema.parse(violation)).toEqual(violation);
      const tint = { ...violation, pair: 'ink/customerTint' };
      expect(widgetContrastWarningSchema.parse(tint)).toEqual(tint);
    });

    it.each([
      ['an unknown pair', { ...violation, pair: 'ink/accent' }],
      ['an unknown theme', { ...violation, theme: 'auto' }],
      ['a field that is not an editable colour', { ...violation, field: 'colors.dark.surface' }],
      ['a field outside the colours', { ...violation, field: 'radius' }],
      ['a suggestion that is not #rrggbb in lower case', { ...violation, suggestion: '#9CA3AF' }],
      ['no field', { theme: 'dark', pair: 'ink/surface', ratio: 2.1, required: 4.5, suggestion: '#9ca3af' }],
      ['no suggestion', { theme: 'dark', pair: 'ink/surface', ratio: 2.1, required: 4.5, field: 'colors.dark.ink' }],
    ])('rejects %s', (_, bad) => {
      expect(widgetContrastWarningSchema.safeParse(bad).success).toBe(false);
    });
  });

  describe('publicWidgetAppearanceSchema (ADR-0107 §18)', () => {
    const body = { ...resolved, logo: { light: null, dark: null }, productName: 'Billing' };

    it('is the resolved appearance with a logo URL or null per theme', () => {
      expect(publicWidgetAppearanceSchema.parse(body)).toEqual(body);
      const withLogo = { ...body, logo: { light: 'https://desk.example.com/v1/widget/logos/abc.png', dark: null } };
      expect(publicWidgetAppearanceSchema.parse(withLogo)).toEqual(withLogo);
    });

    it('never carries an internal logo reference, an id or anything undeclared', () => {
      expect(publicWidgetAppearanceSchema.safeParse({ ...body, logo: { light: 'logo-ref-1', dark: null } }).success).toBe(false);
      expect(publicWidgetAppearanceSchema.parse({ ...body, productId: '019a0000-0000-7000-8000-0000000000a1', configuredBy: 'x' })).toEqual(body);
    });

    it('names the product (the logo\'s alt text, the header without a logo, ADR-0107 §21): required and never blank', () => {
      expect(publicWidgetAppearanceSchema.safeParse({ ...body, productName: undefined }).success).toBe(false);
      expect(publicWidgetAppearanceSchema.safeParse({ ...body, productName: '' }).success).toBe(false);
    });

    it('bounds the name at 100 characters counted as the domain counts them, in code points, so a name of emoji fits', () => {
      const emoji = '\u{1F600}'; // one code point, two UTF-16 units
      expect(publicWidgetAppearanceSchema.safeParse({ ...body, productName: emoji.repeat(100) }).success).toBe(true);
      expect(publicWidgetAppearanceSchema.safeParse({ ...body, productName: `${'a'.repeat(99)}${emoji}` }).success).toBe(true);
      expect(publicWidgetAppearanceSchema.safeParse({ ...body, productName: emoji.repeat(101) }).success).toBe(false);
      expect(publicWidgetAppearanceSchema.safeParse({ ...body, productName: 'a'.repeat(101) }).success).toBe(false);
    });
  });
});
