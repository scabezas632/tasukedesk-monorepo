// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMe } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createTicketCache } from '../../../utils/ticket-cache';
import TicketDetail from '../TicketDetail.vue';
import { NOW, lookup, ticket } from './fixtures';

const me: AgentMe = { kind: 'AGENT', id: 'a1', displayName: 'Ada Agent', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['team1'] };

interface Call {
  readonly url: string;
  readonly method: string;
}

let calls: Call[];
/** What the fake API refuses: set by a test before it acts. */
let failing: { readonly subject?: Error; readonly ticket?: string; readonly company?: Error };
/** When set, the subject request waits for it (to refuse or accept after the agent has moved on). */
let holdSubject: Promise<void> | undefined;
let cache: ReturnType<typeof createTicketCache<ReturnType<typeof ticket>>>;

/** The BFF as the component sees it: two tickets, one workflow, and a split that is recorded. */
function installApi(): void {
  calls = [];
  failing = {};
  holdSubject = undefined;
  const tickets: Record<string, ReturnType<typeof ticket>> = { tk1: ticket({ id: 'tk1', number: 'IBU-1' }), tk2: ticket({ id: 'tk2', number: 'IBU-2' }) };
  const api = vi.fn((url: string, options?: { method?: string }) => {
    calls.push({ url, method: options?.method ?? 'GET' });
    if (url.endsWith('/subject') && holdSubject !== undefined) return holdSubject.then(() => (failing.subject === undefined ? undefined : Promise.reject(failing.subject)));
    if (url.endsWith('/subject') && failing.subject !== undefined) return Promise.reject(failing.subject);
    if (url.endsWith('/company') && failing.company !== undefined) return Promise.reject(failing.company);
    const match = /^\/api\/tickets\/(tk\d)$/.exec(url);
    if (match?.[1] !== undefined) return match[1] === failing.ticket ? Promise.reject(new Error('down')) : Promise.resolve(tickets[match[1]]);
    if (url.includes('/workflow-versions/')) return Promise.resolve({ transitions: [] });
    if (url.endsWith('/split')) return Promise.resolve({ id: 'new', number: 'IBU-9' });
    return Promise.resolve(undefined);
  });
  cache = createTicketCache(async (id: string) => (await api(`/api/tickets/${id}`)) as ReturnType<typeof ticket>, 60_000);
  Object.assign(globalThis, { useApi: () => api, useTicketCache: () => cache });
}

const splitDialog = (wrapper: ReturnType<typeof mountDetail>): HTMLDialogElement => wrapper.get('[data-part="confirm-split"]').element.closest('dialog') as HTMLDialogElement;

const admin: AgentMe = { ...me, memberships: [{ productId: 'p', role: 'PRODUCT_ADMIN' }] };
const mountDetail = (ticketId: string, agent: AgentMe = me) =>
  mount(TicketDetail, { props: { ticketId, me: agent, lookup, now: NOW, canGoPrevious: true, canGoNext: true, showBack: false }, attachTo: document.body });

