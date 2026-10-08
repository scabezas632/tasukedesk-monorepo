// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import ConfigDialog from '../ConfigDialog.vue';

const make = (props: Record<string, unknown> = {}) =>
  mount(ConfigDialog, { props: { open: true, title: 'Nuevo tema', submitLabel: 'Crear', busy: false, ...props }, slots: { default: '<input name="x" />' }, attachTo: document.body });

describe('the dialog of a configuration form', () => {
  it('shows its title and the fields, and asks to submit from the form', async () => {
    const wrapper = make();
    expect(wrapper.get('h2').text()).toBe('Nuevo tema');
    expect(wrapper.find('input[name="x"]').exists()).toBe(true);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toHaveLength(1);
    wrapper.unmount();
  });

  it('submits with the button of its footer, which belongs to the form', () => {
    const wrapper = make();
    const button = wrapper.get('[data-part="submit"]');
    expect(button.text()).toBe('Crear');
    expect(button.attributes('type')).toBe('submit');
    expect(button.attributes('form')).toBe(wrapper.get('form').attributes('id'));
    wrapper.unmount();
  });

  it('does not submit twice while the first is on its way', async () => {
    const wrapper = make({ busy: true });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.get('[data-part="submit"]').attributes('aria-busy')).toBe('true');
    wrapper.unmount();
  });

  it('does not submit when the fields say they are not ready', async () => {
    const wrapper = make({ disabled: true });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    wrapper.unmount();
  });

  it('says why the API refused, in words chosen by its code, as an alert next to the fields', () => {
    const wrapper = make({ error: 'TOPIC_NAME_TAKEN' });
    const alert = wrapper.get('[data-part="error"]');
    expect(alert.attributes('role')).toBe('alert');
    expect(alert.text()).toBe(es.errors.TOPIC_NAME_TAKEN);
    wrapper.unmount();
  });

  it('says it generically for a code it has no words for, and shows no error when there is none', () => {
    expect(make({ error: 'SOMETHING_NEW' }).get('[data-part="error"]').text()).toBe(es.errors.UNKNOWN);
    expect(make().find('[data-part="error"]').exists()).toBe(false);
  });

  it('asks to close with the cancel button', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="cancel"]').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });
});
