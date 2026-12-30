import { describe, expect, it } from 'vitest';
import { BRAND_COLOR_ROLES, DEFAULT_WIDGET_APPEARANCE, WIDGET_COLOR_ROLES, firstHighlight, resolveWidgetAppearance } from '../widget-appearance.js';

/** The Tasuke palette as the API resolves it with nothing set (`apps/api/src/shared/kernel/widget-appearance.ts`, and the widget's `--tasuke-edge` 51% mix). */
const TASUKE = {
  colors: {
    light: { accent: '#1e3a8a', accentInk: '#ffffff', ink: '#111827', surface: '#ffffff', edge: '#868991', headerBackground: '#1e3a8a', headerInk: '#ffffff' },
    dark: { accent: '#a5b4fc', accentInk: '#12172b', ink: '#e8eaf4', surface: '#12172b', edge: '#7f8392', headerBackground: '#a5b4fc', headerInk: '#12172b' },
  },
  radius: 10,
  font: 'brand',
  variant: 'case',
  tasu: true,
  seal: true,
  theme: 'light',
  logo: { light: null, dark: null }, tasuCategory: 'general',
};

describe('resolving the widget appearance as the API does (ADR-0107 §22)', () => {
  it('gives the Tasuke defaults with nothing set at any level', () => {
    expect(resolveWidgetAppearance({ product: {}, organization: {} })).toEqual(TASUKE);
    expect(DEFAULT_WIDGET_APPEARANCE).toEqual(TASUKE);
    expect(Object.isFrozen(DEFAULT_WIDGET_APPEARANCE.colors.light)).toBe(true);
  });

  it('takes the product over the organization over the default, option by option', () => {
    const resolved = resolveWidgetAppearance({
      product: { radius: 0, tasu: false },
      organization: { radius: 16, font: 'host', variant: 'chat', seal: false, theme: 'auto' },
    });
    expect(resolved).toMatchObject({ radius: 0, font: 'host', variant: 'chat', tasu: false, seal: false, theme: 'auto' });
  });

  it('takes the colours role by role, within each theme', () => {
    const resolved = resolveWidgetAppearance({
      product: { colors: { light: { accent: '#0f766e' } } },
      organization: { colors: { light: { accent: '#b91c1c', ink: '#000000' }, dark: { surface: '#000000' } } },
    });
    expect(resolved.colors.light).toMatchObject({ accent: '#0f766e', ink: '#000000', surface: '#ffffff' });
    expect(resolved.colors.dark).toMatchObject({ accent: '#a5b4fc', surface: '#000000' });
  });

  it('derives the edge and the header left unset from the resolved colours of the same theme', () => {
    const { light } = resolveWidgetAppearance({ product: { colors: { light: { accent: '#0f766e', accentInk: '#fefefe' } } }, organization: { colors: { light: { ink: '#000000' } } } }).colors;
    expect(light).toMatchObject({ headerBackground: '#0f766e', headerInk: '#fefefe', edge: '#7d7d7d' });
  });

  it('keeps an edge or a header set at a level instead of deriving them', () => {
    const { light } = resolveWidgetAppearance({ product: { colors: { light: { headerBackground: '#ffffff' } } }, organization: { colors: { light: { edge: '#555555', headerInk: '#111111' } } } }).colors;
    expect(light).toMatchObject({ edge: '#555555', headerBackground: '#ffffff', headerInk: '#111111' });
  });

  it.each(['light', 'dark'] as const)('paints an unset %s header with the accent and its ink, at whichever level the accent is set (ADR-0107 point 2)', (theme) => {
    const fromProduct = resolveWidgetAppearance({ product: { colors: { [theme]: { accent: '#0f766e', accentInk: '#fefefe' } } }, organization: {} }).colors[theme];
    expect(fromProduct).toMatchObject({ headerBackground: '#0f766e', headerInk: '#fefefe' });
    const fromOrganization = resolveWidgetAppearance({ product: {}, organization: { colors: { [theme]: { accent: '#b91c1c', accentInk: '#000000' } } } }).colors[theme];
    expect(fromOrganization).toMatchObject({ headerBackground: '#b91c1c', headerInk: '#000000' });
  });

  it.each(['light', 'dark'] as const)('keeps a %s header that is set, at any level, when the accent changes', (theme) => {
    const own = resolveWidgetAppearance({ product: { colors: { [theme]: { accent: '#0f766e', accentInk: '#fefefe', headerBackground: '#222222', headerInk: '#eeeeee' } } }, organization: {} }).colors[theme];
    expect(own).toMatchObject({ accent: '#0f766e', headerBackground: '#222222', headerInk: '#eeeeee' });
    const inherited = resolveWidgetAppearance({ product: { colors: { [theme]: { accent: '#0f766e', accentInk: '#fefefe' } } }, organization: { colors: { [theme]: { headerBackground: '#333333', headerInk: '#dddddd' } } } }).colors[theme];
    expect(inherited).toMatchObject({ headerBackground: '#333333', headerInk: '#dddddd' });
  });

  it('writes every colour in lower case, as the API stores it', () => {
    expect(resolveWidgetAppearance({ product: { colors: { dark: { accent: '#ABCDEF' } } }, organization: {} }).colors.dark.accent).toBe('#abcdef');
  });

  it('leaves a colour that is not #rrggbb unset, so a value still being typed never breaks the preview', () => {
    const { light } = resolveWidgetAppearance({ product: { colors: { light: { accent: '#12', ink: 'red' } } }, organization: { colors: { light: { accent: '#b91c1c' } } } }).colors;
    expect(light).toMatchObject({ accent: '#b91c1c', ink: '#111827' });
  });

  it('takes each logo from the nearest level, and the light one for a missing dark one', () => {
    expect(resolveWidgetAppearance({ product: { logo: { light: 'p-light' } }, organization: { logo: { dark: 'o-dark' } } }).logo).toEqual({ light: 'p-light', dark: 'o-dark' });
    expect(resolveWidgetAppearance({ product: {}, organization: { logo: { light: 'o-light' } } }).logo).toEqual({ light: 'o-light', dark: 'o-light' });
  });

  it('names the seven colour roles of a theme', () => {
    expect(WIDGET_COLOR_ROLES).toEqual(['accent', 'accentInk', 'ink', 'surface', 'edge', 'headerBackground', 'headerInk']);
  });
});

