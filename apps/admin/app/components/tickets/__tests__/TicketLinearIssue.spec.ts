// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinearTicketIssueState } from '@tasuke/sdk';
import { toasts } from '../../../utils/toasts';
import TicketLinearIssue from '../TicketLinearIssue.vue';

/** A ticket's Linear issue in the ticket pane (ADR-0124 §2, §8): the issue, the one a move detached, and «Crear issue en Linear» while the ticket can have one. */
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const ENG = { identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7' };
const INF = { identifier: 'INF-123', url: 'https://linear.app/acme/issue/INF-123' };

let api: ReturnType<typeof vi.fn>;
let state: LinearTicketIssueState;
let createAnswer: () => Promise<LinearTicketIssueState>;

const refusal = (code: string, reason?: string) => Promise.reject(Object.assign(new Error('refused'), { data: { data: { code, ...(reason === undefined ? {} : { reason }) } } }));

beforeEach(() => {
  state = { linked: false, issue: null, previous: null, creatable: true };
  createAnswer = () => Promise.resolve({ linked: true, issue: ENG, previous: null, creatable: false });
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (url !== `/api/tickets/${TICKET}/linear-issue`) return Promise.reject(new Error(`unexpected ${url}`));
    return options?.method === 'POST' ? createAnswer() : Promise.resolve(state);
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPane = (canCreate = true) => mount(TicketLinearIssue, { props: { ticketId: TICKET, canCreate }, attachTo: document.body });

describe('TicketLinearIssue', () => {
  it('links the issue by its identifier to Linear, in a new tab', async () => {
    state = { linked: true, issue: ENG, previous: null, creatable: false };
    const wrapper = mountPane();
    await flushPromises();

    const link = wrapper.get('[data-part="linear-issue"] a');
    expect(link.text()).toContain('ENG-7');
    expect(link.attributes()).toMatchObject({ href: ENG.url, target: '_blank', rel: 'noopener noreferrer' });
    expect(wrapper.find('[data-part="linear-create"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the issue a move detached as the previous one, above the ticket\'s own', async () => {
    state = { linked: true, issue: ENG, previous: INF, creatable: false };
    const wrapper = mountPane();
    await flushPromises();

    const previous = wrapper.get('[data-part="linear-previous"]');
    expect(previous.findAll('span, a').map((part) => part.text()).join(' ')).toBe('Issue anterior: INF-123 (desvinculado)');
    expect(previous.get('a').attributes('href')).toBe(INF.url);
    const parts = wrapper.findAll('[data-part="linear-previous"], [data-part="linear-issue"]').map((part) => part.attributes('data-part'));
    expect(parts).toEqual(['linear-previous', 'linear-issue']);
    wrapper.unmount();
  });

  it('creates the issue with «Crear issue en Linear» and shows it, for an agent who works the ticket', async () => {
    const wrapper = mountPane();
    await flushPromises();

    await wrapper.get('[data-part="linear-create"]').trigger('click');
    await flushPromises();

    expect(api).toHaveBeenCalledWith(`/api/tickets/${TICKET}/linear-issue`, { method: 'POST' });
    expect(wrapper.get('[data-part="linear-issue"] a').text()).toContain('ENG-7');
    expect(wrapper.find('[data-part="linear-create"]').exists()).toBe(false);
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['success']);
    wrapper.unmount();
  });

  it.each([
    ['the product is not linked', () => refusal('LINEAR_PRODUCT_NOT_LINKED', 'NOT_LINKED'), 'no está vinculado'],
    ['the organization is not connected', () => refusal('LINEAR_NOT_CONNECTED'), 'no tiene Linear conectado'],
    ['an agent who only reads the ticket', () => refusal('LINEAR_ISSUE_NOT_ALLOWED'), 'Solo quien trabaja el ticket'],
  ])('says in words why no issue was created when %s', async (_label, answer, words) => {
    createAnswer = answer;
    const wrapper = mountPane();
    await flushPromises();

    await wrapper.get('[data-part="linear-create"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('[data-part="linear-error"]').text()).toContain(words);
    expect(wrapper.find('[data-part="linear-create"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('offers no action to a read-only viewer, and shows nothing for a ticket that cannot have an issue', async () => {
    const viewer = mountPane(false);
    await flushPromises();
    expect(viewer.find('[data-part="linear-create"]').exists()).toBe(false);
    viewer.unmount();

    state = { linked: false, issue: null, previous: null, creatable: false };
    const none = mountPane();
    await flushPromises();
    expect(none.find('[data-part="ticket-linear"]').exists()).toBe(false);
    none.unmount();
  });

  it('shows a read-only viewer the issue and the previous one all the same', async () => {
    state = { linked: true, issue: ENG, previous: INF, creatable: false };
    const wrapper = mountPane(false);
    await flushPromises();
    expect(wrapper.find('[data-part="linear-issue"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="linear-previous"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
