// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import UiFieldHelp from '../UiFieldHelp.vue';

const make = () => mount(UiFieldHelp, { props: { label: 'Más información sobre el correo', text: 'Se usa para reconocer a esta persona.' }, attachTo: document.body });
const button = (wrapper: ReturnType<typeof make>) => wrapper.get('button');
const content = (wrapper: ReturnType<typeof make>) => wrapper.get('[data-part="content"]');
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the toggletip with its word in sight', () => {
  it('shows its name beside the mark, as one name for assistive technology, and still opens only when pressed', async () => {
    const wrapper = mount(UiFieldHelp, { props: { label: 'Cómo se usa', text: 'Arrastra un estado para moverlo.', word: true }, attachTo: document.body });
    expect(wrapper.get('button').attributes('aria-label')).toBe('Cómo se usa');
    expect(wrapper.get('[data-part="help-word"]').text()).toBe('Cómo se usa');
    await wrapper.get('button').trigger('mouseenter');
    await wrapper.get('button').trigger('pointerenter');
    expect(wrapper.get('[data-part="content"]').text()).toBe('');
    await wrapper.get('button').trigger('click');
    expect(wrapper.get('[data-part="content"]').text()).toBe('Arrastra un estado para moverlo.');
    wrapper.unmount();
  });

  it('draws no word unless it is asked to', () => {
    const wrapper = make();
    expect(wrapper.find('[data-part="help-word"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the toggletip of a field', () => {
  it('is a button with a name of its own, closed, that controls its content', () => {
    const wrapper = make();
    expect(button(wrapper).element.tagName).toBe('BUTTON'); // Enter and Space press it natively
    expect(button(wrapper).attributes('type')).toBe('button'); // never submits the form it sits in
    expect(button(wrapper).attributes('aria-label')).toBe('Más información sobre el correo');
    expect(button(wrapper).attributes('aria-expanded')).toBe('false');
    expect(button(wrapper).attributes('aria-controls')).toBe(content(wrapper).attributes('id'));
    expect(content(wrapper).text()).toBe('');
    wrapper.unmount();
  });

  it('opens on a press and says its text, in a live region; a second press closes it', async () => {
    const wrapper = make();
    await button(wrapper).trigger('click');
    expect(button(wrapper).attributes('aria-expanded')).toBe('true');
    expect(content(wrapper).text()).toBe('Se usa para reconocer a esta persona.');
    expect(content(wrapper).attributes('role')).toBe('status');
    await button(wrapper).trigger('click');
    expect(button(wrapper).attributes('aria-expanded')).toBe('false');
    expect(content(wrapper).text()).toBe('');
    wrapper.unmount();
  });

  it('is never opened by hovering or focusing alone (WCAG 1.4.13: it is a press, not a hover)', async () => {
    const wrapper = make();
    await button(wrapper).trigger('mouseenter');
    await button(wrapper).trigger('mouseover');
    await button(wrapper).trigger('focus');
    expect(button(wrapper).attributes('aria-expanded')).toBe('false');
    wrapper.unmount();
  });

  it('closes on Escape, keeps the focus on its button, and keeps the Escape from closing the dialog around it', async () => {
    const wrapper = make();
    await button(wrapper).trigger('click');
    let reached = false;
    document.body.addEventListener('keydown', () => (reached = true), { once: true });
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    button(wrapper).element.focus();
    button(wrapper).element.dispatchEvent(event);
    await nextTick();
    expect(button(wrapper).attributes('aria-expanded')).toBe('false');
    expect(event.defaultPrevented).toBe(true);
    expect(reached).toBe(false);
    expect(document.activeElement).toBe(button(wrapper).element);
    wrapper.unmount();
  });

  it('does not take an Escape for itself when it is closed: the dialog around it can close', () => {
    const wrapper = make();
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    button(wrapper).element.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    wrapper.unmount();
  });

  it('closes on a press outside, and not on one inside', async () => {
    const wrapper = make();
    await button(wrapper).trigger('click');
    content(wrapper).element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(button(wrapper).attributes('aria-expanded')).toBe('true');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(button(wrapper).attributes('aria-expanded')).toBe('false');
    wrapper.unmount();
  });

  it('stops listening to the page when it is gone', async () => {
    const wrapper = make();
    await button(wrapper).trigger('click');
    wrapper.unmount();
    expect(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))).not.toThrow();
  });
});
