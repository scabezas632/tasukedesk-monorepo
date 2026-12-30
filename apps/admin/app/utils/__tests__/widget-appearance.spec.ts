import type { ProductBrand, ProductPublicPages, ProductWidgetAppearance } from '@tasuke/sdk';
import { BRAND_COLOR_ROLES, DEFAULT_PUBLIC_PAGES, WIDGET_COLOR_ROLES, resolvePublicPages, resolveWidgetAppearance } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import {
  brandView,
  inheritedLogoSource,
  WIDGET_OPTION_KEYS,
  customizeOption,
  customizePalette,
  draftErrors,
  widgetDraftOf,
  inheritOption,
  inheritedSource,
  isDraftDirty,
  organizationWidgetView,
  publicPagesView,
  resolvedPages,
  optionState,
  optionValue,
  resolvedPreview,
  latestWidgetRetry,
  retryWidgetReads,
  saveBodyOf,
  setOption,
  widgetAppearanceRefusal,
  widgetContrastAdvice,
  widgetFieldProblems,
  widgetProductWarnings,
} from '../widget-appearance';

/** A view as `GET /api/products/:productId/widget-appearance` answers it: the product's own options, the organization's and the result. */
function viewOf(options: ProductWidgetAppearance['options'], organization: ProductWidgetAppearance['organization'] = {}): ProductWidgetAppearance {
  return { options, organization, brand: {}, organizationBrand: {}, resolved: resolveWidgetAppearance({ product: options, organization }), contrastWarnings: [] };
}

const VIEW = viewOf(
  { radius: 4, tasu: false, colors: { light: { accent: '#0f766e' } }, logo: { light: 'logo-light' } },
  { font: 'host', colors: { light: { ink: '#000000' }, dark: { accent: '#fbbf24' } }, logo: { dark: 'org-dark' } },
);

describe('the draft of the product widget page (ADR-0107 §22)', () => {
  it('holds only the options the product sets itself, one key per option, the logos left out', () => {
    expect(widgetDraftOf(VIEW)).toEqual({ radius: '4', tasu: false, 'colors.light.accent': '#0f766e' });
  });

  it('lists every option a page edits: seven scalars with the category of Tasu, which is only of a brand, and per theme seven colours and the highlight of a brand', () => {
    expect(WIDGET_OPTION_KEYS).toHaveLength(7 + 16);
    expect(WIDGET_OPTION_KEYS).toContain('colors.dark.headerInk');
    expect(WIDGET_OPTION_KEYS).not.toContain('logo');
  });

  it('says whether each option is inherited or custom', () => {
    const draft = widgetDraftOf(VIEW);
    expect(optionState(draft, 'radius')).toBe('custom');
    expect(optionState(draft, 'font')).toBe('inherited');
    expect(optionState(draft, 'colors.light.ink')).toBe('inherited');
  });

  it('says where an inherited option comes from: the organization when it sets it, else the Tasuke default', () => {
    expect(inheritedSource(VIEW, 'font')).toBe('organization');
    expect(inheritedSource(VIEW, 'colors.dark.accent')).toBe('organization');
    expect(inheritedSource(VIEW, 'variant')).toBe('default');
    expect(inheritedSource(VIEW, 'colors.light.edge')).toBe('default');
  });

  it('customizes an option from the value it shows now, so nothing jumps, and inherits it back', () => {
    const draft = customizeOption(widgetDraftOf(VIEW), 'colors.light.headerBackground', VIEW);
    // The header follows the product's own accent until it is customized: that is the value it starts from.
    expect(draft['colors.light.headerBackground']).toBe('#0f766e');
    expect(customizeOption(widgetDraftOf(VIEW), 'font', VIEW).font).toBe('host');
    expect(customizeOption(widgetDraftOf(VIEW), 'radius', VIEW).radius).toBe('4');
    const back = inheritOption(draft, 'colors.light.headerBackground');
    expect(optionState(back, 'colors.light.headerBackground')).toBe('inherited');
    expect(back).toEqual(widgetDraftOf(VIEW));
  });

  it('customizes every colour of one theme at once, from the values the preview shows, keeping the custom ones and the other theme', () => {
    const draft = setOption(widgetDraftOf(VIEW), 'colors.light.surface', '#fafafa');
    const all = customizePalette(draft, 'light', VIEW, WIDGET_COLOR_ROLES);
    const preview = resolvedPreview(draft, VIEW).colors.light;
    expect(all['colors.light.accent']).toBe('#0f766e');
    expect(all['colors.light.ink']).toBe('#000000');
    expect(all['colors.light.surface']).toBe('#fafafa');
    expect(all['colors.light.headerBackground']).toBe(preview.headerBackground);
    expect(all['colors.light.edge']).toBe(preview.edge);
    expect(resolvedPreview(all, VIEW).colors.light).toEqual(preview); // nothing on screen changes
    expect(optionState(all, 'colors.dark.accent')).toBe('inherited');
  });

  it('keeps a custom value when asked to customize it again', () => {
    const draft = setOption(widgetDraftOf(VIEW), 'colors.light.accent', '#123456');
    expect(customizeOption(draft, 'colors.light.accent', VIEW)['colors.light.accent']).toBe('#123456');
  });

  it('changes nothing in the draft it was given', () => {
    const draft = widgetDraftOf(VIEW);
    setOption(draft, 'seal', false);
    inheritOption(draft, 'radius');
    expect(draft).toEqual(widgetDraftOf(VIEW));
  });

  it('reads the value an option shows, custom or inherited', () => {
    const draft = setOption(widgetDraftOf(VIEW), 'colors.dark.ink', '#FFFFFF');
    expect(optionValue(draft, VIEW, 'colors.dark.ink')).toBe('#FFFFFF');
    expect(optionValue(draft, VIEW, 'font')).toBe('host');
    expect(optionValue(draft, VIEW, 'seal')).toBe(true);
    expect(optionValue(draft, VIEW, 'radius')).toBe('4');
  });
});

