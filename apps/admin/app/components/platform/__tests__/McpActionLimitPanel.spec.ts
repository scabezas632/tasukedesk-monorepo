// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import McpActionLimitPanel from '../McpActionLimitPanel.vue';

const make = (perHour = 60, busy = false) => mount(McpActionLimitPanel, { props: { limit: { perHour, updatedAt: null }, busy }, attachTo: document.body });
const input = (wrapper: ReturnType<typeof make>) => wrapper.get<HTMLInputElement>('[data-part="mcp-action-limit-input"] input');

afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0156 §10: the modifications per agent per hour, 1 to 500, 60 while the organization never set it. */
describe('the action limit of the organization', () => {
  it('shows the limit the API reports, 60 when it was never set, with its label and hint', () => {
    const wrapper = make();
    expect(input(wrapper).element.value).toBe('60');
    expect(wrapper.text()).toContain('Modificaciones por agente y por hora');
    expect(wrapper.text()).toContain('Máximo de modificaciones de tickets (editar, agregar notas, derivar y crear issues de Linear) que cada agente puede hacer por hora desde sus asistentes de IA, sumando todos. Entre 1 y 500; por defecto, 60.');
    expect(input(wrapper).attributes('aria-describedby')).toBeTruthy();
    wrapper.unmount();
  });

  it.each(['1', '35', '500'])('saves %s as a number', async (value) => {
    const wrapper = make();
    await input(wrapper).setValue(value);
    await wrapper.get('[data-part="mcp-action-limit-save"]').trigger('click');
    expect(wrapper.emitted('save')).toEqual([[Number(value)]]);
    wrapper.unmount();
  });

  it.each(['0', '501', '100.5', '', 'abc', '-4'])('refuses %s before it reaches the API, and says the range', async (value) => {
    const wrapper = make();
    await input(wrapper).setValue(value);
    await wrapper.get('[data-part="mcp-action-limit-save"]').trigger('click');
    expect(wrapper.emitted('save')).toBeUndefined();
    expect(wrapper.get('[data-part="error"]').text()).toBe('Escribe un número entero entre 1 y 500.');
    wrapper.unmount();
  });

  it('does not save while busy, and shows the new limit once the API answers with it', async () => {
    const wrapper = make(60, true);
    expect(wrapper.get('[data-part="mcp-action-limit-save"]').attributes('disabled')).toBeDefined();
    await wrapper.setProps({ busy: false, limit: { perHour: 250, updatedAt: '2026-12-15T10:00:00.000Z' } });
    expect(input(wrapper).element.value).toBe('250');
    wrapper.unmount();
  });
});
