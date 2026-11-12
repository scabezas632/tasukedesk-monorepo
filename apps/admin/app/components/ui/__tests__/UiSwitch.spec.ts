// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiSwitch from '../UiSwitch.vue';

const control = (wrapper: ReturnType<typeof mount>) => wrapper.get('[role="switch"]');

/** DESIGN.md, «Switch»: an option that is on or off, said by `aria-checked`, by the thumb's side and by a check, never by colour alone. */
describe('the switch', () => {
  it('is a native button with the switch role, named by its visible label', () => {
    const wrapper = mount(UiSwitch, { props: { label: 'Mostrar a Tasu', modelValue: true } });
    const button = control(wrapper);
    expect(button.element.tagName).toBe('BUTTON'); // Space and Enter press it, as any button
    expect(button.attributes('type')).toBe('button');
    expect(button.text()).toBe('Mostrar a Tasu');
  });

  it.each([
    [true, 'true'],
    [false, 'false'],
  ])('says %s as aria-checked=%s', (on, checked) => {
    expect(control(mount(UiSwitch, { props: { label: 'Sello', modelValue: on } })).attributes('aria-checked')).toBe(checked);
  });

  it.each([true, false])('reports the other state when pressed from %s', async (on) => {
    const wrapper = mount(UiSwitch, { props: { label: 'Sello', modelValue: on } });
    await control(wrapper).trigger('click');
    expect(wrapper.emitted('update:modelValue')).toEqual([[!on]]);
  });

  it('draws a check on the track only when on, hidden from assistive technology', () => {
    const on = mount(UiSwitch, { props: { label: 'Sello', modelValue: true } });
    const off = mount(UiSwitch, { props: { label: 'Sello', modelValue: false } });
    expect(on.get('[data-part="switch-track"]').attributes('aria-hidden')).toBe('true');
    expect(on.get('[data-part="switch-track"]').attributes('data-state')).toBe('on');
    expect(off.get('[data-part="switch-track"]').attributes('data-state')).toBe('off');
    expect(on.find('[data-part="switch-track"] svg').exists()).toBe(true);
    expect(off.find('[data-part="switch-track"] svg').exists()).toBe(false);
  });

  it('ties its hint to the switch', () => {
    const wrapper = mount(UiSwitch, { props: { label: 'Sello', modelValue: true, hint: 'El 済 de las consultas resueltas.' } });
    const hint = wrapper.get('[data-part="hint"]');
    expect(hint.text()).toBe('El 済 de las consultas resueltas.');
    expect(control(wrapper).attributes('aria-describedby')).toBe(hint.attributes('id'));
  });

  it('has no description without a hint', () => {
    expect(control(mount(UiSwitch, { props: { label: 'Sello', modelValue: true } })).attributes('aria-describedby')).toBeUndefined();
  });

  it('reports nothing when disabled', async () => {
    const wrapper = mount(UiSwitch, { props: { label: 'Sello', modelValue: true, disabled: true } });
    expect(control(wrapper).attributes('disabled')).toBeDefined();
    await control(wrapper).trigger('click');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });
});
