// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import type { ProductWidgetAppearance } from '@tasuke/sdk';
import { WIDGET_COLOR_ROLES, resolvePublicPages, resolveWidgetAppearance } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import { i18n } from '../../../test-support/setup';
import { PUBLIC_PAGE_SAMPLE } from '../../../utils/public-page-sample';
import { publicPagesView } from '../../../utils/widget-appearance';
import WidgetAppearancePanel from '../WidgetAppearancePanel.vue';

/** The «Widget» panel on its own (ADR-0107 §22): a new view of the level it edits keeps an unsaved draft, a view of another level or product never does. */
const t = (key: string, values: Record<string, unknown> = {}): string => i18n.global.t(key, values);

function viewOf(
  options: ProductWidgetAppearance['options'],
  organization: ProductWidgetAppearance['organization'] = {},
  contrastWarnings: ProductWidgetAppearance['contrastWarnings'] = [],
): ProductWidgetAppearance {
  return { options, organization, brand: {}, organizationBrand: {}, resolved: resolveWidgetAppearance({ product: options, organization }), contrastWarnings };
}

const mountPanel = (subject: string, view: ProductWidgetAppearance, calls: { save?: () => Promise<ProductWidgetAppearance>; uploadLogo?: () => Promise<ProductWidgetAppearance> } = {}) =>
  mount(WidgetAppearancePanel, {
    props: {
      subject,
      productName: 'Billing',
      view,
      logoUrl: (theme: string, ref: string) => `/logos/${theme}?v=${ref}`,
      save: calls.save ?? vi.fn(),
      uploadLogo: calls.uploadLogo ?? vi.fn(),
      removeLogo: vi.fn(),
    },
  });
const problem = (status: number, data: Record<string, unknown>): Error => Object.assign(new Error('refused'), { statusCode: status, data });
const radius = (wrapper: VueWrapper): string => wrapper.get<HTMLInputElement>('[data-option="radius"] input').element.value;
const saveButton = (wrapper: VueWrapper): HTMLButtonElement => {
  const button = wrapper.findAll('button').find((candidate) => candidate.text().includes(t('config.widget.save')));
  if (button === undefined) throw new Error('no save button');
  return button.element;
};

