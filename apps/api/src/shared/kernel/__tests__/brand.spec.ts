import { describe, expect, it } from 'vitest';
import { expectOk } from '../../../../test/support/result.js';
import { changedBrandOptions, DEFAULT_WIDGET_APPEARANCE, parseBrand, parseWidgetAppearance, resolveBrand, resolveWidgetAppearance, splitBrand } from '../widget-appearance.js';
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
    expect(resolveBrand({ product: at.productBrand, organization: at.organizationBrand })).toEqual({ colors: DEFAULT_WIDGET_APPEARANCE.colors, radius: 2, logo: { light: null, dark: null } });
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