describe('the preview of the draft', () => {
  it('resolves the draft over the organization over the Tasuke defaults, as the API does', () => {
    expect(resolvedPreview(widgetDraftOf(VIEW), VIEW)).toEqual(VIEW.resolved);
    const preview = resolvedPreview(setOption(inheritOption(widgetDraftOf(VIEW), 'tasu'), 'colors.light.surface', '#F5F5F4'), VIEW);
    expect(preview.tasu).toBe(true);
    expect(preview.colors.light).toMatchObject({ surface: '#f5f5f4', ink: '#000000', accent: '#0f766e', headerBackground: '#0f766e' });
    expect(preview.font).toBe('host');
  });

  it('keeps the logos as saved, which change only through their own routes', () => {
    expect(resolvedPreview(widgetDraftOf(VIEW), VIEW).logo).toEqual({ light: 'logo-light', dark: 'org-dark' });
  });

  it('shows the inherited value of a colour or radius still being typed', () => {
    const preview = resolvedPreview(setOption(setOption(widgetDraftOf(VIEW), 'colors.light.accent', '#0f7'), 'radius', '3.5'), VIEW);
    expect(preview.colors.light.accent).toBe('#1e3a8a');
    expect(preview.radius).toBe(10);
  });
});

describe('saving the draft', () => {
  it('is clean as loaded, and compares canonically: case, spaces and key order do not count', () => {
    expect(isDraftDirty(widgetDraftOf(VIEW), VIEW)).toBe(false);
    expect(isDraftDirty(setOption(widgetDraftOf(VIEW), 'colors.light.accent', ' #0F766E '), VIEW)).toBe(false);
    expect(isDraftDirty(setOption(widgetDraftOf(VIEW), 'radius', ' 4'), VIEW)).toBe(false);
    const reordered = { 'colors.light.accent': '#0f766e', tasu: false, radius: '4' } as const;
    expect(isDraftDirty(reordered, VIEW)).toBe(false);
  });

  it('is dirty when an option changes, is customized at its current value or goes back to inheriting', () => {
    expect(isDraftDirty(setOption(widgetDraftOf(VIEW), 'radius', '5'), VIEW)).toBe(true);
    expect(isDraftDirty(customizeOption(widgetDraftOf(VIEW), 'font', VIEW), VIEW)).toBe(true);
    expect(isDraftDirty(inheritOption(widgetDraftOf(VIEW), 'tasu'), VIEW)).toBe(true);
  });

  it('checks every colour is #rrggbb and the radius a whole number from 0 to 24 before the PUT', () => {
    const draft = setOption(setOption(setOption(widgetDraftOf(VIEW), 'colors.dark.edge', 'red'), 'radius', '25'), 'colors.light.ink', '#12345');
    expect(draftErrors(draft)).toEqual({ 'colors.dark.edge': 'INVALID_COLOR', 'colors.light.ink': 'INVALID_COLOR', radius: 'INVALID_RADIUS' });
    expect(saveBodyOf(draft)).toEqual({ ok: false, errors: draftErrors(draft) });
    expect(draftErrors(setOption(widgetDraftOf(VIEW), 'radius', '-1'))).toEqual({ radius: 'INVALID_RADIUS' });
    expect(draftErrors(setOption(widgetDraftOf(VIEW), 'radius', ''))).toEqual({ radius: 'INVALID_RADIUS' });
    expect(draftErrors(setOption(widgetDraftOf(VIEW), 'radius', '0'))).toEqual({});
  });

  it('builds the body the API takes: nested, colours in lower case, the radius a number, inherited options left out', () => {
    const draft = setOption(setOption(inheritOption(widgetDraftOf(VIEW), 'tasu'), 'colors.dark.headerInk', ' #ABCDEF'), 'variant', 'chat');
    expect(saveBodyOf(draft)).toEqual({ ok: true, body: { radius: 4, variant: 'chat', colors: { light: { accent: '#0f766e' }, dark: { headerInk: '#abcdef' } } } });
    expect(saveBodyOf({})).toEqual({ ok: true, body: {} });
  });
});

