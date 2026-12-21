// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { ACTIVE_CATEGORIES } from '../../../utils/ticket-query';
import type { StatusTab } from '../../../utils/status-tabs';
import StatusTabs from '../StatusTabs.vue';

const COUNTS: Partial<Record<StatusTab, { count: number; capped: boolean }>> = { ACTIVE: { count: 14, capped: false }, NEW: { count: 5, capped: false }, OPEN: { count: 1000, capped: true } };
const tabs = (props: Record<string, unknown> = {}) => mount(StatusTabs, { props: { statuses: ACTIVE_CATEGORIES, countOf: (tab: StatusTab) => COUNTS[tab], ...props } });
const button = (wrapper: ReturnType<typeof tabs>, tab: StatusTab) => wrapper.get(`[data-tab="${tab}"]`);
const visible = (wrapper: ReturnType<typeof tabs>, tab: StatusTab) => button(wrapper, tab).find('[data-part="tab-count"]');

// ADR-0159 §2: the head of the list has a tab per category, with its seal and its count, and a first one with the active tickets.
describe('the status tabs of the inbox', () => {
  it('are a named group: «Activos» first, then one per category with its seal, the one on screen pressed', () => {
    const wrapper = tabs();
    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe(es.inbox.tabs.label);
    expect(wrapper.findAll('[data-tab]').map((tab) => tab.attributes('data-tab'))).toEqual(['ACTIVE', 'NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']);
    expect(button(wrapper, 'ACTIVE').text()).toContain(es.inbox.tabs.active);
    expect(button(wrapper, 'ACTIVE').find('[data-part="seal"]').exists()).toBe(false);
    expect(button(wrapper, 'WAITING_CUSTOMER').text()).toContain(es.tickets.category.WAITING_CUSTOMER);
    expect(button(wrapper, 'WAITING_CUSTOMER').find('[data-part="seal"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-tab][aria-pressed="true"]').map((tab) => tab.attributes('data-tab'))).toEqual(['ACTIVE']);
  });

  it('say how many tickets each has, and nothing for a tab without a count', () => {
    const wrapper = tabs();
    expect(visible(wrapper, 'NEW').text()).toBe('5');
    expect(visible(wrapper, 'NEW').attributes('aria-hidden')).toBe('true');
    expect(button(wrapper, 'NEW').get('.sr-only').text()).toBe('5 tickets');
    expect(visible(wrapper, 'OPEN').text()).toBe('1000+');
    expect(visible(wrapper, 'SOLVED').exists()).toBe(false);
  });

  it('ask for the categories of the tab pressed, and for nothing when it is already on screen', async () => {
    const wrapper = tabs();
    await button(wrapper, 'SOLVED').trigger('click');
    await button(wrapper, 'ACTIVE').trigger('click');
    expect(wrapper.emitted('update:statuses')).toEqual([[['SOLVED']]]);
    await wrapper.setProps({ statuses: ['SOLVED'] });
    await button(wrapper, 'ACTIVE').trigger('click');
    expect(wrapper.emitted('update:statuses')?.[1]).toEqual([[...ACTIVE_CATEGORIES]]);
  });

  it('mark none when the list has several categories that are no tab, or every one', () => {
    expect(tabs({ statuses: ['NEW', 'SOLVED'] }).find('[aria-pressed="true"]').exists()).toBe(false);
    expect(tabs({ statuses: undefined }).find('[aria-pressed="true"]').exists()).toBe(false);
  });

  it('are a native select on a phone, which says the count beside each status', async () => {
    const wrapper = tabs();
    const select = wrapper.get('select');
    expect(wrapper.get('label').text()).toBe(es.inbox.tabs.label);
    expect((select.element as HTMLSelectElement).value).toBe('ACTIVE');
    expect(select.findAll('option').map((option) => option.text())).toEqual(['Activos (14)', 'Nuevo (5)', 'Abierto (1000+)', 'Esperando al cliente', 'En pausa', 'Resuelto', 'Cerrado']);
    await select.setValue('NEW');
    expect(wrapper.emitted('update:statuses')).toEqual([[['NEW']]]);
  });

  it('the select says that the list has every status, or several, when no tab does', () => {
    const several = tabs({ statuses: ['NEW', 'SOLVED'] }).findAll('option')[0]!;
    expect(several.text()).toBe(es.inbox.tabs.several);
    expect((several.element as HTMLOptionElement).disabled).toBe(true);
    expect(tabs({ statuses: undefined }).findAll('option')[0]!.text()).toBe(es.inbox.tabs.every);
  });
});
