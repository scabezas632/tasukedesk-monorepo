// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import type { ProductWidgetAppearance } from '@tasuke/sdk';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import { i18n } from '../../../test-support/setup';
import WidgetAppearancePanel from '../WidgetAppearancePanel.vue';

/** The «Widget» panel on its own (ADR-0107 §22): a new view of the level it edits keeps an unsaved draft, a view of another level or product never does. */
const t = (key: string): string => i18n.global.t(key);

function viewOf(options: ProductWidgetAppearance['options'], organization: ProductWidgetAppearance['organization'] = {}): ProductWidgetAppearance {
  return { options, organization, resolved: resolveWidgetAppearance({ product: options, organization }) };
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

  it('shows the logos it inherits without offering to change them when the level has no logo of its own (a product group, ADR-0116 §5)', () => {
    const wrapper = mount(WidgetAppearancePanel, {
      props: { subject: 'group:g1', productName: 'Suite', view: viewOf({}, { logo: { light: 'org-light' } }), logoUrl: (theme: string, ref: string) => `/logos/${theme}?v=${ref}`, save: vi.fn() },
    });
    expect(wrapper.find('[data-logo="light"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="logos-inherited"]').text()).toBe(t('config.widget.brand.logoInherited'));
    expect(wrapper.find('[data-option="radius"]').exists()).toBe(true);
  });

  it('drops the refusal, the suggestion, the logo error and the checked fields of one product when another product arrives', async () => {
    const violations = [{ theme: 'light', pair: 'accent/surface', ratio: 1.6, required: 4.5, field: 'colors.light.accent', suggestion: '#0f5c56' }];
    const wrapper = mountPanel('product:a', viewOf({ radius: 4, colors: { light: { accent: '#e0f2f1' } } }), {
      save: () => Promise.reject(problem(422, { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations })),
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
    expect(wrapper.find('[data-logo="light"] [data-part="logo-error"]').exists()).toBe(false);
    await wrapper.get('[data-option="radius"] input').setValue('30'); // checked only on the next save, not as typed
    expect(wrapper.get('[data-option="radius"]').text()).not.toContain(t('config.widget.shape.radiusInvalid'));
  });
});
