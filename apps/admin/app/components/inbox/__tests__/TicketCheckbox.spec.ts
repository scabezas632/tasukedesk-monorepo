// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import TicketCheckbox from '../TicketCheckbox.vue';

const box = (props: { checked?: boolean; disabled?: boolean } = {}) => mount(TicketCheckbox, { props: { number: 'IBU-1', checked: false, ...props }, global: { mocks: { t: (key: string) => key } } });

describe('the box that marks a ticket', () => {
  it('sits inside a label, so the whole target around it presses the box', () => {
    const wrapper = box();
    expect(wrapper.element.tagName).toBe('LABEL');
    const input = wrapper.get<HTMLInputElement>('label > input[type="checkbox"]');
    expect(input.attributes('data-part')).toBe('select');
  });

  it('takes a class given by whoever shows it on the target, not on the input', () => {
    const wrapper = mount(TicketCheckbox, { props: { number: 'IBU-1', checked: false }, attrs: { class: 'mine' } });
    expect(wrapper.classes()).toContain('mine');
    expect(wrapper.get('input').classes()).not.toContain('mine');
  });

  it('asks for the mark, and for the range with Shift', async () => {
    const wrapper = box();
    const input = wrapper.get('input');
    await input.trigger('click');
    await input.trigger('click', { shiftKey: true });
    expect(wrapper.emitted('toggle')).toEqual([[false], [true]]);
  });

  it('asks for the range once when Shift+click lands on the target, where a browser does not forward it to the box', async () => {
    const wrapper = box();
    await wrapper.trigger('click', { shiftKey: true });
    expect(wrapper.emitted('toggle')).toEqual([[true]]);
  });

  it('asks for nothing from the target while it is disabled', async () => {
    const wrapper = box({ disabled: true });
    await wrapper.trigger('click', { shiftKey: true });
    expect(wrapper.emitted('toggle')).toBeUndefined();
  });
});
