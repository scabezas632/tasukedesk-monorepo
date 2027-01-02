// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { reach } from '../../../test-support/intersection';
import TriageQueueList from '../TriageQueueList.vue';

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const NOW = Date.parse('2026-10-08T12:00:00.000Z');
const row = (id: string, number: string, subject: string | null) => ({
  id,
  number,
  priority: 'NORMAL' as const,
  source: 'EMAIL' as const,
  contact: { contactId: 'c1', displayName: 'Jane Customer', companyId: null },
  createdAt: '2026-10-08T09:00:00.000Z',
  lastMessageAt: '2026-10-08T09:00:00.000Z',
  messageCount: 1,
  subject,
  excerpt: 'I wrote to the general address',
});
const paging = (hasMore: boolean) => ({ hasMore, loadingMore: false, refreshing: false, loadMoreError: undefined });
const mountList = (props: Record<string, unknown>) => mount(TriageQueueList, { props: { now: NOW, paging: paging(false), ...props } as never, global: { stubs: { NuxtLink } } });

describe('the triage queue list', () => {
  it('shows each ticket by its TRI- number, linked to its triage page, with what it is about and who wrote', () => {
    const wrapper = mountList({ items: [row('t1', 'TRI-1', 'Factura'), row('t2', 'TRI-2', null)] });
    const numbers = wrapper.findAll('[data-part="number"]');
    expect(numbers.map((link) => [link.text(), link.attributes('href')])).toEqual([['TRI-1', '/triage/t1'], ['TRI-2', '/triage/t2']]);
    expect(wrapper.text()).toContain('Factura');
    expect(wrapper.findAll('[data-part="requester"]').map((cell) => cell.text())).toEqual(['Jane Customer', 'Jane Customer']);
  });

  it('says that the data of a ticket are frozen in the place of its words and of who wrote (ADR-0191 §5)', () => {
    const wrapper = mountList({ items: [{ ...row('t1', 'TRI-1', null), excerpt: '', frozenAt: '2026-10-08T10:00:00.000Z', contentWithheld: true }] });
    expect(wrapper.get('.triage__excerpt').text()).toBe('Datos congelados');
    expect(wrapper.get('[data-part="requester"]').text()).toBe('Persona no visible');
  });

  it('asks for the next page as the agent nears the end, only when there is one', () => {
    expect(mountList({ items: [row('t1', 'TRI-1', null)] }).find('[data-part="load-more"]').exists()).toBe(false);
    const wrapper = mountList({ items: [row('t1', 'TRI-1', null)], paging: paging(true) });
    reach(wrapper.get('[data-part="load-more"]').element);
    expect(wrapper.emitted('load-more')).toHaveLength(1);
  });
});
