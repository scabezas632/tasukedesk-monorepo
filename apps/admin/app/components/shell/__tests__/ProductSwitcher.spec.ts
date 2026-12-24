// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import ProductSwitcher from '../ProductSwitcher.vue';

const products = [
  { id: 'p1', name: 'iBuilder', prefix: 'IBU' },
  { id: 'p2', name: 'Alfa', prefix: 'ALF' },
  { id: 'p3', name: 'Facturación', prefix: 'FAC' },
];
const make = (current = 'p1') => mount(ProductSwitcher, { props: { products, current }, attachTo: document.body });

describe('the product switcher', () => {
  it('shows the prefix of the product in use, with its full name as the accessible name and the tooltip, and keeps the list closed', () => {
    const wrapper = make();
    const trigger = wrapper.get('[data-part="trigger"]');
    const name = wrapper.get('[data-part="switcher-name"]');
    expect(name.text()).toBe('IBU');
    expect(name.attributes('title')).toBe('iBuilder');
    expect(trigger.attributes('aria-label')).toBe(es.shell.switcher.label.replace('{product}', 'iBuilder'));
    expect(trigger.attributes('aria-expanded')).toBe('false');
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens a searchable list of the products', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="trigger"]').trigger('click');
    expect(wrapper.get('[data-part="trigger"]').attributes('aria-expanded')).toBe('true');
    expect(wrapper.findAll('[role="option"]').map((o) => o.text())).toEqual(['iBuilder IBU', 'Alfa ALF', 'Facturación FAC']);
    await wrapper.get('input[type="search"]').setValue('factura');
    expect(wrapper.findAll('[role="option"]').map((o) => o.text())).toEqual(['Facturación FAC']);
    wrapper.unmount();
  });

  it('says so when the search finds nothing', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="trigger"]').trigger('click');
    await wrapper.get('input[type="search"]').setValue('zzz');
    expect(wrapper.findAll('[role="option"]')).toHaveLength(0);
    expect(wrapper.get('[data-part="none"]').text()).toBe('Ningún producto coincide');
    wrapper.unmount();
  });

  it('marks the product in use and reports the one chosen, closing the list', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="trigger"]').trigger('click');
    expect(wrapper.findAll('[role="option"]').map((o) => o.attributes('aria-selected'))).toEqual(['true', 'false', 'false']);
    await wrapper.findAll('[role="option"]')[1]!.trigger('click');
    expect(wrapper.emitted('select')).toEqual([['p2']]);
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('closes on Escape without choosing', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="trigger"]').trigger('click');
    await wrapper.get('input[type="search"]').trigger('keydown', { key: 'Escape' });
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    expect(wrapper.emitted('select')).toBeUndefined();
    wrapper.unmount();
  });

  it('is only a label when there is one product: nothing to switch to, its prefix shown and its full name said', () => {
    const wrapper = mount(ProductSwitcher, { props: { products: [products[0]!], current: 'p1' } });
    expect(wrapper.find('button').exists()).toBe(false);
    const name = wrapper.get('[data-part="switcher-name"]');
    expect(name.text()).toBe('IBU');
    expect(name.attributes('title')).toBe('iBuilder');
    expect(wrapper.get('.sr-only').text()).toBe('iBuilder');
  });

  it('names the platform instead of leaving an empty block when no product is in use', () => {
    const single = mount(ProductSwitcher, { props: { products: [products[0]!], current: '' } });
    expect(single.get('.switcher__name').text()).toBe(es.shell.switcher.platform);
    single.unmount();
    const several = make('');
    expect(several.get('[data-part="trigger"]').text()).toContain(es.shell.switcher.platform);
    expect(several.get('[data-part="trigger"]').attributes('aria-label')).toBe(es.shell.switcher.label.replace('{product}', es.shell.switcher.platform));
    several.unmount();
  });

  it('closes when the pointer goes down outside of it, and when Escape is pressed anywhere', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="trigger"]').trigger('click');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    await wrapper.get('[data-part="trigger"]').trigger('click');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('stays open when the pointer goes down inside of it', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="trigger"]').trigger('click');
    wrapper.get('input[type="search"]').element.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await nextTick();
    expect(wrapper.find('[role="listbox"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

// ADR-0170 §9: Dojo reads only the name of a product, so the switcher there has no prefix to show.
describe('the product switcher without prefixes', () => {
  const named = [{ id: 'p1', name: 'Mesa de ayuda' }, { id: 'p2', name: 'Pagos' }];

  it('shows the name whole, once, on the block and in the list, and finds by it', async () => {
    const wrapper = mount(ProductSwitcher, { props: { products: named, current: 'p1' }, attachTo: document.body });
    expect(wrapper.get('[data-part="trigger"]').text()).toBe('Mesa de ayuda');
    expect(wrapper.get('[data-part="trigger"]').attributes('aria-label')).toBe(es.shell.switcher.label.replace('{product}', 'Mesa de ayuda'));
    await wrapper.get('[data-part="trigger"]').trigger('click');
    await wrapper.get('input[type="search"]').setValue('pag');
    expect(wrapper.findAll('[role="option"]').map((option) => option.text())).toEqual(['Pagos']);
    wrapper.unmount();
  });

  it('is only its name when there is one', () => {
    const wrapper = mount(ProductSwitcher, { props: { products: [named[0]!], current: 'p1' } });
    expect(wrapper.text()).toBe('Mesa de ayuda');
    expect(wrapper.get('[data-part="switcher-name"]').attributes('aria-hidden')).toBeUndefined();
  });
});
