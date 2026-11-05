// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import SectionNav from '../SectionNav.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const page = (id: string, labelKey: string, to: string) => ({ id, labelKey, to });
const tickets = {
  id: 'tickets',
  labelKey: 'shell.product.sections.tickets',
  to: '/product/statuses',
  pages: [page('statuses', 'shell.product.statuses', '/product/statuses'), page('workflow', 'shell.product.workflow', '/product/workflow'), page('sla', 'shell.product.sla', '/product/sla')],
};
const integrations = {
  id: 'integrations',
  labelKey: 'shell.platform.sections.integrations',
  to: '/platform/installation',
  pages: [page('installation-general', 'shell.platform.installationPages.general', '/platform/installation'), page('installation-slack', 'shell.platform.installationPages.slack', '/platform/installation/slack')],
};
const mountNav = (props: Record<string, unknown>) => mount(SectionNav, { props: props as never, global: { stubs: { NuxtLink } } });

// DESIGN.md, Sections and sub-navigation (2026-11-05): a section page lists its sibling pages in one row above the title (links) or, on a phone, in a select.
describe('the sub-navigation of a section', () => {
  it('is a navigation landmark named by its section, with a link to each page in order', () => {
    const wrapper = mountNav({ section: tickets, currentPath: '/product/workflow' });
    const nav = wrapper.get('nav[data-part="section-nav"]');
    expect(nav.attributes('aria-label')).toBe('Tickets');
    expect(nav.findAll('a').map((a) => [a.text(), a.attributes('href')])).toEqual([
      ['Estados', '/product/statuses'],
      ['Flujo', '/product/workflow'],
      ['SLA', '/product/sla'],
    ]);
  });

  it('marks the current page for assistive technology, and only that one', () => {
    const wrapper = mountNav({ section: tickets, currentPath: '/product/sla/' });
    expect(wrapper.findAll('a[aria-current="page"]').map((a) => a.text())).toEqual(['SLA']);
  });

  it('marks a page below the one at the section address, never both', () => {
    const wrapper = mountNav({ section: integrations, currentPath: '/platform/installation/slack' });
    expect(wrapper.findAll('a[aria-current="page"]').map((a) => a.text())).toEqual(['Slack']);
  });

  it('offers the same pages in a select for a phone, on the current page, and asks to go where the agent picks', async () => {
    const wrapper = mountNav({ section: tickets, currentPath: '/product/workflow' });
    const select = wrapper.get('[data-part="section-select"] select');
    expect(wrapper.get('[data-part="section-select"] label').text()).toBe('Tickets');
    expect(wrapper.get('[data-part="section-select"] label').classes()).toContain('sr-only');
    expect(select.findAll('option').map((option) => [option.text(), option.attributes('value')])).toEqual([
      ['Tickets: Estados', '/product/statuses'],
      ['Tickets: Flujo', '/product/workflow'],
      ['Tickets: SLA', '/product/sla'],
    ]);
    expect((select.element as HTMLSelectElement).value).toBe('/product/workflow');
    await select.setValue('/product/sla');
    expect(wrapper.emitted('navigate')).toEqual([['/product/sla']]);
  });

  it('starts with the name of the section and ends with what the section belongs to', () => {
    const wrapper = mountNav({ section: tickets, currentPath: '/product/workflow', scopeName: 'iBuilder' });
    const row = wrapper.get('[data-part="section-row"]');
    expect(row.get('nav [data-part="section-name"]').text()).toBe('Tickets');
    expect(row.element.querySelector('nav')?.firstElementChild).toBe(row.get('[data-part="section-name"]').element);
    expect(row.get('[data-part="section-scope"]').text()).toBe('iBuilder');
    expect(row.element.lastElementChild).toBe(row.get('[data-part="section-scope"]').element);
    expect(row.find('[role="tab"]').exists()).toBe(false);
  });

  it('leaves out the end of the row until there is something to name', () => {
    expect(mountNav({ section: tickets, currentPath: '/product/workflow', scopeName: '' }).find('[data-part="section-scope"]').exists()).toBe(false);
  });

  it('shows nothing for a section with a single page', () => {
    const wrapper = mountNav({ section: { ...tickets, pages: [tickets.pages[2]], to: '/product/sla' }, currentPath: '/product/sla' });
    expect(wrapper.find('nav').exists()).toBe(false);
    expect(wrapper.find('select').exists()).toBe(false);
  });
});