// The neighbouring ticket is prefetched (the page does it), so opening it shows at once, without the loading state that would unmount the parts of the previous ticket by itself.
beforeEach(async () => {
  installApi();
  await cache.get('tk2');
});
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the open ticket when another one is opened in the same place (j, k, a swipe)', () => {
  it('forgets a split that was waiting for confirmation: it cannot be confirmed against the next ticket', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="split"]').trigger('click');
    expect(splitDialog(wrapper).open).toBe(true);

    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect(splitDialog(wrapper).open).toBe(false);

    await wrapper.get('[data-part="confirm-split"]').trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.url.endsWith('/split'))).toEqual([]);
    wrapper.unmount();
  });

  it('forgets a discard that was waiting for confirmation, with the reason that was chosen: it cannot be confirmed against the next ticket', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="discard"]').trigger('click');
    const dialog = wrapper.get('[data-part="confirm-discard"]').element.closest('dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    await wrapper.get('#discard-reason').setValue('SPAM');

    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect((wrapper.get('[data-part="confirm-discard"]').element.closest('dialog') as HTMLDialogElement).open).toBe(false);

    await wrapper.get('[data-part="discard"]').trigger('click');
    expect((wrapper.get('#discard-reason').element as HTMLSelectElement).value).toBe('');
    await wrapper.get('[data-part="confirm-discard"]').trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.url.endsWith('/discard'))).toEqual([]);
    wrapper.unmount();
  });

  it('asks for the split of the ticket it was opened for, and of no other', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="split"]').trigger('click');
    await wrapper.get('[data-part="confirm-split"]').trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.url.endsWith('/split'))).toEqual([{ url: '/api/tickets/tk1/messages/m1/split', method: 'POST' }]);
    wrapper.unmount();
  });

  it('does not carry the note that was being written to the next ticket', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('textarea').setValue('Una nota para el ticket anterior');
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('');
    wrapper.unmount();
  });

  it('closes the subject editor of the previous ticket, with its draft', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Un asunto a medio escribir');
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect(wrapper.find('input').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the subject being edited', () => {
  it('stays open with the draft and says why when the API refuses', async () => {
    failing = { subject: Object.assign(new Error('refused'), { statusCode: 403, data: { data: { code: 'SUBJECT_CHANGE_NOT_ALLOWED' } } }) };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Un asunto nuevo');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Un asunto nuevo');
    expect(wrapper.get('[data-part="subject-error"]').text()).toBe(es.errors.SUBJECT_CHANGE_NOT_ALLOWED);
    wrapper.unmount();
  });

  it('closes when the API accepts', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Un asunto nuevo');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(wrapper.find('input').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('linking the customer to a company', () => {
  const dialogEl = (wrapper: ReturnType<typeof mountDetail>) => wrapper.findAll('dialog').find((d) => d.text().includes('Empresa de Jane Customer'))!;

  it('is offered to the administrator of the product only', async () => {
    const plain = mountDetail('tk1');
    await flushPromises();
    expect(plain.find('[data-part="link-company"]').exists()).toBe(false);
    plain.unmount();
    const wrapper = mountDetail('tk1', admin);
    await flushPromises();
    expect(wrapper.find('[data-part="link-company"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('asks the product to take the customer out of the company, reads the ticket again and closes', async () => {
    const wrapper = mountDetail('tk1', admin);
    await flushPromises();
    await wrapper.get('[data-part="link-company"]').trigger('click');
    expect((dialogEl(wrapper).element as HTMLDialogElement).open).toBe(true);
    expect((dialogEl(wrapper).get('select').element as HTMLSelectElement).value).toBe('c1'); // Acme: where the customer is now
    await dialogEl(wrapper).get('select').setValue('');
    await dialogEl(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(calls.filter((call) => call.url.endsWith('/company'))).toEqual([{ url: '/api/products/p/contacts/ct1/company', method: 'PUT' }]);
    expect((dialogEl(wrapper).element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('stays open and says why when the API refuses', async () => {
    failing = { company: Object.assign(new Error('refused'), { statusCode: 403, data: { data: { code: 'CONTACT_ADMINISTRATION_NOT_ALLOWED' } } }) };
    const wrapper = mountDetail('tk1', admin);
    await flushPromises();
    await wrapper.get('[data-part="link-company"]').trigger('click');
    await dialogEl(wrapper).get('select').setValue('');
    await dialogEl(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect((dialogEl(wrapper).element as HTMLDialogElement).open).toBe(true);
    expect(dialogEl(wrapper).get('[data-part="error"]').text()).toBe(es.errors.CONTACT_ADMINISTRATION_NOT_ALLOWED);
    wrapper.unmount();
  });

  it('does not open with the reason of an earlier refusal that was about something else', async () => {
    failing = { subject: Object.assign(new Error('refused'), { statusCode: 403, data: { data: { code: 'SUBJECT_CHANGE_NOT_ALLOWED' } } }) };
    const wrapper = mountDetail('tk1', admin);
    await flushPromises();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Un asunto nuevo');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    await wrapper.get('[data-part="link-company"]').trigger('click');
    expect(dialogEl(wrapper).find('[data-part="error"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('closes when the agent moves to another ticket: its choice was for the customer of the one before', async () => {
    const wrapper = mountDetail('tk1', admin);
    await flushPromises();
    await wrapper.get('[data-part="link-company"]').trigger('click');
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect((dialogEl(wrapper).element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });
});

describe('a subject change that ends after the agent moved to another ticket', () => {
  it('does not close the editor of the new ticket when it went through, nor show its refusal there when it was refused', async () => {
    for (const outcome of ['accepted', 'refused'] as const) {
      installApi();
      await cache.get('tk2');
      let finish: () => void = () => undefined;
      holdSubject = new Promise<void>((resolve) => (finish = resolve));
      if (outcome === 'refused') failing = { subject: Object.assign(new Error('refused'), { statusCode: 403, data: { data: { code: 'SUBJECT_CHANGE_NOT_ALLOWED' } } }) };
      const wrapper = mountDetail('tk1');
      await flushPromises();
      await wrapper.get('[data-part="edit-subject"]').trigger('click');
      await wrapper.get('input').setValue('Asunto del primero');
      await wrapper.get('form').trigger('submit');
      await wrapper.setProps({ ticketId: 'tk2' });
      await flushPromises();
      await wrapper.get('[data-part="edit-subject"]').trigger('click');
      await wrapper.get('input').setValue('Asunto del segundo');
      finish();
      await flushPromises();
      expect(wrapper.find('input').exists(), outcome).toBe(true); // the editor in front of the agent is theirs, and stays open with its draft
      expect((wrapper.get('input').element as HTMLInputElement).value, outcome).toBe('Asunto del segundo');
      expect(wrapper.find('[data-part="subject-error"]').exists(), outcome).toBe(false);
      wrapper.unmount();
    }
  });
});

describe('a ticket whose fresh copy cannot be read', () => {
  it('shows the cached one with a note that it may be old', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('[data-part="stale"]').exists()).toBe(false);
    failing = { ticket: 'tk2' }; // tk2 is in the cache (prefetched in beforeEach); its fresh read fails
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect(wrapper.get('[data-part="stale"]').text()).toBe(es.inbox.stale);
    wrapper.unmount();
  });
});
