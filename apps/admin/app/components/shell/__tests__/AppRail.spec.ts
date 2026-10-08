// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import AppRail from '../AppRail.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const mountRail = (props: Record<string, unknown>) => mount(AppRail, { props: props as never, global: { stubs: { NuxtLink } } });

const products = [{ id: 'p1', name: 'iBuilder', prefix: 'IBU' }];
const base = { products, productId: 'p1', view: 'inbox' as const, agentName: 'Ada Agent', navigation: { product: null, platform: null } };
const item = (id: string, labelKey: string) => ({ id, labelKey, available: false });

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

  it('shows the product section only when the navigation has one, entries that are not built yet as plain text', () => {
    expect(mountRail(base).text()).not.toContain('Producto');
    const wrapper = mountRail({ ...base, navigation: { product: [item('teams', 'shell.product.teams')], platform: null } });
    expect(wrapper.get('[data-part="product-section"]').text()).toContain('Producto');
    expect(wrapper.get('[data-part="product-section"]').find('a').exists()).toBe(false);
    expect(wrapper.get('[data-part="product-section"] li').attributes('aria-disabled')).toBe('true');
    expect(wrapper.get('[data-part="product-section"] li').text()).toContain('Equipos');
    expect(wrapper.get('[data-part="product-section"] li').text()).toContain('Pronto');
  });

  it('shows the platform section only when the navigation has one', () => {
    const wrapper = mountRail({ ...base, navigation: { product: null, platform: [item('agents', 'shell.platform.agents')] } });
    expect(wrapper.get('[data-part="platform-section"]').text()).toContain('Plataforma');
    expect(wrapper.get('[data-part="platform-section"]').text()).toContain('Agentes');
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
