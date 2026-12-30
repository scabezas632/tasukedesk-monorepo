import { describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { parsePublicPageOptions, resolvePublicPages } from '../public-page-options.js';
import { brandContrastWarnings, changedBrandOptions, contrastWarnings, DEFAULT_WIDGET_APPEARANCE, parseBrand, parseWidgetAppearance, resolveBrand, resolveWidgetAppearance, splitBrand } from '../widget-appearance.js';
import type { BrandOptions, WidgetAppearanceOptions } from '../widget-appearance.js';

const widget = (input: unknown): WidgetAppearanceOptions => expectOk(parseWidgetAppearance(input));
const brand = (input: unknown): BrandOptions => expectOk(parseBrand(input));

describe('the brand (ADR-0163 §1)', () => {
  it('takes the colours, the radius and the logos, normalised as the widget appearance does', () => {
    expect(brand({ colors: { light: { accent: '#0F766E' }, dark: {} }, radius: 4, logo: { light: 'sun' } })).toEqual({ colors: { light: { accent: '#0f766e' } }, radius: 4, logo: { light: 'sun' } });
  });

  it.each(['font', 'variant', 'tasu', 'seal', 'theme'])('refuses %s, which belongs to a surface', (option) => {
    expect(parseBrand({ [option]: 'light' }).isErr()).toBe(true);
  });

  it('names what changed, never a value', () => {
    expect(changedBrandOptions(brand({ radius: 4, logo: { light: 'sun' } }), brand({ radius: 4, colors: { light: { accent: '#0f766e' } } }))).toEqual(['colors', 'logo']);
    expect(changedBrandOptions(brand({ radius: 4 }), brand({ radius: 4 }))).toEqual([]);
  });

  it('refuses a body that is not an object', () => {
    expect(parseBrand('blue').isErr()).toBe(true);
  });
});

describe('the category of Tasu (ADR-0185)', () => {
  const [construction, general] = [brand({ tasuCategory: 'construction' }), brand({ tasuCategory: 'general' })];

  it('is one of the known ones, and its change is named', () => {
    expect(construction).toEqual({ tasuCategory: 'construction' });
    for (const tasuCategory of ['space', 'Construction', '', null, true]) expect(parseBrand({ tasuCategory }).unwrapErr()).toEqual({ field: 'tasuCategory', reason: 'INVALID_OPTION' });
    expect(changedBrandOptions({}, construction)).toEqual(['tasuCategory']);
  });

  it.each([
    ['nobody chose one', {}, {}, 'general'],
    ['the organization chose it', {}, construction, 'construction'],
    ['the product chose another one than its organization', general, construction, 'general'],
    ['only the product chose it', construction, {}, 'construction'],
  ])('is decided when %s', (_, productBrand, organizationBrand, expected) => {
    expect(resolveWidgetAppearance({ product: {}, productBrand, organization: {}, organizationBrand }).tasuCategory).toBe(expected);
    expect(resolveBrand({ product: productBrand, organization: organizationBrand }).tasuCategory).toBe(expected);
  });

  it('belongs to the brand: a widget and the public pages neither set it nor show it', () => {
    expect(parseWidgetAppearance({ tasuCategory: 'construction' }).isErr()).toBe(true);
    expect(parsePublicPageOptions({ tasuCategory: 'construction' }).isErr()).toBe(true);
    expect(resolvePublicPages({ product: {}, organization: {}, organizationBrand: construction })).not.toHaveProperty('tasuCategory');
  });
});

describe('what value wins (ADR-0163 §3)', () => {
  const at = { product: widget({ radius: 1 }), productBrand: brand({ radius: 2 }), organization: widget({ radius: 3 }), organizationBrand: brand({ radius: 4 }) };

  it.each([
    ['the surface of the product', at, 1],
    ['then the brand of the product', { ...at, product: {} }, 2],
    ['then the surface of the organization', { ...at, product: {}, productBrand: {} }, 3],
    ['then the brand of the organization', { ...at, product: {}, productBrand: {}, organization: {} }, 4],
    ['then the Tasuke default', { product: {}, organization: {} }, DEFAULT_WIDGET_APPEARANCE.radius],
  ])('%s', (_, levels, radius) => {
    expect(resolveWidgetAppearance(levels).radius).toBe(radius);
  });

  it('goes colour by colour, and derives the header from the resolved accent', () => {
    const { light } = resolveWidgetAppearance({
      product: widget({ colors: { light: { ink: '#000001' } } }),
      productBrand: brand({ colors: { light: { accent: '#000002', ink: '#000009' } } }),
      organization: widget({ colors: { light: { surface: '#fffff3', accent: '#000009' } } }),
      organizationBrand: brand({ colors: { light: { accentInk: '#fffff4', surface: '#000009' } } }),
    }).colors;
    expect(light).toMatchObject({ ink: '#000001', accent: '#000002', surface: '#fffff3', accentInk: '#fffff4', headerBackground: '#000002', headerInk: '#fffff4' });
  });

  it('uses the light logo of any level before no dark logo at all', () => {
    expect(resolveWidgetAppearance({ product: {}, productBrand: brand({ logo: { light: 'own' } }), organization: {}, organizationBrand: brand({ logo: { dark: 'org' } }) }).logo).toEqual({ light: 'own', dark: 'org' });
    expect(resolveWidgetAppearance({ product: {}, productBrand: brand({ logo: { light: 'own' } }), organization: {} }).logo).toEqual({ light: 'own', dark: 'own' });
  });

  it('resolves the brand alone, without what a surface replaced', () => {
    expect(resolveBrand({ product: at.productBrand, organization: at.organizationBrand })).toEqual({ colors: DEFAULT_WIDGET_APPEARANCE.colors, radius: 2, logo: { light: null, dark: null }, tasuCategory: 'general' });
  });
});

describe('the highlight colour (ADR-0182 §1)', () => {
  const AMBER = '#ffc53d';
  const highlighted = (light: string, dark?: string): BrandOptions => brand({ colors: { light: { highlight: light }, ...(dark !== undefined && { dark: { highlight: dark } }) } });

  it('is one more colour of the brand, for each theme, normalised as the others', () => {
    expect(highlighted('#FFC53D', '#FFB020')).toEqual({ colors: { light: { highlight: AMBER }, dark: { highlight: '#ffb020' } } });
    expect(parseBrand({ colors: { light: { highlight: 'amber' } } }).unwrapErr()).toEqual({ field: 'colors.light.highlight', reason: 'INVALID_COLOR' });
    expect(changedBrandOptions(brand({}), highlighted(AMBER))).toEqual(['colors']);
  });

  it.each([
    ['the widget', parseWidgetAppearance],
    ['the public pages', parsePublicPageOptions],
  ])('is not an option of %s, which does not use it', (_, parse) => {
    expect(parse({ colors: { light: { highlight: AMBER } } }).unwrapErr()).toEqual({ field: 'colors.light', reason: 'UNKNOWN_FIELD' });
  });

  it('is optional: without it nothing is said of it, in either theme', () => {
    for (const { colors } of [resolveBrand({ product: {}, organization: {} }), resolvePublicPages({ product: {}, organization: {} })]) {
      for (const palette of [colors.light, colors.dark]) expect(Object.keys(palette)).not.toEqual(expect.arrayContaining([expect.stringContaining('highlight')]));
    }
  });

  it('is inherited theme by theme, under what a surface replaces of the other colours', () => {
    const own = widget({ colors: { light: { ink: '#000001' } } });
    const levels = { product: own, productBrand: highlighted('#00c2a8'), organization: own, organizationBrand: highlighted(AMBER, '#ffb020') };
    for (const { colors } of [resolveWidgetAppearance(levels), resolvePublicPages(levels), resolveBrand({ product: levels.productBrand, organization: levels.organizationBrand })]) {
      expect([colors.light.highlight, colors.dark.highlight]).toEqual(['#00c2a8', '#ffb020']);
    }
  });

  it.each([
    ['the ink over a light one', { light: AMBER }, '#111827'],
    ['white over a dark one', { light: '#7c1d6f' }, '#ffffff'],
    ['the surface over a light one in the dark theme, whose ink is light', { dark: AMBER }, '#12172b'],
    ['white over a dark one in the dark theme', { dark: '#7c1d6f' }, '#ffffff'],
  ])('is written on with what reads best: %s', (_, chosen, ink) => {
    const [[theme, highlight]] = Object.entries(chosen) as [['light' | 'dark', string]];
    expect(resolveBrand({ product: brand({ colors: { [theme]: { highlight } } }), organization: {} }).colors[theme]).toMatchObject({ highlight, highlightInk: ink });
  });

  describe('its contrast, which is a recommendation', () => {
    const at = (light: Record<string, string>) => resolveBrand({ product: brand({ colors: { light } }), organization: {} });
    const told = (light: Record<string, string>) => brandContrastWarnings(at(light)).filter(({ field }) => field.endsWith('.highlight'));

    it('passes when it is told from the header and what is on it reads', () => {
      expect(brandContrastWarnings(at({ highlight: AMBER }))).toEqual([]);
      expect(brandContrastWarnings(at({}))).toEqual([]);
    });

    it('warns under 3:1 with the header, and suggests the closest one that reaches it', () => {
      const [warning, ...others] = told({ highlight: '#3b5bbf' });
      expect(others).toEqual([]);
      expect(warning).toMatchObject({ theme: 'light', pair: 'highlight/headerBackground', required: 3, field: 'colors.light.highlight' });
      expect(warning?.ratio).toBeLessThan(3);
      expect(told({ highlight: warning?.suggestion ?? '' }).map(({ pair }) => pair)).not.toContain('highlight/headerBackground');
    });

    it('warns under 4.5:1 of what is written on it, and suggests the closest one where it reads', () => {
      const [warning, ...others] = told({ highlight: '#cf7f45', ink: '#33333d' });
      expect(others).toEqual([]);
      expect(warning).toMatchObject({ theme: 'light', pair: 'highlightInk/highlight', required: 4.5, field: 'colors.light.highlight' });
      expect(told({ highlight: warning?.suggestion ?? '', ink: '#33333d' }).map(({ pair }) => pair)).not.toContain('highlightInk/highlight');
    });

    it('is only told in the brand, beside the pairs that every look has', () => {
      const look = at({ highlight: '#3b5bbf', ink: '#eeeeee' });
      expect(contrastWarnings(look).map(({ pair }) => pair)).not.toEqual([]);
      expect(contrastWarnings(look).filter(({ field }) => field.endsWith('.highlight'))).toEqual([]);
      expect(brandContrastWarnings(look).filter(({ field }) => !field.endsWith('.highlight'))).toEqual(contrastWarnings(look));
    });
  });
});

describe('splitting an appearance of before the brand (ADR-0163, migration)', () => {
  const LEVELS: readonly unknown[] = [
    {},
    { radius: 4 },
    { theme: 'dark', seal: false },
    { colors: { light: { accent: '#0f766e', headerInk: '#fefefe' } }, logo: { light: 'sun' }, variant: 'chat' },
    { colors: { light: { ink: '#222222' }, dark: { surface: '#101010', accent: '#c0ffee' } }, radius: 0, font: 'host', tasu: false, theme: 'auto', logo: { light: 'a', dark: 'b' } },
  ];

  it('never changes what a product or a group resolves to, whatever each level sets', () => {
    for (const product of LEVELS.map(widget)) {
      for (const organization of LEVELS.map(widget)) {
        const before = resolveWidgetAppearance({ product, organization });
        const [own, inherited] = [splitBrand(product), splitBrand(organization)];
        expect(resolveWidgetAppearance({ product: own.widget, productBrand: own.brand, organization: inherited.widget, organizationBrand: inherited.brand })).toEqual(before);
        expect(resolveWidgetAppearance({ product, organization: inherited.widget, organizationBrand: inherited.brand })).toEqual(before); // a group keeps its field
      }
    }
  });

  it('leaves nothing of the brand in the widget', () => {
    const { widget: rest, brand: own } = splitBrand(widget(LEVELS[4]));
    expect(rest).toEqual({ font: 'host', tasu: false, theme: 'auto' });
    expect(expectOk(parseBrand(own))).toEqual(own);
  });
});