describe('the contrast warnings of a view, put on their colours (ADR-0119)', () => {
  const warning = { theme: 'light', pair: 'accent/surface', ratio: 2.1, required: 4.5, field: 'colors.light.accent', suggestion: '#0b5c56' } as const;
  const tint = { theme: 'light', pair: 'ink/customerTint', ratio: 4.2, required: 4.5, field: 'colors.light.ink', suggestion: '#0a0a0a' } as const;
  const withWarnings = (contrastWarnings: readonly unknown[]): ProductWidgetAppearance => ({ ...VIEW, contrastWarnings: contrastWarnings as ProductWidgetAppearance['contrastWarnings'] });

  it('puts each warning on the colour it names, with the suggestion of the first one', () => {
    const second = { ...warning, pair: 'accentInk/accent', suggestion: '#0a4f4a' } as const;
    expect(widgetContrastAdvice(withWarnings([warning, tint, second]))).toEqual({
      fields: {
        'colors.light.accent': { warnings: [warning, second], suggestion: '#0b5c56' },
        'colors.light.ink': { warnings: [tint], suggestion: '#0a0a0a' },
      },
      unplaced: false,
    });
  });

  it('has nothing to say about a view whose pairs all pass', () => {
    expect(widgetContrastAdvice(VIEW)).toEqual({ fields: {}, unplaced: false });
  });

  it.each([
    ['a suggestion that is not a colour', { ...warning, suggestion: 'red;background:url(x)' }],
    ['a field of the other theme', { ...warning, field: 'colors.dark.accent' }],
    ['a theme it does not know', { ...warning, theme: 'sepia', field: 'colors.sepia.accent' }],
    ['a ratio that is not a number', { ...warning, ratio: '2.1' }],
    ['something that is not an object', 'accent/surface'],
  ])('drops %s and keeps the readable warnings beside it', (_label, unreadable) => {
    expect(widgetContrastAdvice(withWarnings([unreadable, tint]))).toEqual({ fields: { 'colors.light.ink': { warnings: [tint], suggestion: '#0a0a0a' } }, unplaced: false });
  });

  it('says a readable warning on a colour the page does not show is not placed, so the page can still say it', () => {
    expect(widgetContrastAdvice(withWarnings([{ ...warning, field: 'colors.light.glow' }]))).toEqual({ fields: {}, unplaced: true });
  });

  it('reads no warnings from a view that carries none', () => {
    expect(widgetContrastAdvice({ ...VIEW, contrastWarnings: undefined as unknown as [] })).toEqual({ fields: {}, unplaced: false });
  });
});

