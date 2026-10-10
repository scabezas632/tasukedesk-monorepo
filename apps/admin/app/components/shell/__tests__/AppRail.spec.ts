// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import AppRail from '../AppRail.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const mountRail = (props: Record<string, unknown>) => mount(AppRail, { props: props as never, global: { stubs: { NuxtLink } } });

const products = [{ id: 'p1', name: 'iBuilder', prefix: 'IBU' }];
const base = { products, productId: 'p1', view: 'inbox' as const, agentName: 'Ada Agent', navigation: { product: null, platform: null, directory: null } };
const item = (id: string, labelKey: string, to: string) => ({ id, labelKey, to });

describe('the rail', () => {
  it('is the navigation landmark, with the four views of the queue as links', () => {
    const wrapper = mountRail(base);
    expect(wrapper.get('nav').attributes('aria-label')).toBe('Principal');
    const links = wrapper.findAll('nav a');
    expect(links.map((a) => a.text())).toEqual(['Bandeja', 'Asignados a mí', 'Sin asignar', 'Descartados']);
    expect(links.map((a) => a.attributes('href'))).toEqual(['/inbox', '/assigned', '/unassigned', '/discarded']);
  });

  it('marks the current view for assistive technology', () => {
    const wrapper = mountRail({ ...base, view: 'unassigned' });
    const current = wrapper.findAll('nav a[aria-current="page"]');
    expect(current.map((a) => a.text())).toEqual(['Sin asignar']);
  });

  it('shows no counts: the API has no count to show and the rail never invents one', () => {
    const wrapper = mountRail(base);
    expect(wrapper.find('[data-part="count"]').exists()).toBe(false);
  });

  it('shows no Product or Platform section when there is no screen to go to', () => {
    const text = mountRail(base).text();
    expect(text).not.toContain('Producto');
    expect(text).not.toContain('Organización');
    expect(text).not.toContain('Pronto');
  });

  it('shows the product section, with links, when the navigation has entries', () => {
    const wrapper = mountRail({ ...base, navigation: { product: [item('teams', 'shell.product.teams', '/product/teams')], platform: null, directory: null } });
    const section = wrapper.get('[data-part="product-section"]');
    expect(section.text()).toContain('Producto');
    expect(section.get('a').attributes('href')).toBe('/product/teams');
    expect(section.get('a').text()).toBe('Equipos');
  });

  it('shows the platform section only when the navigation has one', () => {
    const wrapper = mountRail({ ...base, navigation: { product: null, platform: [item('agents', 'shell.platform.agents', '/platform/agents')], directory: null } });
    expect(wrapper.get('[data-part="platform-section"]').text()).toContain('Agentes');
  });

  it('shows the directory section, after the product and platform ones, with its link', () => {
    const wrapper = mountRail({
      ...base,
      navigation: { product: [item('teams', 'shell.product.teams', '/product/teams')], platform: [item('agents', 'shell.platform.agents', '/platform/agents')], directory: [item('companies', 'shell.directory.companies', '/companies')] },
    });
    const sections = wrapper.findAll('section[data-part]').map((section) => section.attributes('data-part'));
    expect(sections).toEqual(['product-section', 'platform-section', 'directory-section']);
    const directory = wrapper.get('[data-part="directory-section"]');
    expect(directory.text()).toContain('Directorio');
    expect(directory.get('a').attributes('href')).toBe('/companies');
    expect(directory.get('a').text()).toBe('Empresas');
  });

  it('is visibly a switcher when there is more than one product', () => {
    const wrapper = mountRail({ ...base, products: [...products, { id: 'p2', name: 'Alfa', prefix: 'ALF' }] });
    expect(wrapper.get('[data-part="trigger"]').text()).toContain('Cambiar');
    expect(wrapper.find('[data-part="trigger"] svg').exists()).toBe(true);
  });

  it('says who is signed in and lets them sign out or change language', async () => {
    const wrapper = mountRail(base);
    expect(wrapper.get('[data-testid="agent-name"]').text()).toBe('Ada Agent');
    await wrapper.get('[data-part="logout"]').trigger('click');
    expect(wrapper.emitted('logout')).toHaveLength(1);
    await wrapper.get('select').setValue('en');
    expect(wrapper.emitted('locale')).toEqual([['en']]);
  });

  it('passes the product chosen on', async () => {
    const wrapper = mountRail({ ...base, products: [...products, { id: 'p2', name: 'Alfa', prefix: 'ALF' }] });
    await wrapper.get('[data-part="trigger"]').trigger('click');
    await wrapper.findAll('[role="option"]')[1]!.trigger('click');
    expect(wrapper.emitted('select-product')).toEqual([['p2']]);
  });
});
