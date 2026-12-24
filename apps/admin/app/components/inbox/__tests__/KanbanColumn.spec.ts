// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import type { Status, TicketListItem } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { observerOf, reach } from '../../../test-support/intersection';
import { createLookup } from '../../../utils/directory';
import type { BoardColumn } from '../../../utils/kanban';
import type { TicketListState } from '../../../utils/ticket-list-store';
import KanbanColumn from '../KanbanColumn.vue';

const OPEN: Status = { id: 's-open', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null };
const lookup = createLookup({ defaultNewStatusId: 's-open', statuses: [OPEN], topics: [], teams: [], agents: [], companies: [] });
const item = (id: string, number: string): TicketListItem => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team',
  priority: 'NORMAL',
  source: 'WEB',
  statusId: OPEN.id,
  statusCategory: 'OPEN',
  topicId: null,
  assigneeId: null,
  subject: `Asunto ${number}`,
  excerpt: '',
  contact: { contactId: 'ct', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T08:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion: 1,
  tagIds: [],
  companyTagIds: [],
});
const listState = (overrides: Partial<TicketListState<TicketListItem>> = {}): TicketListState<TicketListItem> => ({
  items: [],
  status: 'ready',
  hasMore: false,
  loadingMore: false,
  refreshing: false,
  refreshFailed: false,
  error: undefined,
  loadMoreError: undefined,
  ...overrides,
});
const column = (overrides: Partial<BoardColumn> = {}): BoardColumn => ({ status: OPEN, archived: false, collapsed: false, count: { count: 2, capped: false }, ...overrides });
const NuxtLink = { props: ['to'], template: '<a :href="JSON.stringify(to)"><slot /></a>' };
const mountColumn = (props: Record<string, unknown> = {}) =>
  mount(KanbanColumn, {
    props: { column: column(), list: listState({ items: [item('t1', 'UNO-1'), item('t2', 'UNO-2')] }), lookup, now: Date.parse('2026-10-08T12:00:00.000Z'), view: 'inbox', query: { layout: 'kanban' }, selectedId: undefined, ...props },
    global: { stubs: { NuxtLink } },
  });

