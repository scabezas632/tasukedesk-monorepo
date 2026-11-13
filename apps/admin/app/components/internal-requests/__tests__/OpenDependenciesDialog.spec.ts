// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import OpenDependenciesDialog from '../OpenDependenciesDialog.vue';

const lines = [
  { ticketId: 'd1', number: 'TI-4', productName: 'TI' },
  { ticketId: 'd2', number: 'FAC-2' },
];
const make = (dependencies = lines) => mount(OpenDependenciesDialog, { props: { open: true, number: 'IBU-1042', status: 'Resuelto', dependencies }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0110 §3, «En el panel»: the warning lists the open requests and goes ahead only once «Resolver de todas formas» is ticked. */
describe('the warning before resolving with open requests', () => {
  it('says how many requests are open and lists them, with their product when known', () => {
    const wrapper = make();
    expect(document.body.querySelector('dialog')?.textContent).toContain('IBU-1042 tiene 2 solicitudes abiertas');
    expect(wrapper.findAll('[data-part="open-dependency"]').map((line) => line.text())).toEqual(['TI-4 · TI', 'FAC-2']);
    expect(make([lines[0]!]).text()).toContain('IBU-1042 tiene 1 solicitud abierta');
    wrapper.unmount();
  });

  it('enables the confirmation only once «Resolver de todas formas» is ticked', async () => {
    const wrapper = make();
    const confirm = wrapper.get('[data-part="confirm-resolve"]');
    expect((confirm.element as HTMLButtonElement).disabled).toBe(true);
    expect(wrapper.text()).toContain('Resolver de todas formas');
    await wrapper.get('input[type="checkbox"]').setValue(true);
    await flushPromises();
    expect((confirm.element as HTMLButtonElement).disabled).toBe(false);
    await confirm.trigger('click');
    expect(wrapper.emitted('confirm')).toHaveLength(1);
    wrapper.unmount();
  });

  it('starts unticked every time it opens', async () => {
    const wrapper = make();
    await wrapper.get('input[type="checkbox"]').setValue(true);
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    expect((wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false);
    await wrapper.get('[data-part="cancel-resolve"]').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });
});
