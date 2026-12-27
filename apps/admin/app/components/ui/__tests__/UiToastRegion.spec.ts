// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import { pushToast, toasts } from '../../../utils/toasts';
import UiToastRegion from '../UiToastRegion.vue';

afterEach(() => (toasts.value = []));

describe('the toast region', () => {
  it('announces what worked politely and what failed at once, each through its own role, without a live region around them', async () => {
    const wrapper = mount(UiToastRegion, { global: { stubs: { TransitionGroup: false } } });
    pushToast({ kind: 'success', message: 'Prioridad cambiada' });
    pushToast({ kind: 'error', message: 'No se pudo cambiar' });
    await nextTick();
    expect(wrapper.get('.toasts').attributes('aria-live')).toBeUndefined();
    expect(wrapper.get('[role="status"]').text()).toContain('Prioridad cambiada');
    expect(wrapper.get('[role="alert"]').text()).toContain('No se pudo cambiar');
    expect(wrapper.find('.toast__title').exists()).toBe(false);
  });

  it('says the title of the one that has it before its text', async () => {
    const wrapper = mount(UiToastRegion, { global: { stubs: { TransitionGroup: false } } });
    pushToast({ kind: 'info', title: 'Posible incidente en iBuilder', message: 'Ingreso, desde las 09:12. Revisa el borrador.' });
    await nextTick();
    const words = wrapper.get('[role="status"]').findAll('strong, span').map((part) => part.text());
    expect(words.slice(0, 2)).toEqual(['Posible incidente en iBuilder', 'Ingreso, desde las 09:12. Revisa el borrador.']);
  });
});
