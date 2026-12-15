// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import FormAddField from '../FormAddField.vue';

const copy = es.config.formFields;
const make = (props: { limitReached?: boolean; organization?: boolean; adoptable?: boolean } = {}) =>
  mount(FormAddField, { props: { limitReached: false, organization: true, adoptable: true, ...props }, attachTo: document.body });
const openMenu = async (wrapper: ReturnType<typeof make>) => {
  await wrapper.get('[data-part="add-menu"]').trigger('click');
  return wrapper.get('[data-part="menu-panel"]');
};

// ADR-0152 §5: «Agregar campo» and, beside it, an arrow with the other way to add one.
describe('the button to add a field', () => {
  it('adds a new field with its main part', async () => {
    const wrapper = make();
    const main = wrapper.get('[data-part="new-field"]');
    expect(main.text()).toBe(copy.add);
    await main.trigger('click');
    expect(wrapper.emitted('new')).toHaveLength(1);
    wrapper.unmount();
  });

  it('opens a menu from the arrow with both ways to add, each with its sentence', async () => {
    const wrapper = make();
    const trigger = wrapper.get('[data-part="add-menu"]');
    expect(trigger.attributes('aria-label')).toBe(copy.addMenu.label);
    expect(trigger.attributes('aria-expanded')).toBe('false');
    const panel = await openMenu(wrapper);
    expect(trigger.attributes('aria-expanded')).toBe('true');
    expect(panel.get('[data-part="add-new"]').text()).toContain(copy.addMenu.new);
    expect(panel.get('[data-part="add-new"]').text()).toContain('Solo para este producto.');
    expect(panel.get('[data-part="add-organization-field"]').text()).toContain('De la organización');
    expect(panel.get('[data-part="add-organization-field"]').text()).toContain('Usa un campo que ya comparten otros productos.');
    wrapper.unmount();
  });

  it('adds a field of the organization from the menu, and a new one too', async () => {
    const wrapper = make();
    await (await openMenu(wrapper)).get('[data-part="add-organization-field"]').trigger('click');
    expect(wrapper.emitted('organization')).toHaveLength(1);
    expect(wrapper.find('[data-part="menu-panel"]').exists()).toBe(false);
    await (await openMenu(wrapper)).get('[data-part="add-new"]').trigger('click');
    expect(wrapper.emitted('new')).toHaveLength(1);
    wrapper.unmount();
  });

  it('offers no arrow when the fields of the organization are not available', () => {
    const wrapper = make({ organization: false });
    expect(wrapper.find('[data-part="add-menu"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="new-field"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('disables the fields of the organization when none can be used, and every way to add at the limit', async () => {
    const none = make({ adoptable: false });
    expect((await openMenu(none)).get('[data-part="add-organization-field"]').attributes('disabled')).toBeDefined();
    expect(none.get('[data-part="new-field"]').attributes('disabled')).toBeUndefined();
    none.unmount();
    const full = make({ limitReached: true });
    const panel = await openMenu(full);
    expect(full.get('[data-part="new-field"]').attributes('disabled')).toBeDefined();
    expect(panel.get('[data-part="add-new"]').attributes('disabled')).toBeDefined();
    expect(panel.get('[data-part="add-organization-field"]').attributes('disabled')).toBeDefined();
    full.unmount();
  });
});
