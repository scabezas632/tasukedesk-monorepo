// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import OrganizationScreen from '../OrganizationScreen.vue';

describe('OrganizationScreen (S9)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends a person from the base domain to their organization’s login, without asking anybody whether it exists', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const wrapper = mount(OrganizationScreen, { props: { screen: { kind: 'BASE', baseUrl: 'https://desk.example.com' } } });
    expect(wrapper.text()).toContain(es.organization.form.title);
    await wrapper.get('input').setValue('Acme');
    await wrapper.get('form').trigger('submit');
    expect(assign).toHaveBeenCalledWith('https://acme.desk.example.com/login');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says what an address must be, and goes nowhere, when it is not one organization', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    const wrapper = mount(OrganizationScreen, { props: { screen: { kind: 'BASE', baseUrl: 'https://desk.example.com' } } });
    await wrapper.get('input').setValue('acme.example.org');
    await wrapper.get('form').trigger('submit');
    expect(assign).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain(es.organization.form.invalid);
  });

  it('says an organization was not found, with the way to the form, and never lists any', () => {
    const wrapper = mount(OrganizationScreen, { props: { screen: { kind: 'NOT_FOUND', baseUrl: 'https://desk.example.com' } } });
    expect(wrapper.text()).toContain(es.organization.notFound.title);
    expect(wrapper.get('a').attributes('href')).toBe('https://desk.example.com');
    expect(wrapper.find('form').exists()).toBe(false);
  });

  it.each([
    [{ kind: 'BASE', baseUrl: 'https://desk.example.com' }, es.organization.form.title, 'hello', es.auth.login.hello],
    [{ kind: 'NOT_FOUND', baseUrl: 'https://desk.example.com' }, es.organization.notFound.title, 'searching', ''],
    [{ kind: 'UNAVAILABLE' }, es.organization.unavailable.title, 'fixing', ''],
  ] as const)('titles the %o screen and gives Tasu its pose, with words only where it waves', (screen, title, pose, alt) => {
    const wrapper = mount(OrganizationScreen, { props: { screen } });
    expect(wrapper.get('h1').text()).toBe(title);
    expect(wrapper.get('[data-part="tasu"]').attributes('src')).toBe(`/brand/tasu-${pose}.webp`);
    expect(wrapper.get('[data-part="tasu"]').attributes('alt')).toBe(alt);
  });

  it('asks to try again when the organization cannot be checked now, as the one main move of the screen', () => {
    const wrapper = mount(OrganizationScreen, { props: { screen: { kind: 'UNAVAILABLE' } } });
    expect(wrapper.text()).toContain(es.organization.unavailable.title);
    const retry = wrapper.get('[data-part="organization-unavailable"] .btn');
    expect(retry.text()).toBe(es.organization.unavailable.retry);
    expect(retry.classes()).toContain('btn--action');
  });
});
