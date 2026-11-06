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

  // What the look does (no horizontal padding, a target of at least 24 px) is a computed style: the browser test of the ticket header measures it in a real page, where it can fail.
  it('has a link look, applied as its own class, that keeps the type and the label of a button', () => {
    const wrapper = mount(UiButton, { props: { variant: 'link' }, slots: { default: 'Cambiar empresa' } });
    expect(wrapper.classes()).toContain('btn--link');
    expect(wrapper.classes()).not.toContain('btn--quiet');
    expect(wrapper.element.tagName).toBe('BUTTON');
    expect(wrapper.attributes('type')).toBe('button');
    expect(wrapper.text()).toBe('Cambiar empresa');
  });

  it('has an icon look for the button that is only a picture, and a rail look for the one on the navy rail', () => {
    expect(mount(UiButton, { props: { variant: 'icon' }, slots: { default: 'x' } }).classes()).toContain('btn--icon');
    expect(mount(UiButton, { props: { variant: 'rail' }, slots: { default: 'x' } }).classes()).toContain('btn--rail');
  });

  it('passes the attributes of its user to the button, so a disclosure can say what it controls and whether it is open', () => {
    const wrapper = mount(UiButton, { attrs: { 'aria-controls': 'filter-controls', 'aria-expanded': 'true', 'data-part': 'toggle' }, slots: { default: 'Filtros' } });
    expect(wrapper.attributes('aria-controls')).toBe('filter-controls');
    expect(wrapper.attributes('aria-expanded')).toBe('true');
    expect(wrapper.attributes('data-part')).toBe('toggle');
  });

  it('is disabled and busy while it works, so a second press does nothing', async () => {
    const wrapper = mount(UiButton, { props: { busy: true }, slots: { default: 'Guardar' } });
    expect(wrapper.attributes('disabled')).toBeDefined();
    expect(wrapper.attributes('aria-busy')).toBe('true');
    await wrapper.trigger('click');
    expect(wrapper.emitted('click')).toBeUndefined();
  });

  it('keeps a blocked look with words for the reason: gray with a dashed edge, described, and not pressable', () => {
    const wrapper = mount(UiButton, { props: { blocked: true, blockedReason: 'Necesitas el rol de supervisor' }, slots: { default: 'Resolver' } });
    expect(wrapper.attributes('aria-disabled')).toBe('true');
    expect(wrapper.classes()).toContain('btn--blocked');
    expect(wrapper.text()).toContain('Resolver');
    expect(wrapper.get('.btn__reason').text()).toBe('Necesitas el rol de supervisor');
  });

  it('becomes a link with an href: an <a> with the same look, for a full navigation, with no button type', async () => {
    const wrapper = mount(UiButton, { props: { href: '/api/auth/login/google' }, slots: { default: 'Continuar con Google Workspace' } });
    expect(wrapper.element.tagName).toBe('A');
    expect(wrapper.attributes('href')).toBe('/api/auth/login/google');
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['btn', 'btn--action']));
    expect(wrapper.attributes('type')).toBeUndefined();
    expect(wrapper.text()).toBe('Continuar con Google Workspace');
    await wrapper.trigger('click');
    expect(wrapper.emitted('click')).toHaveLength(1);
  });

  it('wears any look as a link, as a secondary one beside another', () => {
    const wrapper = mount(UiButton, { props: { href: '/x', variant: 'secondary' }, slots: { default: 'x' } });
    expect(wrapper.element.tagName).toBe('A');
    expect(wrapper.classes()).toContain('btn--secondary');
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
