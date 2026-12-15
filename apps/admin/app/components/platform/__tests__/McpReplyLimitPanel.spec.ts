// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import McpReplyLimitPanel from '../McpReplyLimitPanel.vue';

const make = (perHour = 20, busy = false) => mount(McpReplyLimitPanel, { props: { limit: { perHour, updatedAt: null }, busy }, attachTo: document.body });
const input = (wrapper: ReturnType<typeof make>) => wrapper.get<HTMLInputElement>('[data-part="mcp-reply-limit-input"] input');

afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0153 §7: the replies per agent per hour, 1 to 100, 20 while the organization never set it. */
describe('the reply limit of the organization', () => {
  it('shows the limit the API reports, 20 when it was never set, with its label and hint', () => {
    const wrapper = make();
    expect(input(wrapper).element.value).toBe('20');
    expect(wrapper.text()).toContain('Respuestas por agente y por hora');
    expect(wrapper.text()).toContain('Máximo de respuestas que cada agente puede enviar por hora desde sus asistentes de IA, sumando todos. Entre 1 y 100; por defecto, 20.');
    expect(input(wrapper).attributes('aria-describedby')).toBeTruthy();
    wrapper.unmount();
  });

  it.each(['1', '35', '100'])('saves %s as a number', async (value) => {
    const wrapper = make();
    await input(wrapper).setValue(value);
    await wrapper.get('[data-part="mcp-reply-limit-save"]').trigger('click');
    expect(wrapper.emitted('save')).toEqual([[Number(value)]]);
    wrapper.unmount();
  });

  it.each(['0', '101', '2.5', '', 'abc', '-4'])('refuses %s before it reaches the API, and says the range', async (value) => {
    const wrapper = make();
    await input(wrapper).setValue(value);
    await wrapper.get('[data-part="mcp-reply-limit-save"]').trigger('click');
    expect(wrapper.emitted('save')).toBeUndefined();
    expect(wrapper.get('[data-part="error"]').text()).toBe('Escribe un número entero entre 1 y 100.');
    wrapper.unmount();
  });

  it('does not save while busy, and shows the new limit once the API answers with it', async () => {
    const wrapper = make(20, true);
    expect(wrapper.get('[data-part="mcp-reply-limit-save"]').attributes('disabled')).toBeDefined();
    await wrapper.setProps({ busy: false, limit: { perHour: 50, updatedAt: '2026-12-15T10:00:00.000Z' } });
    expect(input(wrapper).element.value).toBe('50');
    wrapper.unmount();
  });
});
