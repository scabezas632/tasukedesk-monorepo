// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { resolveWidgetAppearance } from '@tasuke/sdk';
import type { ProductGroupWidgetAppearance } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import GroupWidgetAppearance from '../ProductGroupWidgetAppearance.vue';

/** The widget appearance section of a group's page (ADR-0116 §5): the group's own logos and options, and a failed read said in the section only. */
const view = (logo?: { light: string }): ProductGroupWidgetAppearance => {
  const options = logo === undefined ? {} : { logo };
  return { options, organization: {}, resolved: resolveWidgetAppearance({ product: options, organization: {} }) };
};
const calls = () => ({ save: vi.fn(), uploadLogo: vi.fn(() => Promise.resolve(view({ light: 'own' }))), removeLogo: vi.fn(() => Promise.resolve(view())) });
const mountSection = (props: { view: ProductGroupWidgetAppearance | null; error?: string; retry?: () => void } & Partial<ReturnType<typeof calls>>) =>
  mount(GroupWidgetAppearance, { props: { groupId: 'g1', groupName: 'Suite', logoUrl: (theme: string, ref: string) => `/logos/${theme}?v=${ref}`, retry: vi.fn(), ...calls(), ...props } });

describe('the widget appearance section of a product group', () => {
  it('offers the group\'s own logo of each theme, which it uploads and removes through the group', async () => {
    const own = calls();
    const wrapper = mountSection({ view: view(), ...own });
    expect(wrapper.find('[data-logo="light"]').exists()).toBe(true);
    expect(wrapper.find('[data-logo="dark"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="logos-inherited"]').exists()).toBe(false);
    const file = new File([new Uint8Array([1])], 'logo.png', { type: 'image/png' });
    const input = wrapper.get('[data-logo="light"] input[type="file"]');
    Object.defineProperty(input.element, 'files', { value: [file] });
    await input.trigger('change');
    await flushPromises();
    expect(own.uploadLogo).toHaveBeenCalledWith('light', file);
  });

  it('says a failed read inside the section only, with a retry, and no editor', async () => {
    const retry = vi.fn();
    const wrapper = mountSection({ view: null, error: 'UNKNOWN', retry });
    const section = wrapper.get('[data-part="group-appearance"]');
    expect(section.get('[role="alert"]').text()).toContain(es.errors.UNKNOWN);
    expect(section.find('[data-part="widget-save"]').exists()).toBe(false);
    await section.get('[data-part="appearance-retry"]').trigger('click');
    expect(retry).toHaveBeenCalledOnce();
  });
});
