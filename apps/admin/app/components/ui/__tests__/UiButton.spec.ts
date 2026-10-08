// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UiButton from '../UiButton.vue';

describe('the button', () => {
  it('is a button that does not submit a form unless it says so', () => {
    expect(mount(UiButton, { slots: { default: 'Guardar' } }).attributes('type')).toBe('button');
    expect(mount(UiButton, { props: { type: 'submit' }, slots: { default: 'Guardar' } }).attributes('type')).toBe('submit');
  });

  it('wears the action, secondary or quiet look; the action look is navy and only for what can be pressed', () => {
    expect(mount(UiButton, { slots: { default: 'x' } }).classes()).toContain('btn--action');
    expect(mount(UiButton, { props: { variant: 'secondary' }, slots: { default: 'x' } }).classes()).toContain('btn--secondary');
    expect(mount(UiButton, { props: { variant: 'quiet' }, slots: { default: 'x' } }).classes()).toContain('btn--quiet');
  });

  it('is disabled and busy while it works, so a second press does nothing', async () => {
    const wrapper = mount(UiButton, { props: { busy: true }, slots: { default: 'Guardar' } });
    expect(wrapper.attributes('disabled')).toBeDefined();
    expect(wrapper.attributes('aria-busy')).toBe('true');
    await wrapper.trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();
  });

  it('keeps a blocked look with words for the reason: hatched, described, and not pressable', () => {
    const wrapper = mount(UiButton, { props: { blocked: true, blockedReason: 'Necesitas el rol de supervisor' }, slots: { default: 'Resolver' } });
    expect(wrapper.attributes('aria-disabled')).toBe('true');
    expect(wrapper.classes()).toContain('btn--blocked');
    expect(wrapper.text()).toContain('Resolver');
    expect(wrapper.get('.btn__reason').text()).toBe('Necesitas el rol de supervisor');
  });

  it('emits click once when it is pressed, and nothing while it is blocked', async () => {
    const open = mount(UiButton, { slots: { default: 'x' } });
    await open.trigger('click');
    expect(open.emitted('click')).toHaveLength(1);
    const blocked = mount(UiButton, { props: { blocked: true }, slots: { default: 'x' } });
    await blocked.trigger('click');
    expect(blocked.emitted('click')).toBeUndefined();
  });
});
