import { resolvedWidgetAppearanceSchema, widgetAppearanceOptionsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { InvalidWidgetAppearanceError } from '../../../products/domain/product.errors.js';
import { contrastRatio, parseHexColor } from '../color-contrast.js';
import type { WidgetAppearanceOptions } from '../widget-appearance.js';
import {
  canonicalJson,
  contrastWarnings,
  DEFAULT_WIDGET_APPEARANCE,
  parseWidgetAppearance,
  resolveWidgetAppearance,
  sameWidgetAppearance,
  WidgetContrastPair,
  WidgetLogoRef,
  withHeader,
} from '../widget-appearance.js';

const options = (input: unknown): WidgetAppearanceOptions => parseWidgetAppearance(input).unwrap();
const problemOf = (input: unknown) => parseWidgetAppearance(input).unwrapErr();
const none = { product: {}, organization: {} };

describe('widget appearance (ADR-0107 §15, §19–22)', () => {
  describe('parseWidgetAppearance', () => {
    it('accepts an empty appearance: nothing is set at this level', () => {
      expect(options({})).toEqual({});
    });

    it('accepts every option and normalises colours to lower case', () => {
      const parsed = options({
        colors: { light: { accent: '#0F766E', headerBackground: '#FFFFFF' }, dark: { ink: '#E8EAF4' } },
        radius: 0,
        font: 'host',
        variant: 'chat',
        tasu: false,
        seal: false,
        theme: 'auto',
        logo: { light: 'logo_abc-123' },
      });
      expect(parsed).toEqual({
        colors: { light: { accent: '#0f766e', headerBackground: '#ffffff' }, dark: { ink: '#e8eaf4' } },
        radius: 0,
        font: 'host',
        variant: 'chat',
        tasu: false,
        seal: false,
        theme: 'auto',
        logo: { light: 'logo_abc-123' },
      });
    });

    it('drops empty colour and logo groups', () => {
      expect(options({ colors: { light: {} }, logo: {} })).toEqual({});
    });

    it.each([
      [null, 'appearance', 'MALFORMED'],
      [[], 'appearance', 'MALFORMED'],
      ['x', 'appearance', 'MALFORMED'],
      [{ unknown: 1 }, 'appearance', 'UNKNOWN_FIELD'],
      [{ colors: [] }, 'colors', 'MALFORMED'],
      [{ colors: { sepia: {} } }, 'colors', 'UNKNOWN_FIELD'],
      [{ colors: { light: { shadow: '#000000' } } }, 'colors.light', 'UNKNOWN_FIELD'],
      [{ colors: { light: { accent: '#fff' } } }, 'colors.light.accent', 'INVALID_COLOR'],
      [{ colors: { dark: { edge: 12 } } }, 'colors.dark.edge', 'INVALID_COLOR'],
      [{ radius: 25 }, 'radius', 'INVALID_RADIUS'],
      [{ radius: -1 }, 'radius', 'INVALID_RADIUS'],
      [{ radius: 4.5 }, 'radius', 'INVALID_RADIUS'],
      [{ radius: '10' }, 'radius', 'INVALID_RADIUS'],
      [{ font: 'serif' }, 'font', 'INVALID_FONT'],
      [{ variant: 'bubble' }, 'variant', 'INVALID_VARIANT'],
      [{ tasu: 'off' }, 'tasu', 'INVALID_FLAG'],
      [{ seal: 0 }, 'seal', 'INVALID_FLAG'],
      [{ theme: 'sepia' }, 'theme', 'INVALID_THEME'],
      [{ logo: { light: '' } }, 'logo.light', 'INVALID_LOGO'],
      [{ logo: { dark: '../etc/passwd' } }, 'logo.dark', 'INVALID_LOGO'],
      [{ logo: { light: 'a'.repeat(129) } }, 'logo.light', 'INVALID_LOGO'],
      [{ logo: { sepia: 'abc' } }, 'logo', 'UNKNOWN_FIELD'],
      [{ radius: null }, 'radius', 'INVALID_RADIUS'],
    ])('rejects %j naming %s (%s)', (input, field, reason) => {
      expect(problemOf(input)).toEqual({ field, reason });
    });

    it('never names a client-sent key in an unknown-field problem', () => {
      expect(problemOf({ colors: { light: { 'sneaky@example.com': '#000000' } } }).field).toBe('colors.light');
    });

    it('becomes the products domain error, naming the field and the reason only', () => {
      const error = new InvalidWidgetAppearanceError(problemOf({ radius: 99 }));
      expect(error.code).toBe('INVALID_WIDGET_APPEARANCE');
      expect(error.problemField).toEqual({ field: 'radius', reason: 'INVALID_RADIUS' });
      expect(error.message).not.toContain('99');
    });
  });

  describe('defaults', () => {
    it('resolves to the Tasuke palette when nothing is set', () => {
      const resolved = resolveWidgetAppearance(none);
      expect(resolved).toEqual(DEFAULT_WIDGET_APPEARANCE);
      expect(resolved.colors.light).toEqual({
        accent: '#1e3a8a',
        accentInk: '#ffffff',
        ink: '#111827',
        surface: '#ffffff',
        edge: '#868991',
        headerBackground: '#1e3a8a',
        headerInk: '#ffffff',
      });
      expect(resolved.colors.dark).toMatchObject({ accent: '#a5b4fc', accentInk: '#12172b', ink: '#e8eaf4', surface: '#12172b', headerBackground: '#a5b4fc', headerInk: '#12172b' });
      expect(resolved).toMatchObject({ radius: 10, font: 'brand', variant: 'case', tasu: true, seal: true, theme: 'light', logo: { light: null, dark: null } });
    });

    it('meets every contrast pair in both themes', () => {
      expect(contrastWarnings(DEFAULT_WIDGET_APPEARANCE)).toEqual([]);
    });

    it('cannot be changed, not even in its nested groups', () => {
      const groups = [DEFAULT_WIDGET_APPEARANCE, DEFAULT_WIDGET_APPEARANCE.colors, DEFAULT_WIDGET_APPEARANCE.colors.light, DEFAULT_WIDGET_APPEARANCE.colors.dark, DEFAULT_WIDGET_APPEARANCE.logo];
      expect(groups.every((group) => Object.isFrozen(group))).toBe(true);
      expect(() => {
        (DEFAULT_WIDGET_APPEARANCE.colors.light as { accent: string }).accent = '#000000';
      }).toThrow(TypeError);
      expect(resolveWidgetAppearance(none).colors.light.accent).toBe('#1e3a8a');
    });
  });

  describe('resolveWidgetAppearance', () => {
    it('applies product over organization over default, option by option', () => {
      const resolved = resolveWidgetAppearance({
        product: options({ radius: 4, colors: { light: { accent: '#0f766e' } } }),
        organization: options({ radius: 16, variant: 'chat', colors: { light: { accent: '#7c2d12', ink: '#1f2937' } } }),
      });
      expect(resolved.radius).toBe(4);
      expect(resolved.variant).toBe('chat');
      expect(resolved.font).toBe('brand');
      expect(resolved.colors.light.accent).toBe('#0f766e');
      expect(resolved.colors.light.ink).toBe('#1f2937');
      expect(resolved.colors.light.surface).toBe('#ffffff');
    });

    it('keeps false flags of a level instead of falling through', () => {
      const resolved = resolveWidgetAppearance({ product: options({ tasu: true }), organization: options({ tasu: false, seal: false }) });
      expect(resolved.tasu).toBe(true);
      expect(resolved.seal).toBe(false);
    });

    it('derives the edge and the header from the resolved colours of the same theme', () => {
      const resolved = resolveWidgetAppearance({
        product: options({ colors: { light: { accent: '#0f766e', accentInk: '#f0fdfa' } } }),
        organization: options({ colors: { light: { ink: '#000000' }, dark: { accent: '#5eead4' } } }),
      });
      expect(resolved.colors.light.headerBackground).toBe('#0f766e');
      expect(resolved.colors.light.headerInk).toBe('#f0fdfa');
      expect(resolved.colors.light.edge).toBe('#7d7d7d');
      expect(resolved.colors.dark.headerBackground).toBe('#5eead4');
      expect(resolved.colors.dark.edge).toBe(DEFAULT_WIDGET_APPEARANCE.colors.dark.edge);
    });

    it('keeps an explicit edge and header set at any level', () => {
      const resolved = resolveWidgetAppearance({
        product: options({ colors: { light: { accent: '#0f766e' } } }),
        organization: options({ colors: { light: { edge: '#6b7280', headerBackground: '#ffffff', headerInk: '#111827' } } }),
      });
      expect(resolved.colors.light).toMatchObject({ edge: '#6b7280', headerBackground: '#ffffff', headerInk: '#111827' });
    });

    it('falls back from the dark logo to the light one, inheritance first', () => {
      const orgLogo = WidgetLogoRef('org-light');
      const productLogo = WidgetLogoRef('product-light');
      expect(resolveWidgetAppearance({ product: {}, organization: { logo: { light: orgLogo } } }).logo).toEqual({ light: orgLogo, dark: orgLogo });
      expect(resolveWidgetAppearance({ product: { logo: { light: productLogo } }, organization: { logo: { dark: WidgetLogoRef('org-dark') } } }).logo).toEqual({
        light: productLogo,
        dark: WidgetLogoRef('org-dark'),
      });
    });
  });

  describe('contrastWarnings (ADR-0119: a recommendation, never a refusal)', () => {
    it('lists each failing pair with its theme, ratio and requirement', () => {
      const resolved = resolveWidgetAppearance({ product: options({ colors: { light: { accent: '#93c5fd' } } }), organization: {} });
      const violations = contrastWarnings(resolved);
      expect(violations.map((v) => [v.theme, v.pair, v.required])).toEqual([
        ['light', WidgetContrastPair.ACCENT_INK_ON_ACCENT, 4.5],
        ['light', WidgetContrastPair.ACCENT_ON_SURFACE, 4.5],
        ['light', WidgetContrastPair.HEADER_INK_ON_HEADER, 4.5],
      ]);
      const accent = parseHexColor('#93c5fd').unwrap();
      const white = parseHexColor('#ffffff').unwrap();
      // Rounded down to two decimals: never a ratio on the wire that reads as passing.
      expect(violations[0]?.ratio).toBe(Math.floor(contrastRatio(accent, white) * 100) / 100);
    });

    it('checks the ink on the tint of the customer cards (the accent mixed 30% into the surface) in both themes', () => {
      const resolved = resolveWidgetAppearance({
        product: options({
          colors: { light: { accent: '#000000', ink: '#595959', edge: '#767676' }, dark: { accent: '#ffffff', ink: '#a0a0a0', edge: '#8a8a8a' } },
        }),
        organization: {},
      });
      const warnings = contrastWarnings(resolved);
      expect(warnings.map((v) => [v.theme, v.pair, v.required, v.field])).toEqual([
        ['light', WidgetContrastPair.INK_ON_CUSTOMER_TINT, 4.5, 'colors.light.ink'],
        ['dark', WidgetContrastPair.INK_ON_CUSTOMER_TINT, 4.5, 'colors.dark.ink'],
      ]);
      const tint = parseHexColor('#b3b3b3').unwrap(); // black 30% into white
      expect(warnings[0]?.ratio).toBe(Math.floor(contrastRatio(parseHexColor('#595959').unwrap(), tint) * 100) / 100);
    });

    it('checks the edge against 3:1 and the ink on the status tint', () => {
      const resolved = resolveWidgetAppearance({ product: options({ colors: { dark: { edge: '#2a3045', ink: '#5b6170' } } }), organization: {} });
      const pairs = contrastWarnings(resolved).map((v) => [v.theme, v.pair, v.required]);
      expect(pairs).toContainEqual(['dark', WidgetContrastPair.EDGE_ON_SURFACE, 3]);
      expect(pairs).toContainEqual(['dark', WidgetContrastPair.INK_ON_SURFACE, 4.5]);
      expect(pairs).toContainEqual(['dark', WidgetContrastPair.INK_ON_STATUS_TINT, 4.5]);
      expect(pairs.every(([theme]) => theme === 'dark')).toBe(true);
    });

    it('names the editable colour of each pair as its field', () => {
      const resolved = resolveWidgetAppearance({
        product: options({ colors: { light: { accent: '#93c5fd' }, dark: { edge: '#2a3045', ink: '#5b6170' } } }),
        organization: {},
      });
      const fields = Object.fromEntries(contrastWarnings(resolved).map((v) => [`${v.theme} ${v.pair}`, v.field]));
      expect(fields).toEqual({
        [`light ${WidgetContrastPair.ACCENT_INK_ON_ACCENT}`]: 'colors.light.accentInk',
        [`light ${WidgetContrastPair.ACCENT_ON_SURFACE}`]: 'colors.light.accent',
        [`light ${WidgetContrastPair.HEADER_INK_ON_HEADER}`]: 'colors.light.headerInk',
        [`dark ${WidgetContrastPair.INK_ON_SURFACE}`]: 'colors.dark.ink',
        [`dark ${WidgetContrastPair.INK_ON_STATUS_TINT}`]: 'colors.dark.ink',
        [`dark ${WidgetContrastPair.INK_ON_CUSTOMER_TINT}`]: 'colors.dark.ink',
        [`dark ${WidgetContrastPair.EDGE_ON_SURFACE}`]: 'colors.dark.edge',
      });
    });

    it('suggests for each violation the closest colour of its field that reaches the ratio of the pair', () => {
      const resolved = resolveWidgetAppearance({
        product: options({ colors: { light: { accent: '#93c5fd', edge: '#c9cdd6' }, dark: { edge: '#2a3045', ink: '#5b6170' } } }),
        organization: {},
      });
      const violations = contrastWarnings(resolved);
      expect(violations.length).toBeGreaterThan(0);
      for (const violation of violations) {
        const [, theme, name] = violation.field.split('.') as [string, 'light' | 'dark', keyof typeof resolved.colors.light];
        expect(theme).toBe(violation.theme);
        const after = resolveWidgetAppearance({
          product: options({ colors: { ...resolved.colors, [theme]: { ...resolved.colors[theme], [name]: violation.suggestion } } }),
          organization: {},
        });
        expect(contrastWarnings(after).some((v) => v.theme === theme && v.pair === violation.pair)).toBe(false);
      }
      const edge = violations.find((v) => v.theme === 'light' && v.pair === WidgetContrastPair.EDGE_ON_SURFACE);
      expect(edge?.field).toBe('colors.light.edge');
      expect(contrastRatio(parseHexColor(edge?.suggestion ?? '').unwrap(), parseHexColor('#ffffff').unwrap())).toBeGreaterThanOrEqual(3);
    });
  });

  describe('sameWidgetAppearance', () => {
    const reordered = {
      logo: { dark: 'b-2', light: 'a-1' },
      theme: 'dark',
      colors: { dark: { ink: '#e8eaf4' }, light: { headerInk: '#ffffff', accent: '#0f766e' } },
      radius: 4,
    } as unknown as WidgetAppearanceOptions;
    const ordered = { colors: { light: { accent: '#0f766e', headerInk: '#ffffff' }, dark: { ink: '#e8eaf4' } }, radius: 4, theme: 'dark', logo: { light: 'a-1', dark: 'b-2' } } as unknown as WidgetAppearanceOptions;

    it('is true for the same options written in another key order, at every depth', () => {
      expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(ordered));
      expect(sameWidgetAppearance(reordered, ordered)).toBe(true);
    });

    it('is false when one value differs, or when an option is set on one side only', () => {
      expect(sameWidgetAppearance(ordered, { ...ordered, radius: 5 })).toBe(false);
      expect(sameWidgetAppearance({}, { radius: 4 })).toBe(false);
      expect(sameWidgetAppearance({}, {})).toBe(true);
    });

    it('writes canonical JSON: keys sorted at every depth, arrays kept in order', () => {
      expect(canonicalJson({ b: 1, a: { d: [2, { z: 1, y: null }], c: 'x' } })).toBe('{"a":{"c":"x","d":[2,{"y":null,"z":1}]},"b":1}');
      expect(canonicalJson(reordered)).toBe(canonicalJson(ordered));
    });
  });

  describe('the contract shapes (packages/contracts)', () => {
    it('describes the defaults and an inherited resolution exactly as the domain resolves them', () => {
      const inherited = resolveWidgetAppearance({
        product: options({ radius: 4, theme: 'auto', colors: { light: { accent: '#0f766e' } }, logo: { light: 'product-light' } }),
        organization: options({ variant: 'chat', font: 'host', tasu: false, seal: false, colors: { dark: { edge: '#6b7280', headerBackground: '#000000' } }, logo: { dark: 'org-dark' } }),
      });
      for (const resolved of [DEFAULT_WIDGET_APPEARANCE, inherited]) expect(resolvedWidgetAppearanceSchema.parse(resolved)).toEqual(resolved);
    });

    it.each([
      ['empty colour groups', { colors: { light: {}, dark: {} } }],
      ['an empty colours object', { colors: {} }],
      ['an empty logo group', { logo: {} }],
      ['an empty group beside a set option', { radius: 3, colors: { light: { accent: '#0F766E' }, dark: {} }, logo: {} }],
      ['every option', { colors: { light: { accent: '#0F766E' } }, radius: 0, font: 'host', variant: 'chat', tasu: false, seal: true, theme: 'dark', logo: { light: 'a-1', dark: 'b_2' } }],
    ])('parses %s like the admin body schema does', (_, input) => {
      expect(widgetAppearanceOptionsSchema.parse(input)).toEqual(options(input));
      expect(Object.keys(widgetAppearanceOptionsSchema.parse(input))).toEqual(Object.keys(options(input)));
    });
  });

  it('gives a header a colour of its own, writes on it in what reads best, and leaves the rest (ADR-0183)', () => {
    const { light, dark } = DEFAULT_WIDGET_APPEARANCE.colors;
    const over = (colors: typeof light, header: string) => withHeader(colors, parseHexColor(header).unwrap());
    expect(over(light, '#1e3a8a')).toEqual({ ...light, headerBackground: '#1e3a8a', headerInk: '#ffffff' });
    expect([over(light, '#ffc53d').headerInk, over(dark, '#1e3a8a').headerInk, over(dark, '#ffc53d').headerInk]).toEqual([light.ink, '#ffffff', dark.surface]);
  });
});