describe('the products an organization appearance leaves below the recommended contrast (ADR-0119)', () => {
  const warning = { theme: 'dark', pair: 'accent/surface', ratio: 3.68, required: 4.5, field: 'colors.dark.accent', suggestion: '#a5b0e6' } as const;

  it('keeps each product named in full with the warnings it can read, and drops a malformed one', () => {
    const productContrastWarnings = [
      { productId: 'p-1', contrastWarnings: [warning] },
      { productId: 'p-2', productName: 'Billing', contrastWarnings: [warning, { ...warning, suggestion: 'red' }] },
      { productId: 'p-3', productName: 'Ops', contrastWarnings: 'x' },
      { productId: 'p-4', productName: 'Sales', contrastWarnings: [{ ...warning, field: 'colors.light.accent' }] },
    ];
    expect(widgetProductWarnings({ ...VIEW, productContrastWarnings } as unknown as Parameters<typeof widgetProductWarnings>[0])).toEqual([
      { productId: 'p-2', productName: 'Billing', contrastWarnings: [warning] },
      { productId: 'p-4', productName: 'Sales', contrastWarnings: [] },
    ]);
  });

  it('lists none for a product view, or when every inheriting product passes', () => {
    expect(widgetProductWarnings(VIEW)).toEqual([]);
    expect(widgetProductWarnings({ ...VIEW, productContrastWarnings: [] })).toEqual([]);
  });
});

describe('a refused save, mapped to its fields', () => {
  it('puts each VALIDATION_FAILED pointer on the option it names, and says when one names no option of the page', () => {
    expect(
      widgetFieldProblems({ fieldErrors: [{ pointer: '#/colors/dark/accent', code: 'invalid_format' }, { pointer: '#/radius', code: 'too_big' }, { pointer: '#/logo' }] }),
    ).toEqual({
      fields: { 'colors.dark.accent': { kind: 'invalid', code: 'invalid_format' }, radius: { kind: 'invalid', code: 'too_big' } },
      unplaced: true,
    });
    expect(widgetFieldProblems({ fieldErrors: [{ pointer: '/radius' }] }).fields).toEqual({ radius: { kind: 'invalid' } });
  });

  it('reads a refusal the BFF forwarded: its code and its pointers', () => {
    const invalid = { data: { data: { code: 'VALIDATION_FAILED', errors: [{ pointer: '#/colors/light/edge', detail: 'x' }] } } };
    expect(widgetAppearanceRefusal(invalid)).toEqual({ code: 'VALIDATION_FAILED', fields: { 'colors.light.edge': { kind: 'invalid' } }, unplaced: false });
    expect(widgetAppearanceRefusal(new Error('offline'))).toEqual({ code: 'UNKNOWN', fields: {}, unplaced: false });
  });

  it('never takes contrast for a refusal: a contrast member of another refusal lands on no field and lists no product', () => {
    const violation = { theme: 'light', pair: 'accent/surface', ratio: 2.1, required: 4.5, field: 'colors.light.accent', suggestion: '#0b5c56' };
    const refused = { data: { data: { code: 'INSUFFICIENT_ROLE', violations: [violation], products: [{ productId: 'p-1', productName: 'Billing', violations: [violation] }] } } };
    expect(widgetAppearanceRefusal(refused)).toEqual({ code: 'INSUFFICIENT_ROLE', fields: {}, unplaced: false });
  });
});