describe('the widget appearance panel', () => {
  it('drops an unsaved draft when a view of another product arrives, and shows that product as it is', async () => {
    const wrapper = mountPanel('product:a', viewOf({ radius: 4 }));
    await wrapper.get('[data-option="radius"] input').setValue('8');
    expect(saveButton(wrapper).disabled).toBe(false);

    await wrapper.setProps({ subject: 'product:b', view: viewOf({ radius: 16 }, { colors: { light: { accent: '#b91c1c' } } }) });
    await flushPromises();
    expect(radius(wrapper)).toBe('16');
    expect(wrapper.get('[data-option="colors.light.accent"]').text()).toContain('#b91c1c');
    expect(saveButton(wrapper).disabled).toBe(true);
  });

  it('keeps an unsaved draft over a new view of the same product', async () => {
    const wrapper = mountPanel('product:a', viewOf({ radius: 4 }));
    await wrapper.get('[data-option="radius"] input').setValue('8');

    await wrapper.setProps({ view: viewOf({ radius: 20 }, { colors: { light: { accent: '#b91c1c' } } }) });
    await flushPromises();
    expect(radius(wrapper)).toBe('8');
    expect(wrapper.get('[data-option="colors.light.accent"]').text()).toContain('#b91c1c');
    expect(saveButton(wrapper).disabled).toBe(false);
  });

  it('shows the warnings of the saved view beside their colours, as warnings and not as invalid fields, each with its suggestion (ADR-0119)', () => {
    const accent = { theme: 'light', pair: 'accent/surface', ratio: 1.6, required: 4.5, field: 'colors.light.accent', suggestion: '#0f5c56' } as const;
    const edge = { theme: 'light', pair: 'edge/surface', ratio: 1.2, required: 3, field: 'colors.light.edge', suggestion: '#8d95a8' } as const;
    const wrapper = mountPanel('product:a', viewOf({ colors: { light: { accent: '#e0f2f1' } } }, {}, [accent, edge]));

    const own = wrapper.get('[data-option="colors.light.accent"]');
    const state = own.get('[data-part="state"]');
    expect(state.attributes('data-state')).toBe('warn');
    expect(state.text()).toContain(t('config.widget.colors.warning', { pairs: t('config.widget.colors.pair.accent/surface') }));
    expect(state.text()).toContain('1,6:1');
    expect(own.get('input[data-part="color-text"]').attributes('aria-invalid')).toBeUndefined();
    expect(own.get('[data-part="suggest"]').text()).toBe(t('common.colorField.suggest', { value: '#0f5c56' }));

    const inherited = wrapper.get('[data-option="colors.light.edge"]');
    expect(inherited.get('[data-part="contrast-warning"]').text()).toContain(t('config.widget.colors.pair.edge/surface'));
    expect(inherited.get('[data-part="suggest"]').text()).toBe(t('common.colorField.suggest', { value: '#8d95a8' }));
    expect(wrapper.find('[data-part="widget-refusal"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="widget-contrast-warnings"]').classes()).toContain('notice--warning');
  });

  it('says «Se comprueba al guardar» once a warned colour changes, and the warning again when it is back to the saved value', async () => {
    const accent = { theme: 'light', pair: 'accent/surface', ratio: 1.6, required: 4.5, field: 'colors.light.accent', suggestion: '#0f5c56' } as const;
    const wrapper = mountPanel('product:a', viewOf({ colors: { light: { accent: '#e0f2f1' } } }, {}, [accent]));
    const field = () => wrapper.get('[data-option="colors.light.accent"]');
    await field().get('input[data-part="color-text"]').setValue('#123456');
    expect(field().get('[data-part="state"]').text()).toBe(t('config.widget.colors.pending'));
    expect(field().find('[data-part="suggest"]').exists()).toBe(false);
    await field().get('input[data-part="color-text"]').setValue('#e0f2f1');
    expect(field().get('[data-part="state"]').attributes('data-state')).toBe('warn');
  });

  it('drops the refusal, the re-check note, the logo error and the checked fields of one product when another product arrives', async () => {
    const accent = { theme: 'light', pair: 'accent/surface', ratio: 1.6, required: 4.5, field: 'colors.light.accent', suggestion: '#0f5c56' } as const;
    const wrapper = mountPanel('product:a', viewOf({ radius: 4, colors: { light: { accent: '#e0f2f1' } } }, {}, [accent]), {
      save: () => Promise.reject(problem(422, { code: 'VALIDATION_FAILED', errors: [{ pointer: '#/radius', detail: 'x' }] })),
      uploadLogo: () => Promise.reject(problem(415, { code: 'UNSUPPORTED_WIDGET_LOGO_TYPE' })),
    });
    await wrapper.get('[data-option="radius"] input').setValue('8');
    saveButton(wrapper).click();
    await flushPromises();
    await wrapper.get('[data-option="colors.light.accent"] [data-part="suggest"]').trigger('click');
    const input = wrapper.get<HTMLInputElement>('[data-logo="light"] input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [new File([new Uint8Array([1])], 'logo.svg', { type: 'image/svg+xml' })] });
    await input.trigger('change');
    await flushPromises();
    expect(wrapper.find('[data-part="widget-refusal"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="widget-recheck"]').exists()).toBe(true);
    expect(wrapper.find('[data-logo="light"] [data-part="logo-error"]').exists()).toBe(true);

    await wrapper.setProps({ subject: 'product:b', view: viewOf({ radius: 16 }) });
    await flushPromises();
    expect(wrapper.find('[data-part="widget-refusal"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="widget-recheck"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="widget-contrast-warnings"]').exists()).toBe(false);
    expect(wrapper.find('[data-logo="light"] [data-part="logo-error"]').exists()).toBe(false);
    await wrapper.get('[data-option="radius"] input').setValue('30'); // checked only on the next save, not as typed
    expect(wrapper.get('[data-option="radius"]').text()).not.toContain(t('config.widget.shape.radiusInvalid'));
  });

  it('leads with what is only the widget\'s, says which brand it wears with a link to it, and lets it be replaced after (ADR-0163 §4)', async () => {
    const view = { ...viewOf({}), brand: { colors: { light: { accent: '#0f766e' } } }, organizationBrand: { radius: 6 } };
    const wrapper = mountPanel('product:a', view);
    await wrapper.setProps({ brandPage: '/product/brand' });
    expect(wrapper.findAll('[data-card]').map((card) => card.attributes('data-card'))).toEqual(['mode', 'pieces', 'worn-brand', 'brand', 'colors', 'shape']);
    expect(wrapper.get('[data-card="worn-brand"]').text()).toContain(t('config.widget.worn.product'));
    expect(wrapper.find('[data-card="worn-brand"] [data-part="brand-link"]').exists()).toBe(true);
    expect(wrapper.get('[data-option="colors.light.accent"] [data-part="inherit-source"]').text()).toContain(t('config.widget.inherit.brand'));
    expect(wrapper.get('[data-option="radius"] [data-part="inherit-source"]').text()).toContain(t('config.widget.inherit.organizationBrand'));
    expect(wrapper.get('[data-part="colors-reset"]').text()).toBe(t('config.widget.colors.resetToBrand'));
  });

  it('edits only the logos, the colours, the radius and the Tasu of a brand, and previews every surface that wears it (ADR-0163 §4)', async () => {
    const save = vi.fn(() => Promise.resolve(viewOf({ radius: 8 })));
    const wrapper = mountPanel('organization', viewOf({ radius: 4 }), { save });
    await wrapper.setProps({ kind: 'brand', level: 'organization' });
    expect(wrapper.findAll('[data-card]').map((card) => card.attributes('data-card'))).toEqual(['brand', 'colors', 'shape', 'tasu']);
    expect(wrapper.find('[data-option="theme"]').exists()).toBe(false);
    await wrapper.get('[data-part="widget-preview"] select').setValue('survey');
    expect(wrapper.get('[data-part="page-drawing"]').attributes('data-page')).toBe('survey');
    await wrapper.get('[data-option="radius"] input').setValue('8');
    expect(wrapper.get('[data-part="page-drawing"]').attributes('style')).toContain('--p-radius: 8px');
    await wrapper.get('[data-part="widget-preview"] select').setValue('form');
    expect(wrapper.get('[data-part="page-drawing"]').text()).toContain('Completa tu solicitud');
    expect(wrapper.get('[data-part="page-drawing"]').text()).toContain(PUBLIC_PAGE_SAMPLE.es.requiredTitle);
    saveButton(wrapper).click();
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ radius: 8 });
  });

  it('offers the highlight only in a brand, says when there is none, and shows it on the cover of the academy once it is chosen (ADR-0182 §1)', async () => {
    const save = vi.fn(() => Promise.resolve(viewOf({})));
    const wrapper = mountPanel('organization', viewOf({}), { save });
    const option = () => wrapper.find('[data-option="colors.light.highlight"]');
    expect(option().exists()).toBe(false);
    await wrapper.setProps({ kind: 'publicPages' });
    expect(option().exists()).toBe(false);
    await wrapper.setProps({ kind: 'brand', level: 'organization' });
    expect(option().get('[data-part="inherited-value"]').text()).toBe(t('config.widget.colors.role.highlight.none'));
    expect(option().find('.wopt__swatch').exists()).toBe(false);

    await wrapper.get('[data-part="colors-customize"]').trigger('click');
    expect(wrapper.find('[data-part="colors-customize"]').exists()).toBe(false);
    expect(option().attributes('data-state')).toBe('inherited');
    await wrapper.get('[data-part="colors-reset"]').trigger('click');

    const drawing = () => wrapper.find('[data-part="academy-drawing"]');
    expect(drawing().exists()).toBe(false);
    await option().get('[data-part="customize"]').trigger('click');
    expect(drawing().attributes('style')).toContain('--c-highlight: #ffc53d');
    expect(drawing().attributes('style')).toContain('--c-on-highlight: #111827');
    expect(wrapper.get('[data-part="widget-preview"] .sr-only').text()).toContain('#ffc53d');
    saveButton(wrapper).click();
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ colors: { light: { highlight: '#ffc53d' } } });
  });

  it.each(['widget', 'publicPages'] as const)('leaves the highlight of the brand out of the colours it customizes in %s, which has no such option (ADR-0182 §1)', async (kind) => {
    const save = vi.fn(() => Promise.resolve(viewOf({})));
    const brand = { colors: { light: { highlight: '#ffc53d' } } };
    const resolved = resolveWidgetAppearance({ product: {}, organization: {}, productBrand: brand });
    const wrapper = mountPanel('product:a', { ...viewOf({}), brand, resolved }, { save });
    await wrapper.setProps({ kind });
    await wrapper.get('[data-part="colors-customize"]').trigger('click');
    saveButton(wrapper).click();
    await flushPromises();
    expect(save).toHaveBeenCalledExactlyOnceWith({ colors: { light: Object.fromEntries(WIDGET_COLOR_ROLES.map((role) => [role, resolved.colors.light[role]])) } });
  });

  it('offers the category of Tasu only in a brand, draws each one, and shows the chosen one where the widget has nothing to list (ADR-0185 §1)', async () => {
    const save = vi.fn(() => Promise.resolve(viewOf({})));
    const wrapper = mountPanel('organization', viewOf({}), { save });
    const option = () => wrapper.find('[data-option="tasuCategory"]');
    expect(option().exists()).toBe(false);
    await wrapper.setProps({ kind: 'publicPages' });
    expect(option().exists()).toBe(false);
    await wrapper.setProps({ kind: 'brand', level: 'organization' });
    expect(option().get('[data-part="inherited-value"]').text()).toBe(t('config.brand.tasu.category.general.label'));

    await option().get('[data-part="customize"]').trigger('click');
    const cards = option().findAll('[data-part="option-card"]');
    expect(cards.map((card) => card.get('.option__label').text())).toEqual([t('config.brand.tasu.category.general.label'), t('config.brand.tasu.category.construction.label')]);
    const pictures = (card: (typeof cards)[number]) => card.findAll('[data-part="tasu"]').map((picture) => picture.attributes('src'));
    expect(pictures(cards[0]!)).toEqual(['/brand/tasu-inbox-zero.webp', '/brand/tasu-searching.webp', '/brand/tasu-fixing.webp']);
    expect(pictures(cards[1]!)).toEqual(['/brand/tasu-inbox-zero-construction.webp', '/brand/tasu-searching-construction.webp', '/brand/tasu-fixing-construction.webp']);

    await wrapper.get('[data-part="widget-preview"] select').setValue('academy');
    await option().get('input[value="construction"]').setValue(true);
    expect(wrapper.get('[data-part="widget-preview"] select').element).toHaveProperty('value', 'widget');
    expect(wrapper.get('[data-part="preview-drawing"]').attributes('data-view')).toBe('empty');
    expect(wrapper.get('[data-part="preview-tasu"]').attributes('src')).toBe('/brand/tasu-inbox-zero-construction.webp');
    saveButton(wrapper).click();
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ tasuCategory: 'construction' });
  });

  it('shows in a product the category it takes from the brand of the organization, and lets it go back to General (ADR-0185 §1)', async () => {
    const save = vi.fn(() => Promise.resolve(viewOf({})));
    const organizationBrand = { tasuCategory: 'construction' } as const;
    const resolved = resolveWidgetAppearance({ product: {}, organization: {}, organizationBrand });
    const wrapper = mountPanel('product:a', { ...viewOf({}), organizationBrand, resolved }, { save });
    await wrapper.setProps({ kind: 'brand' });
    const option = () => wrapper.get('[data-option="tasuCategory"]');
    expect(option().get('[data-part="inherited-value"]').text()).toBe(t('config.brand.tasu.category.construction.label'));
    expect(option().get('[data-part="inherit-source"]').text()).toContain(t('config.widget.inherit.organizationBrand'));
    await option().get('[data-part="customize"]').trigger('click');
    await option().get('input[value="general"]').setValue(true);
    saveButton(wrapper).click();
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ tasuCategory: 'general' });
  });

  it('draws the cover of the academy in the ink of its header while the brand has no highlight, in the theme of the open tab (ADR-0182 §1)', async () => {
    const wrapper = mountPanel('organization', viewOf({}));
    await wrapper.setProps({ kind: 'brand', level: 'organization' });
    await wrapper.get('[data-part="widget-preview"] select').setValue('academy');
    const { light, dark } = resolveWidgetAppearance({ product: {}, organization: {} }).colors;
    const painted = () => wrapper.get('[data-part="academy-drawing"]').attributes('style');
    for (const color of [`--c-highlight: ${light.headerInk}`, `--c-on-highlight: ${light.headerBackground}`]) expect(painted()).toContain(color);
    await wrapper.findAll('[data-part="color-tabs"] [role="tab"]')[1]!.trigger('click');
    expect(painted()).toContain(`--c-highlight: ${dark.headerInk}`);
  });

  it('edits the design, the rating and the texts of the public pages, and previews both with their states, their language and their screen (ADR-0163 §4, §5)', async () => {
    const options = { texts: { es: { footer: 'Escríbenos.' } } };
    const view = publicPagesView({ options, brand: { radius: 6 }, organization: { rating: 'numbers' }, organizationBrand: {}, resolved: resolvePublicPages({ product: options, productBrand: { radius: 6 }, organization: { rating: 'numbers' } }), contrastWarnings: [] });
    const save = vi.fn(() => Promise.resolve(view as ProductWidgetAppearance));
    const wrapper = mountPanel('product:a', view as ProductWidgetAppearance, { save });
    await wrapper.setProps({ kind: 'publicPages', brandPage: '/product/brand' });
    expect(wrapper.findAll('[data-card]').map((card) => card.attributes('data-card'))).toEqual(['layout', 'rating', 'texts', 'worn-brand', 'brand', 'colors', 'shape']);
    expect(wrapper.find('[data-option="font"]').exists()).toBe(false);
    expect(wrapper.get('[data-option="rating"] [data-part="inherit-source"]').text()).toContain(t('config.widget.inherit.organization'));

    const drawing = () => wrapper.get('[data-part="page-drawing"]');
    expect(drawing().text()).toContain('Escríbenos.');
    await wrapper.get('[data-option="background"] [data-part="customize"]').trigger('click');
    await wrapper.get('[data-option="background"] input[value="brand"]').setValue(true);
    expect(drawing().attributes('data-background')).toBe('brand');

    await wrapper.findAll('[data-part="text-languages"] [role="tab"]')[1]?.trigger('click');
    await wrapper.get('[data-option="texts.en.surveyQuestion"] [data-part="customize"]').trigger('click');
    await wrapper.get('[data-option="texts.en.surveyQuestion"] input').setValue('How was it?');
    expect(drawing().text()).toContain('How was it?');
    expect(drawing().text()).toContain(PUBLIC_PAGE_SAMPLE.en.submit);
    await wrapper.get('[data-part="preview-state"] select').setValue('done');
    expect(drawing().text()).toContain(PUBLIC_PAGE_SAMPLE.en.thanks);
    await wrapper.findAll('[data-part="preview-pages"] [role="tab"]')[1]?.trigger('click');
    expect([drawing().attributes('data-page'), drawing().attributes('data-state')]).toEqual(['form', 'open']);
    await wrapper.get('[data-part="preview-device"] select').setValue('computer');
    expect(drawing().attributes('data-device')).toBe('computer');

    saveButton(wrapper).click();
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ background: 'brand', texts: { es: { footer: 'Escríbenos.' }, en: { surveyQuestion: 'How was it?' } } });
  });

  it('says beside a text that it cannot be saved empty, opens its language, and saves nothing', async () => {
    const options = { texts: { en: { footer: 'Write to us.' } } };
    const view = publicPagesView({ options, brand: {}, organization: {}, organizationBrand: {}, resolved: resolvePublicPages({ product: options, organization: {} }), contrastWarnings: [] });
    const save = vi.fn();
    const wrapper = mountPanel('product:a', view as ProductWidgetAppearance, { save });
    await wrapper.setProps({ kind: 'publicPages' });
    const languages = () => wrapper.findAll('[data-part="text-languages"] [role="tab"]');
    await languages()[1]?.trigger('click');
    await wrapper.get('[data-option="texts.en.footer"] textarea').setValue(' ');
    await languages()[0]?.trigger('click');
    saveButton(wrapper).click();
    await flushPromises();
    expect(save).not.toHaveBeenCalled();
    expect(wrapper.get('[data-option="texts.en.footer"]').text()).toContain(t('config.publicPages.texts.empty'));
  });
});
