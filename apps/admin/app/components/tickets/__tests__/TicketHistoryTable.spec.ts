// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { TicketListItem } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import TicketHistoryTable from '../TicketHistoryTable.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const item = (overrides: Partial<TicketListItem> = {}): TicketListItem => ({
    id: 'tk1',
    number: 'UNO-1',
    productId: 'p1',
    ownerTeamId: 'team1',
    priority: 'NORMAL',
    statusId: 's1',
    statusCategory: 'WAITING_CUSTOMER',
    topicId: null,
    assigneeId: null,
    subject: 'Sin acceso',
    excerpt: 'No puedo entrar desde ayer',
    contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: null },
    createdAt: '2026-10-08T08:00:00.000Z',
    lastMessageAt: '2026-10-09T09:05:00.000Z',
    messageCount: 1,
    discard: null,
    source: 'API',
    workflowVersion: 1,
  ...overrides,
});
const products = [{ id: 'p1', name: 'Producto Uno' }];
const make = (items: TicketListItem[]) => mount(TicketHistoryTable, { props: { items, products, timeZone: 'UTC' }, global: { stubs: { NuxtLink } } });

describe('the history of a contact', () => {
  it('is a table with an accessible name and its columns: ticket, subject, status, product, last activity', () => {
    const wrapper = make([item()]);
    expect(wrapper.get('table').attributes('aria-label')).toBe(es.contacts.history.table);
    const columns = es.contacts.history.columns;
    expect(wrapper.findAll('th').map((th) => th.text())).toEqual([columns.ticket, columns.subject, columns.status, columns.product, columns.updated]);
  });

  it('shows each ticket by number, linked to the ticket, with its subject, the category of its status, its product and its last activity', () => {
    const wrapper = make([item()]);
    const cells = wrapper.findAll('tbody td');
    expect(cells[0]?.get('a').attributes('href')).toBe('/inbox/tk1');
    expect(cells[0]?.text()).toBe('UNO-1');
    expect(cells[1]?.text()).toBe('Sin acceso');
    expect(cells[2]?.text()).toBe(es.tickets.category.WAITING_CUSTOMER);
    expect(cells[3]?.text()).toBe('Producto Uno');
    expect(cells[4]?.text()).toBe('9 oct 2026, 09:05');
  });

  it('shows the start of the first message for a ticket without a subject, and a dash for a product it cannot name', () => {
    const wrapper = make([item({ subject: null, productId: 'other' })]);
    const cells = wrapper.findAll('tbody td');
    expect(cells[1]?.text()).toBe('No puedo entrar desde ayer');
    expect(cells[3]?.text()).toBe(es.common.none);
  });

  it('never shows anything of the customer but what the row is about: no name, no address', () => {
    const wrapper = make([item()]);
    expect(wrapper.text()).not.toContain('Jane Customer');
    expect(wrapper.html()).not.toMatch(/@/);
  });

  // The page of a company shows the same history across the viewer's products (product owner decision, 2026-10-15), with who each ticket is from and its own name for the table.
  it('can say who each ticket is from, by name only, and name the table for the page that shows it', () => {
    const wrapper = mount(TicketHistoryTable, { props: { items: [item()], products, timeZone: 'UTC', showCustomer: true, label: 'Tickets de la empresa' }, global: { stubs: { NuxtLink } } });
    expect(wrapper.get('table').attributes('aria-label')).toBe('Tickets de la empresa');
    expect(wrapper.findAll('th').map((th) => th.text())).toContain(es.inbox.table.client);
    expect(wrapper.get('[data-part="customer"]').text()).toBe('Jane Customer');
    expect(wrapper.get('[data-part="product"]').text()).toBe('Producto Uno');
    expect(wrapper.html()).not.toMatch(/@/);
  });
});
