// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RelatedTicket } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { toasts } from '../../../utils/toasts';
import RelatedTicketsSection from '../RelatedTicketsSection.vue';
import { lookup, ticket } from './fixtures';

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body?: unknown;
  readonly query?: unknown;
}

const related = (overrides: Partial<RelatedTicket> = {}): RelatedTicket => ({
  id: 'tk2',
  number: 'IBU-2',
  subject: 'Caída del portal',
  statusId: 's-prog',
  statusCategory: 'OPEN',
  assigneeId: null,
  discard: null,
  relatedAt: '2026-10-21T10:00:00.000Z',
  ...overrides,
});

let calls: Call[];
let stored: RelatedTicket[];
let refuse: { code: string; reason?: string } | undefined;
beforeEach(() => {
  calls = [];
  stored = [];
  refuse = undefined;
  toasts.value = [];
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown; query?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }), ...(options?.query === undefined ? {} : { query: options.query }) });
    if (method !== 'GET' && refuse !== undefined) return Promise.reject(Object.assign(new Error(refuse.code), { data: { data: refuse } }));
    if (url === '/api/tickets') return Promise.resolve({ items: [{ id: 'tk1', number: 'IBU-1042', subject: 'Yo', statusId: 's-new', statusCategory: 'NEW', discard: null }, { id: 'tk5', number: 'IBU-5', subject: 'Otra caída', statusId: 's-new', statusCategory: 'NEW', discard: null }], nextCursor: null });
    if (method === 'POST') {
      stored = [related({ id: 'tk5', number: 'IBU-5' }), ...stored];
      return Promise.resolve({ related: true });
    }
    if (method === 'DELETE') {
      stored = stored.filter((item) => !url.endsWith(`/${item.id}`));
      return Promise.resolve({ unrelated: true });
    }
    return Promise.resolve({ items: stored });
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const section = (props: Record<string, unknown> = {}) =>
  mount(RelatedTicketsSection, {
    props: { ticket: ticket({ statusCategory: 'OPEN', ownerTeamId: 'team1' }), lookup, ownerHelpDesk: true, ...props },
    attachTo: document.body,
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
  });

