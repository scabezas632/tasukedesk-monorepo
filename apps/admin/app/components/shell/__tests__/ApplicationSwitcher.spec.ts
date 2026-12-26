// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { nextTick } from 'vue';
import { afterEach, describe, expect, it } from 'vitest';
import type { ApplicationId } from '../../../utils/applications';
import ApplicationSwitcher from '../ApplicationSwitcher.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to" @click.prevent><slot /></a>' };
const mounted: VueWrapper[] = [];
const make = (props: { applications?: readonly ApplicationId[]; current?: ApplicationId; product?: string; bar?: boolean } = {}, slot = '<a href="/inbox">brand</a>') => {
  const wrapper = mount(ApplicationSwitcher, { props: { applications: ['desk', 'dojo'], current: 'dojo', ...props }, slots: { default: slot }, global: { stubs: { NuxtLink } }, attachTo: document.body });
  mounted.push(wrapper);
  return wrapper;
};
afterEach(() => mounted.splice(0).forEach((wrapper) => wrapper.unmount()));
const button = (wrapper: VueWrapper) => wrapper.get('button[aria-expanded]');
const open = async (props: Parameters<typeof make>[0] = {}) => {
  const wrapper = make(props);
  await button(wrapper).trigger('click');
  return wrapper;
};
const links = (wrapper: VueWrapper) => wrapper.findAll('nav a');

// ADR-0170 §8: the brand is what changes of application, for who has more than one.
describe('the application switcher', () => {
  it('is the brand, named after the application in use and saying that it changes, closed', () => {
    const wrapper = make();
    expect(button(wrapper).text()).toBe('TasukeDojo');
    expect(button(wrapper).attributes('aria-label')).toBe('Tasuke Dojo. Cambiar de aplicación');
    expect(button(wrapper).attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('nav').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('brand');
  });

  it('says only the application in the bar of a phone', () => {
    expect(button(make({ bar: true, current: 'desk' })).text()).toBe('Desk');
  });

  it('opens a link to where each application starts, with what it is for, and marks the one in use', async () => {
    const wrapper = await open();
    expect(button(wrapper).attributes('aria-expanded')).toBe('true');
    expect(wrapper.find(`[id="${button(wrapper).attributes('aria-controls')}"]`).find('nav').exists()).toBe(true);
    expect(wrapper.get('nav').attributes('aria-label')).toBe('Aplicaciones');
    expect(links(wrapper).map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')])).toEqual([
      ['DeskTickets y respuestas a los clientes', '/', undefined],
      ['DojoArtículos, rutas y certificados', '/dojo', 'true'],
    ]);
    // Never by colour alone: the one in use has a check besides its icon.
    expect(links(wrapper).map((link) => link.findAll('svg')).map((icons) => icons.length)).toEqual([1, 2]);
  });

  // ADR-0173 §1: a third application, with the same behaviour.
  it('adds Shirase as a third row, to where it starts', async () => {
    const wrapper = await open({ applications: ['desk', 'dojo', 'shirase'], current: 'shirase' });
    expect(links(wrapper).map((link) => [link.text(), link.attributes('href'), link.attributes('aria-current')]).at(-1)).toEqual(['ShiraseIncidentes y mantenciones', '/shirase/components', 'true']);
    expect(links(wrapper)).toHaveLength(3);
  });

  it('says at the foot the product the agent stays in, and nothing without one', async () => {
    expect((await open({ product: 'Mesa de ayuda' })).text()).toContain('Al cambiar sigues en Mesa de ayuda.');
    expect((await open()).text()).not.toContain('Al cambiar');
  });

  it('closes on Escape and gives the focus back to the brand', async () => {
    const wrapper = await open();
    (links(wrapper)[0]!.element as HTMLElement).focus();
    await links(wrapper)[0]!.trigger('keydown', { key: 'Escape' });
    await nextTick();
    expect(wrapper.find('nav').exists()).toBe(false);
    expect(document.activeElement).toBe(button(wrapper).element);
  });

  it('closes when one is chosen', async () => {
    const wrapper = await open();
    await links(wrapper)[0]!.trigger('click');
    expect(wrapper.find('nav').exists()).toBe(false);
  });

  it('closes on a press outside, and on a press on what is dimmed behind it in a phone', async () => {
    const desk = await open();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(desk.find('nav').exists()).toBe(false);
    const phone = await open({ bar: true });
    await phone.get('[data-part="application-ground"]').trigger('click');
    expect(phone.find('nav').exists()).toBe(false);
  });

  it('closes when the focus goes outside, and stays while it moves inside', async () => {
    const outside = document.body.appendChild(document.createElement('button'));
    const wrapper = await open();
    await links(wrapper)[0]!.trigger('focusout', { relatedTarget: links(wrapper)[1]!.element });
    expect(wrapper.find('nav').exists()).toBe(true);
    await links(wrapper)[1]!.trigger('focusout', { relatedTarget: outside });
    expect(wrapper.find('nav').exists()).toBe(false);
    outside.remove();
  });

  it.each<[readonly ApplicationId[]]>([[['desk']], [['dojo']], [[]]])('leaves the brand as it was with %j: there is nothing to choose', (applications) => {
    const wrapper = make({ applications });
    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.get('a').text()).toBe('brand');
  });
});
