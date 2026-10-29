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

// DESIGN.md, Target layout (2026-10-29): a section page lists its sibling pages beside the content (a list) or above it on a phone (a select).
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
    expect(select.findAll('option').map((option) => [option.text(), option.attributes('value')])).toEqual([
      ['Estados', '/product/statuses'],
      ['Flujo', '/product/workflow'],
      ['SLA', '/product/sla'],
    ]);
    expect((select.element as HTMLSelectElement).value).toBe('/product/workflow');
    await select.setValue('/product/sla');
    expect(wrapper.emitted('navigate')).toEqual([['/product/sla']]);
  });

  it('shows nothing for a section with a single page', () => {
    const wrapper = mountNav({ section: { ...tickets, pages: [tickets.pages[2]], to: '/product/sla' }, currentPath: '/product/sla' });
    expect(wrapper.find('nav').exists()).toBe(false);
    expect(wrapper.find('select').exists()).toBe(false);
  });
});