describe('the related tickets of a ticket (ADR-0076 §1, §8)', () => {
  it('says that the data of one are frozen, in the place of its subject and in why it takes no reply (ADR-0191 §5)', async () => {
    stored = [related({ subject: null, frozenAt: '2026-10-21T10:00:00.000Z', contentWithheld: true })];
    const wrapper = section();
    await flushPromises();
    expect(wrapper.get('.related__subject').text()).toBe('Datos congelados');
    expect(wrapper.get('[data-part="related-mark"]').text()).toBe(es.tickets.related.mark.FROZEN);
  });

  it('lists each related ticket with a link to it, its subject and its status, and says how many there are', async () => {
    stored = [related(), related({ id: 'tk3', number: 'IBU-3', subject: null, statusId: 's-new', statusCategory: 'NEW' })];
    const wrapper = section();
    await flushPromises();
    expect(calls[0]).toEqual({ url: '/api/tickets/tk1/related-tickets', method: 'GET' });
    const rows = wrapper.findAll('[data-related-ticket]');
    expect(rows.map((row) => row.get('a').attributes('href'))).toEqual(['/inbox/tk2', '/inbox/tk3']);
    expect(rows[0]?.text()).toContain('IBU-2');
    expect(rows[0]?.text()).toContain('Caída del portal');
    expect(rows[0]?.text()).toContain('En progreso');
    expect(wrapper.emitted('count')?.at(-1)).toEqual([2]);
    wrapper.unmount();
  });

  it('keeps a closed or discarded related ticket in the list, marked with why it takes no reply', async () => {
    stored = [related({ statusCategory: 'CLOSED' }), related({ id: 'tk3', number: 'IBU-3', discard: { reason: 'SPAM', discardedAt: '2026-10-20T10:00:00.000Z' } })];
    const wrapper = section();
    await flushPromises();
    expect(wrapper.get('[data-related-ticket="tk2"] [data-part="related-mark"]').text()).toBe(es.tickets.related.mark.CLOSED);
    expect(wrapper.get('[data-related-ticket="tk3"] [data-part="related-mark"]').text()).toBe(es.tickets.related.mark.DISCARDED);
    wrapper.unmount();
  });

  it('shows nothing when the ticket has no related tickets, and reads nothing for who is not of its help desk', async () => {
    const empty = section();
    await flushPromises();
    expect(empty.find('[data-part="related-tickets"]').exists()).toBe(false);
    expect(empty.emitted('count')?.at(-1)).toEqual([0]);
    empty.unmount();
    calls = [];
    const outsider = section({ ownerHelpDesk: false });
    await flushPromises();
    expect(calls).toEqual([]);
    expect(outsider.find('[data-part="related-tickets"]').exists()).toBe(false);
    outsider.unmount();
  });

  it('unrelates a ticket after a confirmation, then reads the list again and tells the ticket', async () => {
    stored = [related()];
    const wrapper = section();
    await flushPromises();
    await wrapper.get('[data-related-ticket="tk2"] [data-part="unrelate"]').trigger('click');
    expect(document.body.textContent).toContain(es.tickets.related.unrelate.title);
    (document.querySelector('[data-part="submit"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(calls.find((call) => call.method === 'DELETE')?.url).toBe('/api/tickets/tk1/related-tickets/tk2');
    expect(wrapper.find('[data-related-ticket="tk2"]').exists()).toBe(false);
    expect(wrapper.emitted('changed')).toHaveLength(1);
    expect(toasts.value.at(-1)?.message).toBe(es.tickets.related.toast.unrelated);
    wrapper.unmount();
  });

  it('relates another ticket of the help desk from its dialog: offers the newest that can be related, never itself, and adds it to the list', async () => {
    const wrapper = section();
    await flushPromises();
    await (wrapper.vm as unknown as { openRelate: () => Promise<void> }).openRelate();
    await flushPromises();
    const lookupCall = calls.find((call) => call.url === '/api/tickets');
    expect(lookupCall?.query).toMatchObject({ productId: 'p', ownerTeamId: 'team1', sort: 'newest' });
    const options = [...document.querySelectorAll('[data-part="relate-candidate"] input')].map((input) => (input as HTMLInputElement).value);
    expect(options).toEqual(['tk5']);
    (document.querySelector('input[value="tk5"]') as HTMLInputElement).click();
    await flushPromises();
    (document.querySelector('[data-part="submit"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/tickets/tk1/related-tickets', method: 'POST', body: { relatedTicketId: 'tk5' } });
    expect(wrapper.find('[data-related-ticket="tk5"]').exists()).toBe(true);
    expect(wrapper.emitted('changed')).toHaveLength(1);
    expect(toasts.value.at(-1)?.message).toBe(es.tickets.related.toast.related);
    wrapper.unmount();
  });

  it('says in the dialog why the API refused a relation, by its reason', async () => {
    refuse = { code: 'TICKET_NOT_RELATABLE', reason: 'OTHER_PRODUCT' };
    const wrapper = section();
    await flushPromises();
    await (wrapper.vm as unknown as { openRelate: () => Promise<void> }).openRelate();
    await flushPromises();
    (document.querySelector('input[value="tk5"]') as HTMLInputElement).click();
    await flushPromises();
    (document.querySelector('[data-part="submit"]') as HTMLButtonElement).click();
    await flushPromises();
    expect(document.querySelector('[data-part="relate-error"]')?.textContent?.trim()).toBe(es.tickets.related.notRelatable.OTHER_PRODUCT);
    wrapper.unmount();
  });
});

describe('moving to another ticket', () => {
  it('says at once that the next ticket has no related tickets known yet, so nothing announces the previous count', async () => {
    stored = [related(), related({ id: 'tk3', number: 'IBU-3' })];
    let answer!: (value: unknown) => void;
    const base = (globalThis as unknown as { useApi: () => (url: string, options?: { method?: string }) => Promise<unknown> }).useApi();
    vi.stubGlobal('useApi', () => (url: string, options?: { method?: string }) =>
      url.startsWith('/api/tickets/tk9/')
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : base(url, options));
    const wrapper = section();
    await flushPromises();
    expect(wrapper.emitted('count')?.at(-1)).toEqual([2]);
    await wrapper.setProps({ ticket: ticket({ id: 'tk9', statusCategory: 'OPEN', ownerTeamId: 'team1' }) });
    expect(wrapper.emitted('count')?.at(-1)).toEqual([0]);
    answer({ items: [] });
    await flushPromises();
    wrapper.unmount();
    vi.unstubAllGlobals();
  });

  it('never shows the refusal of an unrelate asked on the ticket before', async () => {
    stored = [related()];
    let refuseLater!: (reason: unknown) => void;
    const base = (globalThis as unknown as { useApi: () => (url: string, options?: { method?: string }) => Promise<unknown> }).useApi();
    vi.stubGlobal('useApi', () => (url: string, options?: { method?: string }) =>
      options?.method === 'DELETE' && url.startsWith('/api/tickets/tk1/')
        ? new Promise((_, reject) => {
            refuseLater = reject;
          })
        : base(url, options));
    const wrapper = section();
    await flushPromises();
    await wrapper.get('[data-related-ticket="tk2"] [data-part="unrelate"]').trigger('click');
    (document.querySelector('[data-part="submit"]') as HTMLButtonElement).click();
    await flushPromises();
    await wrapper.setProps({ ticket: ticket({ id: 'tk9', statusCategory: 'OPEN', ownerTeamId: 'team1' }) });
    await flushPromises();
    await wrapper.get('[data-related-ticket="tk2"] [data-part="unrelate"]').trigger('click');
    refuseLater(Object.assign(new Error('refused'), { data: { data: { code: 'TICKET_RELATION_NOT_ALLOWED' } } }));
    await flushPromises();
    expect(document.querySelector('[data-part="unrelate-error"]')).toBeNull();
    wrapper.unmount();
    vi.unstubAllGlobals();
  });
});