describe('the highlight of the brand (ADR-0182 §1)', () => {
  const resolvedWith = (light: Record<string, string>, dark: Record<string, string> = {}) => resolveWidgetAppearance({ product: {}, organization: {}, organizationBrand: { colors: { light, dark } } }).colors;

  it('is one more role of the brand, that the widget does not have', () => {
    expect(BRAND_COLOR_ROLES).toEqual([...WIDGET_COLOR_ROLES, 'highlight']);
  });

  it('is said with what is written on it, whichever of the ink and white reads best, and in a dark theme the surface is the dark one', () => {
    expect(resolvedWith({ highlight: '#FFC53D' }, { highlight: '#ffc53d' })).toMatchObject({ light: { highlight: '#ffc53d', highlightInk: '#111827' }, dark: { highlight: '#ffc53d', highlightInk: '#12172b' } });
    expect(resolvedWith({ highlight: '#7c1d6f' }).light).toMatchObject({ highlight: '#7c1d6f', highlightInk: '#ffffff' });
  });

  it('is left out while nobody chose it, or while it is still being typed', () => {
    for (const colors of [resolvedWith({}), resolvedWith({ highlight: '#ffc' })]) expect(Object.keys(colors.light)).toEqual([...WIDGET_COLOR_ROLES]);
  });

  it('starts, for who begins to choose one, in an amber that is told from the header: a deep one where the header is light', () => {
    expect([firstHighlight(DEFAULT_WIDGET_APPEARANCE.colors.light), firstHighlight(DEFAULT_WIDGET_APPEARANCE.colors.dark)]).toEqual(['#ffc53d', '#7a4a00']);
  });

  it('is that of the product before that of the organization', () => {
    const { light } = resolveWidgetAppearance({ product: {}, productBrand: { colors: { light: { highlight: '#00c2a8' } } }, organization: {}, organizationBrand: { colors: { light: { highlight: '#ffc53d' } } } }).colors;
    expect(light.highlight).toBe('#00c2a8');
  });
});

describe('the category of Tasu (ADR-0185 §1)', () => {
  it.each([
    ['General when nobody chose one', {}, {}, 'general'],
    ['the one of the organization', {}, { tasuCategory: 'construction' }, 'construction'],
    ['the one of the product before that', { tasuCategory: 'general' }, { tasuCategory: 'construction' }, 'general'],
  ] as const)('is %s', (_, productBrand, organizationBrand, expected) => {
    expect(resolveWidgetAppearance({ product: {}, productBrand, organization: {}, organizationBrand }).tasuCategory).toBe(expected);
  });
});

describe('the brand under each level (ADR-0163 §3)', () => {
  it('lets the closest level win: the widget of the product, its brand, the widget of the organization, its brand, the default', () => {
    const levels = { product: {}, productBrand: { radius: 2 }, organization: { radius: 3 }, organizationBrand: { radius: 4 } };
    expect(resolveWidgetAppearance({ ...levels, product: { radius: 1 } }).radius).toBe(1);
    expect(resolveWidgetAppearance(levels).radius).toBe(2);
    expect(resolveWidgetAppearance({ ...levels, productBrand: {} }).radius).toBe(3);
    expect(resolveWidgetAppearance({ ...levels, productBrand: {}, organization: {} }).radius).toBe(4);
  });

  it('resolves colour by colour and logo by logo, and derives the header from the resolved accent', () => {
    const resolved = resolveWidgetAppearance({
      product: { colors: { light: { ink: '#222222' } } },
      productBrand: { colors: { light: { accent: '#0f766e', ink: '#333333' } }, logo: { light: 'sun' } },
      organization: { theme: 'dark' },
      organizationBrand: { logo: { dark: 'moon' } },
    });
    expect(resolved.colors.light).toMatchObject({ accent: '#0f766e', headerBackground: '#0f766e', ink: '#222222' });
    expect(resolved).toMatchObject({ theme: 'dark', logo: { light: 'sun', dark: 'moon' } });
  });
});
