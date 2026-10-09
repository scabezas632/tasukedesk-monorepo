// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import StatusSeal from '../StatusSeal.vue';

const seal = (props: Record<string, unknown> = {}) => mount(StatusSeal, { props: { category: 'OPEN', name: 'En progreso', ...props } });

describe('the status seal', () => {
  it('cuts the kanji of the category in the stamp and keeps it away from assistive technology', () => {
    const wrapper = seal({ category: 'SOLVED', name: 'Resuelto' });
    expect(wrapper.get('.seal__kanji').text()).toBe('済');
    expect(wrapper.get('[data-part="seal"]').attributes('aria-hidden')).toBe('true');
    expect(wrapper.classes()).toContain('seal--solved');
  });

  it('says the status in words, which is the accessible text', () => {
    const wrapper = seal();
    expect(wrapper.get('[data-part="status"]').text()).toBe('En progreso');
    expect(wrapper.get('[data-part="status"]').attributes('aria-hidden')).toBeUndefined();
  });

  it('still says the word to a screen reader when the hanko is drawn alone', () => {
    const wrapper = seal({ word: 'hidden', size: 'large' });
    expect(wrapper.get('[data-part="status"]').classes()).toContain('sr-only');
    expect(wrapper.get('[data-part="status"]').text()).toBe('En progreso');
    expect(wrapper.classes()).toContain('seal--large');
  });

  it('does not stamp on the first render, and stamps again when the status changes', async () => {
    const wrapper = seal();
    expect(wrapper.get('[data-part="seal"]').classes()).not.toContain('seal__stamp--press');
    await wrapper.setProps({ category: 'SOLVED', name: 'Resuelto' });
    await flushPromises();
    expect(wrapper.get('[data-part="seal"]').classes()).toContain('seal__stamp--press');
    await wrapper.get('[data-part="seal"]').trigger('animationend');
    expect(wrapper.get('[data-part="seal"]').classes()).not.toContain('seal__stamp--press');
  });
});
