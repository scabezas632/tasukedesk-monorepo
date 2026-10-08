// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { setLocale } from '../../../test-support/setup';
import DesignUi from '../DesignUi.vue';

afterEach(() => {
  setLocale('es');
});

const section = (wrapper: ReturnType<typeof mount>, id: string) => wrapper.get(`[data-design-section="${id}"]`);

/** The Ui part of the catalog: the words of its lists follow the language the catalog is switched to. */
describe('the Ui sections of the catalog', () => {
  it('translates the options of the select and the labels of the tabs when the language changes', async () => {
    const wrapper = mount(DesignUi);
    expect(section(wrapper, 'ui-select').text()).toContain('Facturación');
    expect(section(wrapper, 'ui-tabs').text()).toContain('Resumen');
    setLocale('en');
    await nextTick();
    expect(section(wrapper, 'ui-select').text()).toContain('Billing');
    expect(section(wrapper, 'ui-select').text()).not.toContain('Facturación');
    expect(section(wrapper, 'ui-tabs').text()).toContain('Summary');
    expect(section(wrapper, 'ui-tabs').text()).not.toContain('Resumen');
  });

  it('shows no placeholder: every Ui component has its specimens', () => {
    const wrapper = mount(DesignUi);
    expect(wrapper.find('[data-design-pending]').exists()).toBe(false);
  });

  it('shows the chip plain, as a filter, with edit, with remove and disabled', () => {
    const chips = section(mount(DesignUi), 'ui-chip').findAll('li.chip');
    expect(chips.length).toBeGreaterThanOrEqual(5);
    expect(chips.some((chip) => chip.find('[data-part="chip-edit"]').exists())).toBe(true);
    expect(chips.some((chip) => chip.find('[data-part="chip-remove"]').exists())).toBe(true);
    expect(chips.some((chip) => chip.find('button:disabled').exists())).toBe(true);
    expect(chips.some((chip) => chip.classes('chip--plain'))).toBe(true);
  });

  it('shows the menu closed, open in the flow, open floating and with its items', () => {
    const menus = section(mount(DesignUi), 'ui-menu');
    const triggers = menus.findAll('[data-part="menu-trigger"]');
    expect(triggers.length).toBeGreaterThanOrEqual(3);
    expect(triggers.some((trigger) => trigger.attributes('aria-expanded') === 'false')).toBe(true);
    expect(triggers.filter((trigger) => trigger.attributes('aria-expanded') === 'true').length).toBeGreaterThanOrEqual(2);
    expect(menus.find('.menu__panel--floating').exists()).toBe(true);
    expect(menus.findAll('[data-part="menu-panel"] button').length).toBeGreaterThanOrEqual(2);
  });

  it('shows the icon and rail variants of the button', () => {
    const buttons = section(mount(DesignUi), 'ui-button');
    expect(buttons.find('.btn--icon').exists()).toBe(true);
    expect(buttons.find('.btn--rail').exists()).toBe(true);
  });
});
