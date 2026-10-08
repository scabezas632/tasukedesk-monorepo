// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiDialog from '../UiDialog.vue';

describe('the dialog', () => {
  it('shows its title and content only while it is open', async () => {
    const wrapper = mount(UiDialog, { props: { open: false, title: 'Descartar ticket' }, slots: { default: '<p>Contenido</p>' }, attachTo: document.body });
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(false);
    await wrapper.setProps({ open: true });
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(true);
    expect(wrapper.get('h2').text()).toBe('Descartar ticket');
    await wrapper.setProps({ open: false });
    expect((wrapper.get('dialog').element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('is named by its title', () => {
    const wrapper = mount(UiDialog, { props: { open: false, title: 'Descartar ticket' } });
    expect(wrapper.get('dialog').attributes('aria-labelledby')).toBe(wrapper.get('h2').attributes('id'));
  });

  it('asks to be closed when the user presses Escape (the dialog fires cancel) or the close control', async () => {
    const wrapper = mount(UiDialog, { props: { open: true, title: 'Descartar ticket' }, attachTo: document.body });
    await wrapper.get('dialog').trigger('cancel');
    await wrapper.get('[data-part="close"]').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(2);
    wrapper.unmount();
  });
});
