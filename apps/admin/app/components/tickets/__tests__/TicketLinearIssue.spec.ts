// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinearTicketIssueState } from '@tasuke/sdk';
import { toasts } from '../../../utils/toasts';
import TicketLinearIssue from '../TicketLinearIssue.vue';

/** A ticket's Linear issue in the ticket pane (ADR-0124 §2, §8): the issue, the one a move detached, and «Crear issue en Linear» while the ticket can have one. */
const TICKET = '00000000-0000-7000-8000-0000000000c1';
const OTHER = '00000000-0000-7000-8000-0000000000c2';
const ENG = { identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7' };
const INF = { identifier: 'INF-123', url: 'https://linear.app/acme/issue/INF-123' };

let api: ReturnType<typeof vi.fn>;
let state: LinearTicketIssueState;
let createAnswer: () => Promise<LinearTicketIssueState>;
let readAnswer: () => Promise<LinearTicketIssueState>;
let otherAnswer: () => Promise<LinearTicketIssueState>;

/** A promise the test settles when it wants, to put answers out of order. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
}

const refusal = (code: string, reason?: string) => Promise.reject(Object.assign(new Error('refused'), { data: { data: { code, ...(reason === undefined ? {} : { reason }) } } }));

beforeEach(() => {
  state = { linked: false, issue: null, previous: null, creatable: true };
  createAnswer = () => Promise.resolve({ linked: true, issue: ENG, previous: null, creatable: false });
  readAnswer = () => Promise.resolve(state);
  otherAnswer = () => Promise.resolve({ linked: false, issue: null, previous: null, creatable: true });
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (url === `/api/tickets/${OTHER}/linear-issue`) return otherAnswer();
    if (url !== `/api/tickets/${TICKET}/linear-issue`) return Promise.reject(new Error(`unexpected ${url}`));
    return options?.method === 'POST' ? createAnswer() : readAnswer();
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPane = (canCreate = true, revision = 'r1') => mount(TicketLinearIssue, { props: { ticketId: TICKET, canCreate, revision }, attachTo: document.body });
const reads = (ticketId: string) => api.mock.calls.filter(([url, options]) => url === `/api/tickets/${ticketId}/linear-issue` && (options as { method?: string } | undefined)?.method === undefined).length;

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

  // Review t9h: a move done in place reads the ticket again with another product and state; its detached issue must not stay shown as its own.
  it('reads the issue again when the ticket changes in place (a move, a new state)', async () => {
    state = { linked: true, issue: ENG, previous: null, creatable: false };
    const wrapper = mountPane();
    await flushPromises();
    expect(wrapper.find('[data-part="linear-issue"]').exists()).toBe(true);

    state = { linked: false, issue: null, previous: null, creatable: false }; // moved away: the link is detached
    await wrapper.setProps({ revision: 'r2' });
    await flushPromises();

    expect(reads(TICKET)).toBe(2);
    expect(wrapper.find('[data-part="ticket-linear"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps «Crear issue en Linear» of another ticket free while the first one is being created', async () => {
    const pending = deferred<LinearTicketIssueState>();
    createAnswer = () => pending.promise;
    const wrapper = mountPane();
    await flushPromises();
    await wrapper.get('[data-part="linear-create"]').trigger('click');
    expect(wrapper.get('[data-part="linear-create"]').attributes('aria-busy')).toBe('true');

    await wrapper.setProps({ ticketId: OTHER });
    await flushPromises();
    expect(wrapper.get('[data-part="linear-create"]').attributes('aria-busy')).toBeUndefined();

    pending.resolve({ linked: true, issue: ENG, previous: null, creatable: false });
    await flushPromises();
    expect(wrapper.find('[data-part="linear-issue"]').exists()).toBe(false); // the first ticket's answer is not this one's
    wrapper.unmount();
  });

  it('shows the answer of the ticket on screen when an earlier ticket\'s read answers late', async () => {
    const late = deferred<LinearTicketIssueState>();
    readAnswer = () => late.promise;
    const wrapper = mountPane();
    await wrapper.setProps({ ticketId: OTHER });
    await flushPromises();

    late.resolve({ linked: true, issue: ENG, previous: null, creatable: false });
    await flushPromises();
    expect(wrapper.find('[data-part="linear-issue"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="linear-create"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