describe('the brand under the options of the widget (ADR-0163 §3)', () => {
  const view = {
    ...viewOf({ radius: 1 }, { font: 'host', colors: { light: { ink: '#222222' } } }),
    brand: { colors: { light: { accent: '#0f766e' } } },
    organizationBrand: { radius: 9, colors: { light: { ink: '#333333', edge: '#767676' } }, logo: { light: 'org-sun' } },
  };

  it('says which level an inherited option comes from, the closest one that sets it', () => {
    expect(inheritedSource(view, 'colors.light.accent')).toBe('brand');
    expect(inheritedSource(view, 'colors.light.ink')).toBe('organization');
    expect(inheritedSource(view, 'colors.light.edge')).toBe('organizationBrand');
    expect(inheritedSource(view, 'theme')).toBe('default');
    expect([inheritedLogoSource(view, 'light'), inheritedLogoSource(view, 'dark')]).toEqual(['organizationBrand', undefined]);
  });

  it('previews the draft over every level, and goes back to the brand when an option inherits again', () => {
    expect(resolvedPreview(widgetDraftOf(view), view)).toMatchObject({ radius: 1, font: 'host', colors: { light: { accent: '#0f766e', ink: '#222222', edge: '#767676' } }, logo: { light: 'org-sun' } });
    expect(resolvedPreview(inheritOption(widgetDraftOf(view), 'radius'), view).radius).toBe(9);
  });

  it('reads a brand as the same page state: the organization\'s brand above a product\'s, and nothing of a surface saved', () => {
    const { colors, radius, logo, tasuCategory } = resolveWidgetAppearance({ product: { radius: 3 }, organization: { colors: { light: { accent: '#0f766e' } } } });
    const state = brandView({ options: { radius: 3 }, organization: { colors: { light: { accent: '#0f766e' } } }, resolved: { colors, radius, logo, tasuCategory }, contrastWarnings: [] });
    expect([inheritedSource(state, 'colors.light.accent'), inheritedSource(state, 'radius')]).toEqual(['organizationBrand', 'default']);
    expect(resolvedPreview(widgetDraftOf(state), state)).toEqual(state.resolved);
    expect(saveBodyOf(setOption(widgetDraftOf(state), 'colors.dark.accent', '#A5B4FC'))).toEqual({ ok: true, body: { radius: 3, colors: { dark: { accent: '#a5b4fc' } } } });
  });
});

