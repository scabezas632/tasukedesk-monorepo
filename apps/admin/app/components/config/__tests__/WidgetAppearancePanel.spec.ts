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

const mountPanel = (subject: string, view: ProductWidgetAppearance) =>
  mount(WidgetAppearancePanel, {
    props: {
      subject,
      productName: 'Billing',
      view,
      logoUrl: (theme: string, ref: string) => `/logos/${theme}?v=${ref}`,
      save: vi.fn(),
      uploadLogo: vi.fn(),
      removeLogo: vi.fn(),
    },
  });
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
});
