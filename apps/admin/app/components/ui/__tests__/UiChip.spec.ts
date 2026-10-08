// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiChip from '../UiChip.vue';

const chip = (props: Record<string, unknown> = {}, label = 'acme.test') => mount(UiChip, { props, slots: { default: label }, attachTo: document.createElement('ul') });

/** One chip for every list of small facts and active filters of the panel: a label, and optionally the actions on it (remove, edit), each one a button with its own accessible name. */
describe('the chip', () => {
  it('is a list item that shows its label and nothing to press when it has no action', () => {
    const wrapper = chip();
    expect(wrapper.element.tagName).toBe('LI');
    expect(wrapper.text()).toBe('acme.test');
    expect(wrapper.findAll('button')).toHaveLength(0);
  });

  it('keeps the attributes of whoever uses it on the item, so a test or a style can find it by its part', () => {
    const wrapper = mount(UiChip, { attrs: { 'data-part': 'domain', class: 'wide' }, slots: { default: 'x' } });
    expect(wrapper.attributes('data-part')).toBe('domain');
    expect(wrapper.classes()).toContain('wide');
  });

  it('shows a remove button named for what it removes, not "x", that asks to remove and does not submit a form', async () => {
    const wrapper = chip({ removeLabel: 'Quitar el dominio acme.test' });
    const button = wrapper.get('button');
    expect(button.attributes('aria-label')).toBe('Quitar el dominio acme.test');
    expect(button.attributes('type')).toBe('button');
    expect(button.text()).toBe(''); // the picture carries no text of its own: the name is the label
    await button.trigger('click');
    expect(wrapper.emitted('remove')).toHaveLength(1);
  });

  it('hides the picture of the cross from assistive technology', () => {
    expect(chip({ removeLabel: 'Quitar' }).get('button svg').attributes('aria-hidden')).toBe('true');
  });

  it('puts the edit action before the remove action, each with its own name and event', async () => {
    const wrapper = chip({ editLabel: 'Cambiar el rol', removeLabel: 'Quitar el rol' });
    const buttons = wrapper.findAll('button');
    expect(buttons.map((b) => b.attributes('aria-label'))).toEqual(['Cambiar el rol', 'Quitar el rol']);
    await buttons[0]!.trigger('click');
    await buttons[1]!.trigger('click');
    expect(wrapper.emitted('edit')).toHaveLength(1);
    expect(wrapper.emitted('remove')).toHaveLength(1);
  });

  it('lets the user name the part of each button, for the tests and the styles that look for it', () => {
    const wrapper = chip({ editLabel: 'a', removeLabel: 'b', editPart: 'change-role', removePart: 'revoke-role' });
    expect(wrapper.findAll('button').map((b) => b.attributes('data-part'))).toEqual(['change-role', 'revoke-role']);
    expect(chip({ removeLabel: 'b' }).get('button').attributes('data-part')).toBe('chip-remove');
  });

  it('is disabled while its action is on its way: the buttons do nothing and say so', async () => {
    const wrapper = chip({ removeLabel: 'Quitar', disabled: true });
    expect(wrapper.get('button').attributes('disabled')).toBeDefined();
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('remove')).toBeUndefined();
  });

  it('wears its look as classes: the action padding only when there is an action', () => {
    expect(chip().classes()).toContain('chip--plain');
    expect(chip({ removeLabel: 'Quitar' }).classes()).not.toContain('chip--plain');
  });
});