describe('the highlight of a brand (ADR-0182 §1)', () => {
  const brandOf = (options: ProductBrand['options'], organization: ProductBrand['organization'] = {}) =>
    brandView({ options, organization, resolved: resolveWidgetAppearance({ product: options, organization: {}, organizationBrand: organization }), contrastWarnings: [] });

  it('shows nothing while no level has one, and starts in an amber that is told from the header of its theme', () => {
    const view = brandOf({});
    expect([optionValue({}, view, 'colors.light.highlight'), inheritedSource(view, 'colors.light.highlight')]).toEqual(['', 'default']);
    expect(customizeOption({}, 'colors.light.highlight', view)).toEqual({ 'colors.light.highlight': '#ffc53d' });
    expect(customizeOption({}, 'colors.dark.highlight', view)).toEqual({ 'colors.dark.highlight': '#7a4a00' });
  });

  it('is customized from the one of the organization, saved, checked and warned about as any other colour', () => {
    const view = brandOf({ colors: { dark: { highlight: '#7a4a00' } } }, { colors: { light: { highlight: '#00c2a8' } } });
    expect(widgetDraftOf(view)).toEqual({ 'colors.dark.highlight': '#7a4a00' });
    const draft = customizeOption(widgetDraftOf(view), 'colors.light.highlight', view);
    expect(saveBodyOf(draft)).toEqual({ ok: true, body: { colors: { light: { highlight: '#00c2a8' }, dark: { highlight: '#7a4a00' } } } });
    expect(resolvedPreview(setOption(draft, 'colors.light.highlight', '#FFC53D'), view).colors.light).toMatchObject({ highlight: '#ffc53d', highlightInk: '#111827' });
    expect(draftErrors(setOption(draft, 'colors.light.highlight', 'amber'))).toEqual({ 'colors.light.highlight': 'INVALID_COLOR' });
    const warning = { theme: 'light', pair: 'highlight/headerBackground', ratio: 2.1, required: 3, field: 'colors.light.highlight', suggestion: '#ffc53d' } as const;
    expect(widgetContrastAdvice({ ...view, contrastWarnings: [warning] })).toEqual({ fields: { 'colors.light.highlight': { warnings: [warning], suggestion: '#ffc53d' } }, unplaced: false });
  });

  it('is left out when every colour of a theme is customized and nobody chose one', () => {
    expect(customizePalette({}, 'light', brandOf({}), BRAND_COLOR_ROLES)).not.toHaveProperty(['colors.light.highlight']);
    expect(customizePalette({}, 'light', brandOf({}, { colors: { light: { highlight: '#00c2a8' } } }), BRAND_COLOR_ROLES)).toMatchObject({ 'colors.light.highlight': '#00c2a8' });
  });
});

describe('the public pages, read by the same page state (ADR-0163 §5)', () => {
  const pagesOf = (options: ProductPublicPages['options'], above: Partial<Pick<ProductPublicPages, 'brand' | 'organization' | 'organizationBrand'>> = {}): ProductPublicPages => {
    const { brand = {}, organization = {}, organizationBrand = {} } = above;
    return { options, brand, organization, organizationBrand, resolved: resolvePublicPages({ product: options, productBrand: brand, organization, organizationBrand }), contrastWarnings: [] };
  };
  const view = publicPagesView(
    pagesOf(
      { header: 'logo', radius: 4, texts: { es: { footer: 'Escríbenos.' } } },
      { brand: { colors: { light: { accent: '#0f766e' } } }, organization: { rating: 'numbers', texts: { es: { footer: 'De la organización', formTitle: 'Tus datos' } } }, organizationBrand: { radius: 6 } },
    ),
  );

  it('holds each option and each text of each language on its own, and says where the rest come from', () => {
    const draft = widgetDraftOf(view);
    expect(draft).toEqual({ header: 'logo', radius: '4', 'texts.es.footer': 'Escríbenos.' });
    expect((['rating', 'texts.es.formTitle', 'colors.light.accent', 'background', 'texts.en.footer'] as const).map((key) => inheritedSource(view, key))).toEqual(['organization', 'organization', 'brand', 'default', 'default']);
    expect(optionValue(draft, view, 'texts.es.formTitle')).toBe('Tus datos');
    expect(optionValue(inheritOption(draft, 'texts.es.footer'), view, 'texts.es.footer')).toBe('De la organización');
    expect(customizeOption(draft, 'rating', view).rating).toBe('numbers');
  });

  it('previews the draft as the API resolves it, a text still empty showing the inherited one', () => {
    const draft = setOption(setOption(widgetDraftOf(view), 'background', 'brand'), 'texts.en.surveyQuestion', '  How was it? ');
    const pages = resolvedPages(draft, view);
    expect(pages).toMatchObject({ header: 'logo', background: 'brand', rating: 'numbers', radius: 4 });
    expect([pages.texts.en.surveyQuestion, pages.texts.es.footer, pages.colors.light.accent]).toEqual(['How was it?', 'Escríbenos.', '#0f766e']);
    expect(resolvedPages(setOption(draft, 'texts.es.footer', ' '), view).texts.es.footer).toBe('De la organización');
    expect(resolvedPages({}, publicPagesView(pagesOf({})))).toEqual(DEFAULT_PUBLIC_PAGES);
  });

  it('saves only its own options, the texts trimmed, and refuses one that is empty or too long', () => {
    const draft = setOption(setOption(widgetDraftOf(view), 'texts.en.formTitle', ' Your details '), 'theme', 'auto');
    expect(saveBodyOf(draft)).toEqual({ ok: true, body: { header: 'logo', radius: 4, theme: 'auto', texts: { es: { footer: 'Escríbenos.' }, en: { formTitle: 'Your details' } } } });
    const wrong = setOption(setOption(draft, 'texts.es.footer', ' '), 'texts.es.surveyQuestion', 'x'.repeat(121));
    expect(saveBodyOf(wrong)).toEqual({ ok: false, errors: { 'texts.es.footer': 'EMPTY_TEXT', 'texts.es.surveyQuestion': 'TEXT_TOO_LONG' } });
  });

  it('compares a text as it would be saved: spaces around it do not count, and digits are text', () => {
    const saved = publicPagesView(pagesOf({ texts: { es: { footer: '07' } } }));
    expect(isDraftDirty(setOption(widgetDraftOf(saved), 'texts.es.footer', ' 07 '), saved)).toBe(false);
    expect(isDraftDirty(setOption(widgetDraftOf(saved), 'texts.es.footer', '7'), saved)).toBe(true);
  });

  it('puts a refusal of the API on its text, and reads the organization with only its brand above', () => {
    expect(widgetFieldProblems({ fieldErrors: [{ pointer: '#/texts/es/footer', code: 'too_big' }] })).toEqual({ fields: { 'texts.es.footer': { kind: 'invalid', code: 'too_big' } }, unplaced: false });
    const { options, resolved, contrastWarnings } = pagesOf({ rating: 'numbers' });
    const organization = publicPagesView({ options, brand: { radius: 9 }, resolved, contrastWarnings });
    expect([inheritedSource(organization, 'radius'), inheritedSource(organization, 'header')]).toEqual(['organizationBrand', 'default']);
  });
});

