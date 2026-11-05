// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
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

  it('as the mark of an option holds no text at all, so the option keeps its own name alone', () => {
    const wrapper = seal({ word: 'none' });
    expect(wrapper.element.textContent).toBe('');
    expect(wrapper.get('.seal__kanji').attributes('data-kanji')).toBe('進');
    expect(wrapper.classes()).toContain('seal--open');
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

  // The kanji is decoration and a title is not read by touch or by every screen reader: the category is text.
  it('says the category in words when the status is not called like it, without making the word longer', () => {
    const wrapper = seal({ category: 'ON_HOLD', name: 'En revisión interna' });
    expect(wrapper.get('[data-part="status"]').text()).toBe('En revisión interna');
    const category = wrapper.get('[data-part="category"]');
    expect(category.classes()).toContain('sr-only');
    expect(category.text()).toBe(', categoría En pausa');
  });

  it('says the category once when the status is called like it', () => {
    expect(seal({ category: 'OPEN', name: 'Abierto' }).find('[data-part="category"]').exists()).toBe(false);
  });

  it('shows the category in sight beside the big hanko when asked', () => {
    const wrapper = seal({ category: 'ON_HOLD', name: 'En revisión interna', size: 'large', word: 'below', showCategory: true });
    expect(wrapper.get('[data-part="category"]').classes()).not.toContain('sr-only');
    expect(wrapper.get('[data-part="category"]').text()).toBe('En pausa');
  });

  describe('under prefers-reduced-motion', () => {
    const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    afterEach(() => {
      if (original === undefined) Reflect.deleteProperty(window, 'matchMedia');
      else Object.defineProperty(window, 'matchMedia', original);
    });

    it('is never stamped again: no press class, so nothing moves', async () => {
      window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
      const wrapper = seal();
      await wrapper.setProps({ category: 'SOLVED', name: 'Resuelto' });
      await flushPromises();
      expect(wrapper.get('[data-part="seal"]').classes()).not.toContain('seal__stamp--press');
    });
  });
});
