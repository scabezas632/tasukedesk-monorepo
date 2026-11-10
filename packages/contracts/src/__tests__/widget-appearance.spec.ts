import { describe, expect, it } from 'vitest';
import { resolvedWidgetAppearanceSchema, widgetAppearanceOptionsSchema } from '../widget-appearance.js';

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
});