describe('a column of the kanban board', () => {
  it('is a region named by its status, with a list of its cards named too', () => {
    const wrapper = mountColumn();
    const region = wrapper.get('section');
    const heading = wrapper.get(`#${region.attributes('aria-labelledby')}`);
    expect(heading.text()).toContain('En progreso');
    expect(region.attributes('data-status-id')).toBe('s-open');
    const list = wrapper.get('ol');
    expect(list.attributes('aria-label')).toBe('Tickets en En progreso');
    expect(list.findAll('li')).toHaveLength(2);
  });

  it('shows its count in the header, and «1000+» when the API stopped counting', () => {
    expect(mountColumn().get('[data-part="count"]').text()).toContain('2');
    const capped = mountColumn({ column: column({ count: { count: 1000, capped: true } }) });
    expect(capped.get('[data-part="count"]').text()).toContain('1000+');
  });

  // ADR-0159 §4: the head wears the seal of the status and says how many tickets the column has and how many are breached.
  it('wears the seal of its status, and says how many of its tickets are breached, when some are', () => {
    const facts = (props: Record<string, unknown>) => mountColumn(props).get('[data-part="facts"]').text().replace(/\s+/g, ' ');
    expect(mountColumn().get('.column__head [data-part="seal"] [data-kanji]').attributes('data-kanji')).toBe('進');
    expect(facts({})).toBe('2 tickets');
    expect(facts({ breached: { count: 0, capped: false } })).toBe('2 tickets');
    expect(facts({ breached: { count: 1, capped: false } })).toBe('2 tickets · 1 vencido');
    expect(facts({ column: column({ count: { count: 1, capped: false } }) })).toBe('1 ticket');
    expect(facts({ column: column({ count: { count: 1000, capped: true } }), breached: { count: 1000, capped: true } })).toBe('1000+ tickets · 1000+ vencidos');
  });

  it('folded, is a strip with its seal, its count and its name, and says where a card dragged over it goes', async () => {
    const wrapper = mountColumn({ column: column({ collapsed: true, count: { count: 0, capped: false } }), list: listState(), breached: { count: 0, capped: false } });
    expect(wrapper.classes()).toContain('column--strip');
    expect(wrapper.find('[data-part="seal"]').exists()).toBe(true);
    expect(wrapper.get('[data-part="count"] [aria-hidden="true"]').text()).toBe('0');
    expect(wrapper.find('[data-part="drop-hint"]').exists()).toBe(false);
    await wrapper.setProps({ hot: true });
    expect(wrapper.get('[data-part="drop-hint"]').text()).toBe('Suelta aquí');
  });

  it('links each card to its ticket in this view, with the query of the inbox', () => {
    const link = mountColumn().get('[data-ticket-id="t1"] [data-part="number"]');
    expect(JSON.parse(link.attributes('href') ?? '')).toEqual({ path: '/inbox/t1', query: { layout: 'kanban' } });
  });

  it('says it is empty when the status holds no tickets', () => {
    const wrapper = mountColumn({ list: listState(), column: column({ count: { count: 0, capped: false } }) });
    expect(wrapper.text()).toContain(es.inbox.kanban.empty);
  });

  it('asks for its next page as its own scroll nears the last card, while there is one', async () => {
    const wrapper = mountColumn({ list: listState({ items: [item('t1', 'UNO-1')], hasMore: true }) });
    await nextTick(); // the column hands its own scroll over once it is on the page
    const foot = wrapper.get('[data-part="load-more"]').element;
    expect(observerOf(foot)?.options.root).toBe(wrapper.get('.column__body').element);
    reach(foot);
    expect(wrapper.emitted('load-more')).toHaveLength(1);
    expect(mountColumn().find('[data-part="load-more"]').exists()).toBe(false);
  });

  it('says why its page could not be read, and reads it again on retry', async () => {
    const problem = Object.assign(new Error('x'), { data: { data: { code: 'RATE_LIMITED' } } });
    const wrapper = mountColumn({ list: listState({ status: 'error', error: problem }) });
    expect(wrapper.text()).toContain(es.errors.RATE_LIMITED);
    await wrapper.findAll('button').find((button) => button.text() === es.common.retry)!.trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });

  it('marks an archived status', () => {
    const wrapper = mountColumn({ column: column({ archived: true, status: { ...OPEN, archived: true } }) });
    expect(wrapper.get('[data-part="archived"]').text()).toBe(es.inbox.kanban.archived);
    expect(wrapper.get('section').attributes('data-archived')).toBe('true');
  });

  it('collapsed, shows only its header with no count and no cards, and a button that opens it', async () => {
    const wrapper = mountColumn({ column: column({ collapsed: true, count: undefined }), list: undefined });
    expect(wrapper.find('[data-part="count"]').exists()).toBe(false);
    expect(wrapper.find('ol').exists()).toBe(false);
    const toggle = wrapper.get('[data-part="toggle"]');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(toggle.attributes('aria-label')).toBe('Mostrar En progreso');
    await toggle.trigger('click');
    expect(wrapper.emitted('toggle')).toHaveLength(1);
  });

  it('collapsed, still shows the count the board holds for it, and «1000+» when the API stopped counting', () => {
    const wrapper = mountColumn({ column: column({ collapsed: true, count: { count: 1000, capped: true } }), list: undefined });
    expect(wrapper.get('[data-part="count"]').text()).toContain('1000+');
    expect(wrapper.find('ol').exists()).toBe(false);
  });

  it('open, has a button that collapses it', () => {
    const toggle = mountColumn().get('[data-part="toggle"]');
    expect(toggle.attributes('aria-expanded')).toBe('true');
    expect(toggle.attributes('aria-label')).toBe('Ocultar En progreso');
  });

  it('lets the board draw each card through a slot, with the ticket', () => {
    const wrapper = mount(KanbanColumn, {
      props: { column: column(), list: listState({ items: [item('t1', 'UNO-1')] }), lookup, now: 0, view: 'inbox', query: {}, selectedId: undefined },
      slots: { card: `<template #card="{ item }"><p data-part="custom">{{ item.number }}</p></template>` },
      global: { stubs: { NuxtLink } },
    });
    expect(wrapper.get('[data-part="custom"]').text()).toBe('UNO-1');
  });

  // A refresh that failed (the 30-second poll, or the one after a move) keeps the cards it had; the column says they may be old, as the table does.
  it('says its cards may be old when its refresh failed, and nothing when it did not', () => {
    const stale = mountColumn({ list: listState({ items: [item('t1', 'UNO-1')], refreshFailed: true }) });
    const notice = stale.get('[data-part="stale"]');
    expect(notice.text()).toBe(es.inbox.kanban.staleColumn);
    expect(notice.attributes('role')).toBe('status');
    expect(stale.find('[data-ticket-id="t1"]').exists()).toBe(true);
    expect(mountColumn().find('[data-part="stale"]').exists()).toBe(false);
  });

  // ADR-0129 §3, ADR-0161 §6: the column of the escalations board is this one, with the words of its own state and of its own scope of the catalog.
  it('takes the name and the words of another scope, for the columns of the escalations board, with the same look but the seal', async () => {
    const wrapper = mount(KanbanColumn, {
      props: {
        column: { status: { id: 'PENDING' }, archived: false, collapsed: false, count: { count: 1000, capped: true } },
        name: 'Pendiente',
        scope: 'escalations.kanban',
        breached: { count: 1, capped: false },
        list: listState({ items: [] }),
      },
      slots: { card: `<template #card="{ item }"><p>{{ item.id }}</p></template>` },
    });
    expect(wrapper.get('section').attributes('data-status-id')).toBe('PENDING');
    expect(wrapper.get('h2').text()).toContain('Pendiente');
    expect(wrapper.get('[data-part="count"]').text()).toBe('1000+ derivaciones');
    expect(wrapper.get('[data-part="breached"]').text()).toBe('1 vencida');
    expect(wrapper.text()).toContain(es.escalations.kanban.empty);
    expect(wrapper.get('[data-part="toggle"]').attributes('aria-label')).toBe('Ocultar Pendiente');
    expect(wrapper.find('[data-part="seal"]').exists()).toBe(false);
    await wrapper.setProps({ column: { status: { id: 'PENDING' }, archived: false, collapsed: true, count: { count: 0, capped: false } }, hot: true });
    expect(wrapper.classes()).toContain('column--strip');
    expect(wrapper.get('[data-part="count"] strong').text()).toBe('0');
    expect(wrapper.get('[data-part="drop-hint"]').text()).toBe(es.escalations.kanban.drop);
  });
});
