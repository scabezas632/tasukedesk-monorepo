// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import ConfigPage from '../ConfigPage.vue';

const make = (props: Record<string, unknown> = {}) =>
  mount(ConfigPage, {
    props: { title: 'Equipos', description: 'Quién atiende', productName: 'iBuilder', state: 'ready', ...props },
    slots: { default: '<p data-part="content">contenido</p>' },
  });

describe('the frame of a configuration screen', () => {
  it('shows the title, the product it is about, the description, and the content when ready', () => {
    const wrapper = make();
    expect(wrapper.get('h1').text()).toBe('Equipos');
    expect(wrapper.text()).toContain('iBuilder');
    expect(wrapper.text()).toContain('Quién atiende');
    expect(wrapper.find('[data-part="content"]').exists()).toBe(true);
  });

  // The breadcrumb is part of the frame, above the title, in every state: a screen that failed to load still says where it is and the way up.
  it('shows the way up inside the frame, above the title, in every state, when the screen has one', () => {
    const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
    for (const state of ['ready', 'loading', 'error', 'forbidden'] as const) {
      const wrapper = mount(ConfigPage, {
        props: { title: 'Acme', productName: 'iBuilder', state, breadcrumb: { label: 'Empresas', to: '/companies' } },
        slots: { default: '<p />' },
        global: { stubs: { NuxtLink } },
      });
      const nav = wrapper.get('section.cfg nav');
      expect(nav.attributes('aria-label')).toBe(es.config.breadcrumb);
      expect(nav.get('[data-part="back"]').attributes('href')).toBe('/companies');
      expect(nav.text()).toBe('Empresas');
      expect(wrapper.get('section.cfg').element.firstElementChild).toBe(nav.element); // above the title
    }
  });

  it('shows no breadcrumb when the screen has no way up', () => {
    expect(make().find('nav').exists()).toBe(false);
  });

  it('shows only a loading state while it loads: no content', () => {
    const wrapper = make({ state: 'loading' });
    expect(wrapper.text()).toContain(es.config.loading);
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
  });

  it('tells who can configure when the agent is not the administrator, and shows no content', () => {
    const wrapper = make({ state: 'forbidden' });
    expect(wrapper.text()).toContain(es.config.forbidden.title);
    expect(wrapper.text()).toContain('iBuilder');
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
  });

  it('says a platform screen is for platform administrators, with no product named', () => {
    const wrapper = make({ state: 'forbidden', productName: '', audience: 'platform' });
    expect(wrapper.text()).toContain(es.config.forbiddenPlatform.title);
    expect(wrapper.text()).not.toContain(es.config.forbidden.title);
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
  });

  it('says a screen for every member needs a role in some product, with no product named', () => {
    const wrapper = make({ state: 'forbidden', productName: '', audience: 'member' });
    expect(wrapper.text()).toContain(es.config.forbiddenMember.title);
    expect(wrapper.text()).not.toContain(es.config.forbiddenPlatform.title);
  });

  it('says the error of the API in words and offers to try again', async () => {
    const wrapper = make({ state: 'error', code: 'API_UNREACHABLE' });
    expect(wrapper.text()).toContain(es.errors.API_UNREACHABLE);
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
    await wrapper.get('button').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('says there is no product in use', () => {
    const wrapper = make({ state: 'noProduct', productName: '' });
    expect(wrapper.text()).toContain(es.config.noProduct.title);
    expect(wrapper.find('[data-part="content"]').exists()).toBe(false);
  });
});
