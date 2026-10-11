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

  it('asks to try again when the organization cannot be checked now', () => {
    const wrapper = mount(OrganizationScreen, { props: { screen: { kind: 'UNAVAILABLE' } } });
    expect(wrapper.text()).toContain(es.organization.unavailable.title);
    expect(wrapper.text()).toContain(es.organization.unavailable.retry);
  });
});