describe('the organization view, read by the same page state (ADR-0107 §22)', () => {
  const options = { radius: 6, colors: { dark: { accent: '#c4b5fd' } } };
  const warning = { theme: 'dark', pair: 'accent/surface', ratio: 3.68, required: 4.5, field: 'colors.dark.accent', suggestion: '#a5b0e6' } as const;
  const organization = {
    options,
    brand: {},
    resolved: resolveWidgetAppearance({ product: options, organization: {} }),
    contrastWarnings: [warning],
    productContrastWarnings: [{ productId: 'p-1', productName: 'Billing', contrastWarnings: [warning] }],
  };

  it('has nothing above it but the Tasuke defaults, so every option it leaves out is the default, and keeps its warnings', () => {
    const view = organizationWidgetView(organization);
    expect(view).toEqual({ options, organization: {}, organizationBrand: {}, resolved: organization.resolved, contrastWarnings: [warning], productContrastWarnings: organization.productContrastWarnings });
    expect(widgetDraftOf(view)).toEqual({ radius: '6', 'colors.dark.accent': '#c4b5fd' });
    expect(inheritedSource(view, 'colors.dark.accent')).toBe('default');
    expect(inheritedSource(view, 'font')).toBe('default');
    expect(resolvedPreview(inheritOption(widgetDraftOf(view), 'radius'), view).radius).toBe(10);
    expect(widgetProductWarnings(view)).toEqual(organization.productContrastWarnings);
  });
});

describe('the retry of a widget appearance page', () => {
  it('reads the view again even when the workspace rejects, and answers that rejection instead of rejecting', async () => {
    const offline = new Error('offline');
    const view = vi.fn(() => Promise.resolve());
    await expect(retryWidgetReads(() => Promise.reject(offline), view)).resolves.toBe(offline);
    expect(view).toHaveBeenCalledTimes(1);
  });

  it('answers nothing once the workspace answers, whatever the view does', async () => {
    await expect(retryWidgetReads(() => Promise.resolve(), () => Promise.reject(new Error('down')))).resolves.toBeUndefined();
    await expect(retryWidgetReads(() => Promise.resolve(), () => undefined)).resolves.toBeUndefined();
  });
});

