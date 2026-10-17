// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import type { PropType } from 'vue';
import { describe, expect, it } from 'vitest';
import type { TicketListItem } from '@tasuke/sdk';
import { createLookup } from '../../../utils/directory';
import InboxTable from '../InboxTable.vue';

const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const lookup = createLookup({ defaultNewStatusId: 's1', statuses: [{ id: 's1', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [] });
const item = (id: string, number: string): TicketListItem => ({
  id,
  number,
  productId: 'p',
  ownerTeamId: 'team',
  priority: 'NORMAL',
  source: 'WEB',
  statusId: 's1',
  statusCategory: 'NEW',
  topicId: null,
  assigneeId: null,
  subject: null,
  excerpt: 'x',
  contact: { contactId: 'ct', displayName: 'Jane', companyId: null },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T11:00:00.000Z',
  messageCount: 1,
  discard: null,
  workflowVersion: 1,
});
const NuxtLink = defineComponent({
  props: { to: { type: Object as PropType<{ path: string; query: Record<string, string> }>, required: true } },
  setup: (props, { slots }) => () => h('a', { href: `${props.to.path}?${new URLSearchParams(props.to.query).toString()}` }, slots.default?.()),
});
const table = (props: Record<string, unknown> = {}) =>
  mount(InboxTable, {
    props: { items: [item('a', 'IBU-1'), item('b', 'IBU-2')], lookup, now: NOW, selectedId: undefined, view: 'inbox', sort: 'newest', query: {}, ...props },
    global: { stubs: { NuxtLink } },
    attachTo: document.body,
  });

describe('the table of the inbox', () => {
  it('is a table with a name, one row per ticket and the five columns', () => {
    const wrapper = table();
    expect(wrapper.get('table').attributes('aria-label')).toBe('Tickets');
    expect(wrapper.findAll('tbody tr')).toHaveLength(2);
    expect(wrapper.findAll('thead th')).toHaveLength(5);
    wrapper.unmount();
  });

  it('says in the header whether the priority column orders the list, and asks to toggle the sort when it is pressed', async () => {
    const plain = table({ sort: 'newest' });
    expect(plain.get('thead th').attributes('aria-sort')).toBe('none');
    plain.unmount();
    const triage = table({ sort: 'triage' });
    expect(triage.get('thead th').attributes('aria-sort')).toBe('descending'); // the order the inbox opens in is by priority first
    triage.unmount();
    const sorted = table({ sort: 'priority' });
    expect(sorted.get('thead th').attributes('aria-sort')).toBe('descending');
    await sorted.get('thead th button').trigger('click');
    expect(sorted.emitted('toggle-priority-sort')).toHaveLength(1);
    sorted.unmount();
  });

  it('passes on that the rows leave the company out when the page is about it', () => {
    const withCompany = { ...item('a', 'IBU-1'), contact: { contactId: 'ct', displayName: 'Jane', companyId: 'c1' } };
    const named = createLookup({ defaultNewStatusId: 's1', statuses: [{ id: 's1', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }], topics: [], teams: [], agents: [], companies: [{ id: 'c1', name: 'Acme', domains: [] }] });
    const plain = table({ items: [withCompany], lookup: named });
    const about = table({ items: [withCompany], lookup: named, hideCompany: true });
    expect(plain.get('[data-part="company"]').text()).toBe('Acme');
    expect(plain.findAll('thead th')).toHaveLength(5);
    expect(about.find('[data-part="company"]').exists()).toBe(false);
    expect(about.findAll('thead th')).toHaveLength(5); // the client column stays: the contact leads it
    plain.unmount();
    about.unmount();
  });

  it('marks only the selected ticket', () => {
    const wrapper = table({ selectedId: 'b' });
    expect(wrapper.findAll('tbody tr').map((row) => row.attributes('aria-selected'))).toEqual(['false', 'true']);
    wrapper.unmount();
  });

  it('links each row to its ticket in the same view, keeping the filters of the address', () => {
    const wrapper = table({ view: 'mine', query: { priority: 'URGENT' } });
    expect(wrapper.findAll('tbody a').map((a) => a.attributes('href'))).toEqual(['/mine/a?priority=URGENT', '/mine/b?priority=URGENT']);
    wrapper.unmount();
  });
});
