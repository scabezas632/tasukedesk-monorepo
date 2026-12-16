// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { defineComponent, h } from 'vue';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TicketActivityEntry, TicketActivityPage } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import TicketActivity from '../TicketActivity.vue';
import { lookup, stubWorkspace } from './fixtures';

stubWorkspace();

const NuxtLink = defineComponent({ props: { to: { type: String, required: true } }, setup: (props, { slots }) => () => h('a', { href: props.to }, slots.default?.()) });
const fact = (n: number, type: 'PRIORITY_CHANGED' | 'SUBJECT_CHANGED' = 'SUBJECT_CHANGED'): TicketActivityEntry =>
  (type === 'PRIORITY_CHANGED'
    ? { id: `e${n}`, type, occurredAt: `2026-10-18T1${n}:00:00.000Z`, actor: { type: 'AGENT', id: 'a1' }, from: 'LOW', to: 'HIGH' }
    : { id: `e${n}`, type, occurredAt: `2026-10-18T1${n}:00:00.000Z`, actor: { type: 'AGENT', id: 'a2' } });

interface Call {
  readonly url: string;
  readonly cursor?: string;
}
let calls: Call[];
let pages: Record<string, TicketActivityPage | Error | Promise<TicketActivityPage>>;

beforeEach(() => {
  calls = [];
  pages = {};
  const api = vi.fn((url: string, options?: { query?: { cursor?: string } }) => {
    const cursor = options?.query?.cursor;
    calls.push({ url, ...(cursor === undefined ? {} : { cursor }) });
    const page = pages[`${url}${cursor === undefined ? '' : `#${cursor}`}`];
    if (page instanceof Error) return Promise.reject(page);
    return Promise.resolve(page ?? { items: [], nextCursor: null });
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const ruleName = (id: string): string | undefined => (id === 'r1' ? 'Acuse por regla' : undefined);

/** The conversation of the detail stands in the slot: it says how many facts «Todo» gave it. */
const make = (props: Record<string, unknown> = {}) =>
  mount(TicketActivity, {
    props: { ticketId: 'tk1', productId: 'p', view: 'conversation', lookup, contactId: 'ct1', contactName: 'Jane Customer', revision: 0, automationRuleName: ruleName, ...props },
    slots: { default: (scope: { facts: readonly TicketActivityEntry[] }) => h('div', { 'data-part': 'conversation', 'data-facts': scope.facts.map((entry) => entry.id).join(',') }) },
    global: { stubs: { NuxtLink } },
  });

const lines = (wrapper: ReturnType<typeof make>): string[] => wrapper.findAll('[data-part="history"] [data-part="what"]').map((line) => line.text());

describe('«Conversación»', () => {
  it('is the conversation as it was, without facts, and reads no history', async () => {
    const wrapper = make({ automationRuleName: ruleName });
    await flushPromises();
    expect(wrapper.get('[data-part="conversation"]').attributes('data-facts')).toBe('');
    expect(wrapper.find('[data-part="history"]').exists()).toBe(false);
    expect(calls).toEqual([]);
  });
});

describe('«Historial»', () => {
  it('reads the first page and shows one line per fact, newest first, without the conversation', async () => {
    pages['/api/tickets/tk1/activity'] = { items: [fact(2, 'PRIORITY_CHANGED'), fact(1)], nextCursor: null };
    const wrapper = make({ view: 'history' });
    await flushPromises();
    expect(wrapper.get('[data-part="history"]').attributes('aria-label')).toBe(es.tickets.activity.historyLabel);
    expect(lines(wrapper)).toEqual(['Ada Agent cambió la prioridad a Alta', 'Bruno Baja cambió el asunto']);
    expect(wrapper.find('[data-part="conversation"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="more"]').exists()).toBe(false);
  });

  // ADR-0156 §11: the facts an AI assistant made for an agent name it next to the agent; the others do not.
  it('says «vía {client}» on the facts an AI assistant made, and on no other', async () => {
    const via = { ...fact(2, 'PRIORITY_CHANGED'), actor: { type: 'AGENT', id: 'a1', viaMcpClient: 'claude' } } as TicketActivityEntry;
    pages['/api/tickets/tk1/activity'] = { items: [via, fact(1)], nextCursor: null };
    const wrapper = make({ view: 'history' });
    await flushPromises();
    const rows = wrapper.findAll('[data-part="history"] > li');
    expect(rows.map((row) => row.find('[data-part="via-mcp-client"]').exists() ? row.get('[data-part="via-mcp-client"]').text() : null)).toEqual(['vía Claude', null]);
  });

  it('names the product a ticket left triage to from the products of the agent', async () => {
    const triaged: TicketActivityEntry = { id: 'e9', type: 'TICKET_TRIAGED', occurredAt: '2026-10-18T19:00:00.000Z', actor: { type: 'AGENT', id: 'a1' }, productId: 'p1', ownerTeamId: 'team1', statusId: 'unknown' };
    pages['/api/tickets/tk1/activity'] = { items: [triaged], nextCursor: null };
    const wrapper = make({ view: 'history' });
    await flushPromises();
    await wrapper.get('[data-part="history"] button').trigger('click');
    expect(wrapper.get('[data-part="fact-detail"]').text()).toContain('Quedó en Portal de obras, en Mesa de ayuda');
  });

  it('loads the next page with the cursor the API gave, after the lines already shown', async () => {
    pages['/api/tickets/tk1/activity'] = { items: [fact(3)], nextCursor: 'c2' };
    pages['/api/tickets/tk1/activity#c2'] = { items: [fact(2, 'PRIORITY_CHANGED'), fact(1)], nextCursor: null };
    const wrapper = make({ view: 'history' });
    await flushPromises();
    await wrapper.get('[data-part="more"]').trigger('click');
    await flushPromises();
    expect(calls).toEqual([{ url: '/api/tickets/tk1/activity' }, { url: '/api/tickets/tk1/activity', cursor: 'c2' }]);
    expect(lines(wrapper)).toHaveLength(3);
    expect(wrapper.find('[data-part="more"]').exists()).toBe(false);
  });

  it('keeps the lines shown when the next page cannot be read, says why beside «Cargar más» and asks again on demand', async () => {
    pages['/api/tickets/tk1/activity'] = { items: [fact(3)], nextCursor: 'c2' };
    pages['/api/tickets/tk1/activity#c2'] = Object.assign(new Error('down'), { data: { code: 'TICKET_NOT_FOUND' } });
    const wrapper = make({ view: 'history' });
    await flushPromises();
    await wrapper.get('[data-part="more"]').trigger('click');
    await flushPromises();
    expect(lines(wrapper)).toEqual(['Bruno Baja cambió el asunto']);
    expect(wrapper.get('[data-part="more-error"]').text()).toContain(es.errors.TICKET_NOT_FOUND);
    expect(wrapper.get('[data-part="more-error"]').attributes('role')).toBe('alert');
    pages['/api/tickets/tk1/activity#c2'] = { items: [fact(2, 'PRIORITY_CHANGED')], nextCursor: null };
    await wrapper.get('[data-part="more"]').trigger('click');
    await flushPromises();
    expect(lines(wrapper)).toEqual(['Bruno Baja cambió el asunto', 'Ada Agent cambió la prioridad a Alta']);
    expect(wrapper.find('[data-part="more-error"]').exists()).toBe(false);
  });

  it('takes the reason away while it asks again, so a second failure is said anew', async () => {
    const failure = Object.assign(new Error('down'), { data: { code: 'TICKET_NOT_FOUND' } });
    pages['/api/tickets/tk1/activity'] = { items: [fact(3)], nextCursor: 'c2' };
    pages['/api/tickets/tk1/activity#c2'] = failure;
    const wrapper = make({ view: 'history' });
    await flushPromises();
    await wrapper.get('[data-part="more"]').trigger('click');
    await flushPromises();
    let fail: (error: Error) => void = () => undefined;
    pages['/api/tickets/tk1/activity#c2'] = new Promise<TicketActivityPage>((_resolve, reject) => {
      fail = reject;
    });
    await wrapper.get('[data-part="more"]').trigger('click');
    expect(wrapper.find('[data-part="more-error"]').exists()).toBe(false);
    fail(failure);
    await flushPromises();
    expect(wrapper.get('[data-part="more-error"]').text()).toContain(es.errors.TICKET_NOT_FOUND);
  });

  it('forgets why the next page failed when the ticket is read again after a change', async () => {
    pages['/api/tickets/tk1/activity'] = { items: [fact(3)], nextCursor: 'c2' };
    pages['/api/tickets/tk1/activity#c2'] = Object.assign(new Error('down'), { data: { code: 'TICKET_NOT_FOUND' } });
    const wrapper = make({ view: 'history' });
    await flushPromises();
    await wrapper.get('[data-part="more"]').trigger('click');
    await flushPromises();
    await wrapper.setProps({ revision: 1 });
    await flushPromises();
    expect(wrapper.find('[data-part="more-error"]').exists()).toBe(false);
    expect(lines(wrapper)).toEqual(['Bruno Baja cambió el asunto']);
  });

  it('names the other ticket of a move by the numbers the pages give, the earlier pages included (ADR-0095 section 5)', async () => {
    const movedTo: TicketActivityEntry = { id: 'e8', type: 'TICKET_MOVED_TO_PRODUCT', occurredAt: '2026-10-18T18:00:00.000Z', actor: { type: 'AGENT', id: 'a1' }, toTicketId: 'tk7', toProductId: 'p1' };
    const movedFrom: TicketActivityEntry = { id: 'e7', type: 'TICKET_MOVED_FROM_PRODUCT', occurredAt: '2026-10-18T17:00:00.000Z', actor: { type: 'AGENT', id: 'a1' }, fromTicketId: 'tk3', fromProductId: 'p1' };
    pages['/api/tickets/tk1/activity'] = { items: [movedTo], nextCursor: 'c1', ticketNumbers: [{ ticketId: 'tk7', number: 'XYZ-12' }] };
    pages['/api/tickets/tk1/activity#c1'] = { items: [movedFrom], nextCursor: null, ticketNumbers: [{ ticketId: 'tk3', number: 'ABC-77' }] };
    const wrapper = make({ view: 'history' });
    await flushPromises();
    await wrapper.get('[data-part="more"]').trigger('click');
    await flushPromises();
    const details = wrapper.findAll('[data-part="fact-detail"]').map((detail) => detail.text());
    expect(details[0]).toContain('Movido a XYZ-12');
    expect(details[1]).toContain('Movido desde ABC-77');
  });

  it('hands the numbers of the other tickets to the conversation of «Todo»', async () => {
    pages['/api/tickets/tk1/activity'] = { items: [fact(1)], nextCursor: null, ticketNumbers: [{ ticketId: 'tk7', number: 'XYZ-12' }] };
    const wrapper = mount(TicketActivity, {
      props: { ticketId: 'tk1', productId: 'p', view: 'all', lookup, contactId: 'ct1', contactName: 'Jane Customer', revision: 0 },
      slots: { default: (scope: { ticketNumber: (id: string) => string | undefined }) => h('div', { 'data-part': 'conversation', 'data-number': scope.ticketNumber('tk7') ?? 'none' }) },
      global: { stubs: { NuxtLink } },
    });
    await flushPromises();
    expect(wrapper.get('[data-part="conversation"]').attributes('data-number')).toBe('XYZ-12');
  });

  it('says when the history has no facts yet', async () => {
    const wrapper = make({ view: 'history' });
    await flushPromises();
    expect(wrapper.text()).toContain(es.tickets.activity.empty);
    // Inside the ticket a card with Tasu is too heavy: the empty history stays plain.
    expect(wrapper.find('.state--empty').classes()).not.toContain('state--card');
    expect(wrapper.find('[data-part="tasu"]').exists()).toBe(false);
  });

  it('says why it could not be read, by the code of the problem, and reads it again on demand', async () => {
    pages['/api/tickets/tk1/activity'] = Object.assign(new Error('not found'), { data: { code: 'TICKET_NOT_FOUND' } });
    const wrapper = make({ view: 'history' });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toContain(es.errors.TICKET_NOT_FOUND);
    pages['/api/tickets/tk1/activity'] = { items: [fact(1)], nextCursor: null };
    await wrapper.get('[data-part="retry-activity"]').trigger('click');
    await flushPromises();
    expect(lines(wrapper)).toEqual(['Bruno Baja cambió el asunto']);
  });

  it('reads the history again when the ticket changes, and never shows the answer that arrives late for the ticket before', async () => {
    let answer: (page: TicketActivityPage) => void = () => undefined;
    pages['/api/tickets/tk1/activity'] = new Promise<TicketActivityPage>((resolve) => (answer = resolve));
    pages['/api/tickets/tk2/activity'] = { items: [fact(2, 'PRIORITY_CHANGED')], nextCursor: null };
    const wrapper = make({ view: 'history' });
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    answer({ items: [fact(1)], nextCursor: null });
    await flushPromises();
    expect(lines(wrapper)).toEqual(['Ada Agent cambió la prioridad a Alta']);
  });

  it('reads the first page again when the ticket was changed (a new revision) and each time the view is chosen again', async () => {
    const wrapper = make({ view: 'history' });
    await flushPromises();
    await wrapper.setProps({ revision: 1 });
    await flushPromises();
    await wrapper.setProps({ view: 'conversation' });
    await wrapper.setProps({ view: 'history' });
    await flushPromises();
    expect(calls).toEqual([{ url: '/api/tickets/tk1/activity' }, { url: '/api/tickets/tk1/activity' }, { url: '/api/tickets/tk1/activity' }]);
  });

  it('names an automation notice in the detail when the resolver knows the rule (ADR-0085 §5)', async () => {
    const notice: TicketActivityEntry = {
      id: 'e8',
      type: 'AUTOMATION_NOTICE_SENT',
      occurredAt: '2026-10-18T18:00:00.000Z',
      actor: { type: 'SYSTEM', id: null },
      ruleId: 'r1',
    };
    pages['/api/tickets/tk1/activity'] = { items: [notice], nextCursor: null };
    const wrapper = make({ view: 'history', automationRuleName: ruleName });
    await flushPromises();
    await wrapper.get('[data-part="history"] button').trigger('click');
    expect(wrapper.get('[data-part="fact-detail"]').text()).toContain('Acuse por regla');
  });
});

describe('«Todo»', () => {
  it('hands the facts read to the conversation, which places them by date, and offers the earlier ones', async () => {
    pages['/api/tickets/tk1/activity'] = { items: [fact(2), fact(1)], nextCursor: 'c2' };
    pages['/api/tickets/tk1/activity#c2'] = { items: [fact(0)], nextCursor: null };
    const wrapper = make({ view: 'all' });
    await flushPromises();
    expect(wrapper.get('[data-part="conversation"]').attributes('data-facts')).toBe('e2,e1');
    expect(wrapper.find('[data-part="history"]').exists()).toBe(false);
    await wrapper.get('[data-part="older"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="conversation"]').attributes('data-facts')).toBe('e2,e1,e0');
    expect(wrapper.find('[data-part="older"]').exists()).toBe(false);
  });

  it('keeps the facts handed over when the earlier ones cannot be read, and says why beside the button', async () => {
    pages['/api/tickets/tk1/activity'] = { items: [fact(2)], nextCursor: 'c2' };
    pages['/api/tickets/tk1/activity#c2'] = Object.assign(new Error('down'), { data: { code: 'TICKET_NOT_FOUND' } });
    const wrapper = make({ view: 'all' });
    await flushPromises();
    await wrapper.get('[data-part="older"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="conversation"]').attributes('data-facts')).toBe('e2');
    expect(wrapper.get('[data-part="more-error"]').text()).toContain(es.errors.TICKET_NOT_FOUND);
    expect(wrapper.find('[data-part="older"]').exists()).toBe(true);
    pages['/api/tickets/tk1/activity#c2'] = { items: [fact(1)], nextCursor: null };
    await wrapper.get('[data-part="older"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="conversation"]').attributes('data-facts')).toBe('e2,e1');
    expect(wrapper.find('[data-part="more-error"]').exists()).toBe(false);
  });
});
