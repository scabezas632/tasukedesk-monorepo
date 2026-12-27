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

  it('marks one that says something went well before its title, which still names it', () => {
    const wrapper = mount(UiDialog, { props: { open: false, title: 'Incidente resuelto' } });
    expect(wrapper.find('h2 svg').exists()).toBe(false);
    const done = mount(UiDialog, { props: { open: false, title: 'Incidente resuelto', done: true } });
    expect(done.get('h2 svg').attributes('aria-hidden')).toBe('true');
    expect(done.get('h2').text()).toBe('Incidente resuelto');
  });

  it('asks to be closed when the user presses Escape (the dialog fires cancel) or the close control', async () => {
    const wrapper = mount(UiDialog, { props: { open: true, title: 'Descartar ticket' }, attachTo: document.body });
    await wrapper.get('dialog').trigger('cancel');
    await wrapper.get('[data-part="close"]').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(2);
    wrapper.unmount();
  });

  it('asks to be closed when the browser closes it by itself, so the parent can open it again', () => {
    const wrapper = mount(UiDialog, { props: { open: true, title: 'Descartar ticket' }, attachTo: document.body });
    (wrapper.get('dialog').element as HTMLDialogElement).close();
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('stays open when the event of its last close arrives late, once it was opened again', async () => {
    const wrapper = mount(UiDialog, { props: { open: true, title: 'Descartar ticket' }, attachTo: document.body });
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    await wrapper.get('dialog').trigger('close'); // a browser delivers it a frame after the close
    expect(wrapper.emitted('close')).toBeUndefined();
    wrapper.unmount();
  });

  it('does not ask again for a close the parent itself caused', async () => {
    const wrapper = mount(UiDialog, { props: { open: true, title: 'Descartar ticket' }, attachTo: document.body });
    await wrapper.setProps({ open: false });
    await wrapper.get('dialog').trigger('close');
    expect(wrapper.emitted('close')).toBeUndefined();
    wrapper.unmount();
  });
});