describe('the latest retry of the widget pages', () => {
  it('settles only the latest retry, whatever order they answer in', async () => {
    let rejectFirst: (reason: unknown) => void = () => undefined;
    const workspace = vi.fn<() => Promise<unknown>>().mockReturnValueOnce(new Promise((_resolve, reject) => (rejectFirst = reject))).mockResolvedValueOnce(undefined);
    const settle = vi.fn();
    const retries = latestWidgetRetry(workspace, () => undefined, settle);
    const first = retries.run();
    await retries.run();
    rejectFirst(new Error('offline'));
    await first;
    expect(settle.mock.calls).toEqual([[undefined]]);
  });

  it('clears a settled failure once the workspace answers by another read', async () => {
    const settle = vi.fn();
    const retries = latestWidgetRetry(() => Promise.reject(new Error('offline')), () => undefined, settle);
    await retries.run();
    retries.forget();
    expect(settle.mock.calls).toEqual([[expect.any(Error)], [undefined]]);
  });

  it('keeps a retry in flight when forgetting: its outcome still applies', async () => {
    let rejectInFlight: (reason: unknown) => void = () => undefined;
    const pending = new Promise((_resolve, reject) => (rejectInFlight = reject));
    const settle = vi.fn();
    const retries = latestWidgetRetry(() => pending, () => undefined, settle);
    const inFlight = retries.run();
    retries.forget();
    const offline = new Error('offline');
    rejectInFlight(offline);
    await inFlight;
    expect(settle.mock.calls).toEqual([[undefined], [offline]]);
  });

  it('still settles only the latest of overlapping retries after a forget', async () => {
    let rejectFirst: (reason: unknown) => void = () => undefined;
    const workspace = vi.fn<() => Promise<unknown>>().mockReturnValueOnce(new Promise((_resolve, reject) => (rejectFirst = reject))).mockResolvedValueOnce(undefined);
    const settle = vi.fn();
    const retries = latestWidgetRetry(workspace, () => undefined, settle);
    const first = retries.run();
    retries.forget();
    await retries.run();
    rejectFirst(new Error('offline'));
    await first;
    expect(settle.mock.calls).toEqual([[undefined], [undefined]]);
  });

});

describe('the category of Tasu of a brand (ADR-0185 §1)', () => {
  const brandOf = (options: ProductBrand['options'], organization: ProductBrand['organization'] = {}) =>
    brandView({ options, organization, resolved: resolveWidgetAppearance({ product: options, organization: {}, organizationBrand: organization }), contrastWarnings: [] });

  it('is General while no level chose one, and says which level did', () => {
    expect([optionValue({}, brandOf({}), 'tasuCategory'), inheritedSource(brandOf({}), 'tasuCategory')]).toEqual(['general', 'default']);
    const inherited = brandOf({}, { tasuCategory: 'construction' });
    expect([optionValue({}, inherited, 'tasuCategory'), inheritedSource(inherited, 'tasuCategory')]).toEqual(['construction', 'organizationBrand']);
  });

  it('is customized, previewed and saved as any other option, General over the one of the organization too', () => {
    const view = brandOf({ tasuCategory: 'construction' }, { tasuCategory: 'construction' });
    expect(widgetDraftOf(view)).toEqual({ tasuCategory: 'construction' });
    const draft = setOption(widgetDraftOf(view), 'tasuCategory', 'general');
    expect(resolvedPreview(draft, view).tasuCategory).toBe('general');
    expect(saveBodyOf(draft)).toEqual({ ok: true, body: { tasuCategory: 'general' } });
    expect(saveBodyOf(inheritOption(draft, 'tasuCategory'))).toEqual({ ok: true, body: {} });
  });
});
