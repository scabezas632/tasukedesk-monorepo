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

  it('shows the toggletip beside a label and with its word in sight, for a bar with no label', () => {
    const wrapper = mount(DesignUi);
    const words = wrapper.findAll('[data-part="help-word"]');
    expect(words.map((word) => word.text())).toEqual(['Cómo se usa']);
    expect(wrapper.findAll('.help__button').length).toBeGreaterThanOrEqual(2);
  });

  it('shows the notice in all four tones, each with its mark', () => {
    const notices = section(mount(DesignUi), 'ui-notice');
    for (const tone of ['info', 'warning', 'error', 'success']) expect(notices.find(`[data-tone="${tone}"] svg`).exists(), tone).toBe(true);
  });

  it('shows the plain fact beside the notices, in words of its own', () => {
    const fact = section(mount(DesignUi), 'ui-notice').get('[data-tone="fact"]');
    expect(fact.classes()).toContain('notice--fact');
    expect(fact.find('svg').exists()).toBe(true);
    expect(fact.text()).toBe('Estos resultados vienen del buscador básico.');
  });

  it.each(['triangle-alert', 'octagon-x'])('lists the %s mark of the notice with the other icons', (name) => {
    expect(section(mount(DesignUi), 'ui-icon').find(`[data-icon="${name}"] svg`).exists()).toBe(true);
  });

  it('lists the mail icon of the source of a ticket with the others', () => {
    expect(section(mount(DesignUi), 'ui-icon').find('[data-icon="mail"] svg').exists()).toBe(true);
  });

  it.each(['funnel', 'swap-user'])('lists the %s icon of the rail with the others', (name) => {
    expect(section(mount(DesignUi), 'ui-icon').find(`[data-icon="${name}"] svg`).exists()).toBe(true);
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

  it('shows the color field plain, with a hint, passing, failing with a suggestion and with an error', () => {
    const fields = section(mount(DesignUi), 'ui-color-field');
    expect(fields.findAll('[data-part="color-text"]').length).toBeGreaterThanOrEqual(4);
    expect(fields.findAll('[data-part="state"]').map((state) => state.attributes('data-state'))).toEqual(['pass', 'warn']);
    expect(fields.get('[data-part="suggest"]').text()).toBe('Usar #8d95a8');
    expect(fields.find('[data-part="error"]').exists()).toBe(true);
  });

  it('shows the switch on, off, with a hint, in a row, busy and disabled', () => {
    const switches = section(mount(DesignUi), 'ui-switch').findAll('[role="switch"]');
    expect(switches.map((control) => control.attributes('aria-checked'))).toEqual(['true', 'false', 'true', 'false', 'true']);
    expect(switches.map((control) => control.attributes('aria-label') !== undefined)).toEqual([false, false, true, true, false]);
    expect(switches.filter((control) => control.attributes('aria-busy') === 'true')).toHaveLength(1);
    expect(switches.some((control) => control.attributes('aria-describedby') !== undefined)).toBe(true);
    expect(switches.some((control) => control.attributes('disabled') !== undefined)).toBe(true);
  });

  it('shows the state tag on, off, configured and unavailable, each with its word', () => {
    const tags = section(mount(DesignUi), 'ui-state-tag').findAll('[data-part="state-tag"]');
    expect(tags.map((tag) => tag.attributes('data-state'))).toEqual(['on', 'off', 'configured', 'unavailable']);
    expect(tags.map((tag) => tag.get('[data-part="state-word"]').text())).toEqual(['Encendido', 'Apagado', 'Configurado', 'No disponible']);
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

  it('shows the select with a disabled option, disabled, described by a text and controlled', () => {
    const shown = section(mount(DesignUi), 'ui-select');
    const selects = shown.findAll('select');
    expect(selects.some((select) => select.find('option:disabled').exists())).toBe(true);
    expect(selects.some((select) => (select.element as HTMLSelectElement).disabled)).toBe(true);
    const describers = selects.flatMap((select) => select.attributes('aria-describedby')?.split(' ') ?? []);
    expect(describers.length).toBeGreaterThan(1); // a text of the page, and the hint of its own
    for (const id of describers) expect(shown.find(`[id="${id}"]`).exists(), id).toBe(true);
  });

  it('keeps a controlled select on its value when another option is chosen', async () => {
    const select = section(mount(DesignUi), 'ui-select').get('[data-design-controlled] select');
    const before = (select.element as HTMLSelectElement).value;
    await select.setValue('access');
    await nextTick();
    await nextTick();
    expect((select.element as HTMLSelectElement).value).toBe(before);
  });

  it('shows the date range empty, chosen, with an open end (onward and through today), in a bar of filters and with an error', () => {
    const ranges = section(mount(DesignUi), 'ui-date-range');
    expect(ranges.findAll('[data-part="date-range-trigger"]').map((trigger) => trigger.text())).toEqual([
      'cualquier fecha',
      '1 dic 2026 – 9 dic 2026',
      'desde 1 dic 2026',
      '15 nov 2026 – hoy',
      'Creado: desde 1 dic 2026',
      '1 ene 2025 – hoy',
    ]);
    expect(ranges.findAll('[data-part="error"]').map((error) => error.text())).toEqual(['El periodo puede abarcar hasta 366 días.']);
  });

  it('shows the multi-select with nothing, one and several chosen, and with the maximum chosen', () => {
    const triggers = section(mount(DesignUi), 'ui-multi-select').findAll('[data-part="multi-select-trigger"]');
    expect(triggers.map((trigger) => trigger.text())).toEqual(['Tema', 'Tema: Facturación', 'Tema (2)', 'Tema (2)']);
  });

  it('shows the icon and rail variants of the button', () => {
    const buttons = section(mount(DesignUi), 'ui-button');
    expect(buttons.find('.btn--icon').exists()).toBe(true);
    expect(buttons.find('.btn--rail').exists()).toBe(true);
  });

  it('shows the link form of the button, filled and secondary, as links in a button shape', () => {
    const links = section(mount(DesignUi), 'ui-button').findAll('[data-part="link-form"]');
    expect(links.map((link) => [link.element.tagName, link.classes().includes('btn--action') ? 'action' : 'secondary'])).toEqual([
      ['A', 'action'],
      ['A', 'secondary'],
    ]);
  });
});
