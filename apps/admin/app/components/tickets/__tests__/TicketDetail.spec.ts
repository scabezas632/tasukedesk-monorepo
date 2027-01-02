// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import type { AgentMe, BulletinLinkedProduct, WorkflowVersion } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createTicketCache } from '../../../utils/ticket-cache';
import { toasts } from '../../../utils/toasts';
import { createWorkflowVersions } from '../../../utils/workflow-versions';
import type { WorkflowVersions } from '../../../utils/workflow-versions';
import EscalationsPanel from '../../escalations/EscalationsPanel.vue';
import CommonReplyDialog from '../CommonReplyDialog.vue';
import TicketActions from '../TicketActions.vue';
import TicketDetail from '../TicketDetail.vue';
import TicketDock from '../TicketDock.vue';
import TicketWideDock from '../TicketWideDock.vue';
import TicketFields from '../TicketFields.vue';
import { createLookup } from '../../../utils/directory';
import { fieldOf, textOf, write } from './editor-helpers';
import { erasedTicket, NOW, lookup, stubWorkspace, ticket } from './fixtures';
import { bulletin as bulletinRead, summary as bulletinSummary } from '../../shirase/__tests__/bulletin-fixtures';
import { dependency } from '../../internal-requests/__tests__/fixtures';

stubWorkspace();

const me: AgentMe = { kind: 'AGENT', id: 'a1', displayName: 'Ada Agent', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['team1'], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' } };

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body?: unknown;
  readonly query?: unknown;
}

let calls: Call[];
/** What the fake API refuses: set by a test before it acts. */
let failing: { readonly subject?: Error; readonly ticket?: string; readonly company?: Error; readonly count?: Error; readonly topic?: Error; readonly note?: Error; readonly move?: Error; readonly split?: Error; readonly targets?: Error; readonly customFields?: Error; readonly bulletin?: Error };
/** The files the fake API hands back with an undone reply. */
let undoneFiles: unknown[] | undefined;
/** How many other open tickets the fake API says the customer has (ADR-0041). */
let otherOpen = 0;
/** Answers of the count the test holds back, in the order they are asked (to open the dialog twice before the first answer arrives). */
let heldCounts: Array<Promise<{ count: number }>> = [];
/** When set, the subject request waits for it (to refuse or accept after the agent has moved on). */
let holdSubject: Promise<void> | undefined;
let cache: ReturnType<typeof createTicketCache<ReturnType<typeof ticket>>>;
/** What changed on a ticket behind the agent's back: the fake API answers with it from the next read on. */
let changedOnServer: Record<string, Parameters<typeof ticket>[0]> = {};
/** ADR-0110: the requests of a ticket to other products, and where an INTERNAL ticket came from, as the fake API answers them. */
let dependencies: unknown[] = [];
let origin: unknown = null;
/** ADR-0127: who the tickets' replies go in copy to, as the API answers it (none by default). */
let participantsOnServer: unknown = { count: 0, participants: [] };
/** ADR-0141: what the fake API answers to a change of the copy (a view, or a refusal), and the copy changes it gives back with an undone reply. */
let participantsChange: unknown;
let undoneCopy: Record<string, unknown> | undefined;
let replyRefusal: Error | undefined;
/** ADR-0145 §8: the language the product writes to its customers in, or the failure of reading it. */
let customerLanguage: 'es' | 'en' | Error = 'es';
/** How many tickets of each product are linked to the bulletin `b1` (ADR-0173 §5). */
let linkedProducts: BulletinLinkedProduct[];
/** When set, the read of that language waits for it. */
let holdLanguage: Promise<void> | undefined;
/** When set, a change of status without the confirmation is refused for these open dependencies (ADR-0110 §3). */
let openOnServer: unknown[] | undefined;

const IMAGE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
const FILE = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e70';

/** A reply of the agent at the panel still in its undo window (its send time is far ahead of the clock of the thread). */
const scheduledReply = {
  id: 'm9', author: { type: 'AGENT' as const, id: 'a1' }, visibility: 'PUBLIC' as const, body: 'El texto de la respuesta deshecha', bodyFormat: 'PLAIN' as const, createdAt: '2026-10-08T11:30:00.000Z',
  reply: { status: 'SCHEDULED' as const, sendAt: '2099-01-01T00:00:00.000Z', sentAt: null, failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null }, attachments: [], email: null,
};

/** ADR-0118: the custom field catalog of product `p`: a required line of text on every topic. */
const fieldCatalog = { productId: 'p', maxActiveFields: 20, topicRules: [], fields: [{ id: 'f1', key: 'projectId', label: 'Obra', help: null, type: 'TEXT', fill: 'MANUAL', options: [], defaultRule: 'REQUIRED', visibleToCustomer: true, sharedWithIntegrations: false, condition: null, archived: false }] };

/** The BFF as the component sees it: two tickets, one workflow, and a split that is recorded. */
function installApi(): void {
  calls = [];
  failing = {};
  otherOpen = 0;
  heldCounts = [];
  holdSubject = undefined;
  undoneFiles = undefined;
  changedOnServer = {};
  dependencies = [];
  origin = null;
  openOnServer = undefined;
  participantsOnServer = { count: 0, participants: [] };
  participantsChange = undefined;
  undoneCopy = undefined;
  linkedProducts = [];
  replyRefusal = undefined;
  customerLanguage = 'es';
  holdLanguage = undefined;
  const tickets: Record<string, ReturnType<typeof ticket>> = { tk1: ticket({ id: 'tk1', number: 'IBU-1' }), tk2: ticket({ id: 'tk2', number: 'IBU-2' }), tk3: ticket({ id: 'tk3', number: 'IBU-3', escalationAccess: true }), tk5: ticket({ id: 'tk5', number: 'IBU-5', productAccess: true, assigneeId: 'a2' }), tk6: ticket({ id: 'tk6', number: 'IBU-6', assigneeAccess: true, assigneeId: 'a1' }), tk4: ticket({ id: 'tk4', number: 'IBU-4', contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: 'c1', addressBounce: { bouncedAt: '2026-10-07T15:00:00.000Z', code: 'UNKNOWN_RECIPIENT' } } }), tk7: ticket({ id: 'tk7', number: 'IBU-7', messages: [...ticket().messages, scheduledReply] }), tk8: ticket({ id: 'tk8', number: 'IBU-8', reviewAutomationRules: true }), tk9: ticket({ id: 'tk9', number: 'IBU-9', productAccess: true, statusCategory: 'CLOSED', tagIds: ['tg-churn'] }), tk0: ticket({ id: 'tk0', number: 'IBU-10', mailboxReadOnly: true }), tkLive: ticket({ id: 'tkLive', number: 'IBU-11' }), tkFollowed: ticket({ id: 'tkFollowed', number: 'IBU-20' }) };
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown; query?: unknown }) => {
    calls.push({ url, method: options?.method ?? 'GET', ...(options?.body === undefined ? {} : { body: options.body }), ...(options?.query === undefined ? {} : { query: options.query }) });
    if (url.endsWith('/customer-open-tickets')) {
      const held = heldCounts.shift();
      if (held !== undefined) return held;
      return failing.count === undefined ? Promise.resolve({ count: otherOpen }) : Promise.reject(failing.count);
    }
    if (url.endsWith('/subject') && holdSubject !== undefined) return holdSubject.then(() => (failing.subject === undefined ? undefined : Promise.reject(failing.subject)));
    if (url.endsWith('/subject') && failing.subject !== undefined) return Promise.reject(failing.subject);
    if (url.endsWith('/customer-company') && failing.company !== undefined) return Promise.reject(failing.company);
    if (url.endsWith('/topic') && failing.topic !== undefined) return Promise.reject(failing.topic);
    const match = /^\/api\/tickets\/(tk\d|tkLive|tkFollowed)$/.exec(url);
    if (match?.[1] !== undefined) return match[1] === failing.ticket ? Promise.reject(new Error('down')) : Promise.resolve({ ...tickets[match[1]], ...changedOnServer[match[1]] });
    if (url.endsWith('/transitions') && openOnServer !== undefined && (options?.body as { confirmOpenDependencies?: boolean }).confirmOpenDependencies !== true) {
      return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'TICKET_HAS_OPEN_DEPENDENCIES', openDependencies: openOnServer } } }));
    }
    if (url === '/api/bulletins') return Promise.resolve({ open: [bulletinSummary()], drafts: [], closedCount: 0 });
    if (url === '/api/bulletins/b1') return Promise.resolve(bulletinRead({ linkedProducts }));
    if (url.endsWith('/bulletin') && options?.method === 'PUT') {
      if (failing.bulletin !== undefined) return Promise.reject(failing.bulletin);
      const id = url.split('/')[3] ?? '';
      changedOnServer[id] = { ...changedOnServer[id], bulletinId: (options.body as { bulletinId: string | null }).bulletinId };
      return Promise.resolve(undefined);
    }
    if (url === '/api/products/p/custom-fields') return Promise.resolve(fieldCatalog);
    if (url === '/api/products/p/reply-settings') return (holdLanguage ?? Promise.resolve()).then(() => (customerLanguage instanceof Error ? Promise.reject(customerLanguage) : { customerLanguage }));
    if (/^\/api\/tickets\/\w+\/custom-fields$/.test(url) && failing.customFields !== undefined) return Promise.reject(failing.customFields);
    if (/^\/api\/tickets\/\w+\/custom-fields$/.test(url)) return Promise.resolve({ customFields: [] });
    if (url.endsWith('/participants') && options?.method === 'PATCH') return participantsChange instanceof Error ? Promise.reject(participantsChange) : Promise.resolve(participantsChange);
    if (url.endsWith('/participants')) return participantsOnServer instanceof Error ? Promise.reject(participantsOnServer) : Promise.resolve(participantsOnServer);
    if (url.endsWith('/dependencies')) return Promise.resolve({ items: dependencies });
    if (url.endsWith('/article-links')) return Promise.resolve({ items: [] }); // ADR-0170 §4: the product has no page for its academy
    if (url.endsWith('/dependency-origin')) return Promise.resolve({ origin });
    if (url === '/api/internal-request-targets') return Promise.resolve({ items: [] });
    if (url.includes('/workflow-versions/')) return Promise.resolve({ transitions: [] });
    if (url.endsWith('/split')) return failing.split === undefined ? Promise.resolve({ id: 'new', number: options?.body === undefined ? 'IBU-9' : 'AGE-13' }) : Promise.reject(failing.split);
    if (url.endsWith('/product-move')) return failing.move === undefined ? Promise.resolve({ fromTicketId: 'tk1', toTicketId: 'nt1', number: 'AGE-12' }) : Promise.reject(failing.move);
    // ADR-0095 section 2: the organization's destinations, the ticket's own product among them (the panel leaves it out).
    if (url === '/api/ticket-move-targets' && failing.targets !== undefined) return Promise.reject(failing.targets);
    if (url === '/api/ticket-move-targets') return Promise.resolve({ items: [{ id: 'p2', name: 'Agenda', topics: [{ id: 'tp2', name: 'Citas', parentTopicId: null, depth: 1 }] }, { id: 'p', name: 'Portal de obras', topics: [] }] });
    if (url.endsWith('/notes') && failing.note !== undefined) return Promise.reject(failing.note);
    if (url.endsWith('/cancel') && undoneFiles !== undefined) return Promise.resolve({ id: 'm9', body: `Mirá ![la captura](attachment:${IMAGE}) y [log.txt](attachment:${FILE})`, bodyFormat: 'MARKDOWN', attachments: undoneFiles });
    if (url.endsWith('/cancel')) return Promise.resolve({ id: 'm9', body: 'El texto de la respuesta **deshecha**', bodyFormat: 'MARKDOWN', ...undoneCopy });
    if (url === '/api/me/escalations') return Promise.resolve({ items: [], nextCursor: null });
    if (url.endsWith('/replies') && replyRefusal !== undefined) return Promise.reject(replyRefusal);
    if (url.endsWith('/replies')) return Promise.resolve({ messageId: 'm10', sendAt: '2099-01-01T00:00:00.000Z' });
    if (url.endsWith('/activity')) return Promise.resolve({ items: [{ id: 'e1', type: 'PRIORITY_CHANGED', occurredAt: '2026-10-08T09:30:00.000Z', actor: { type: 'AGENT', id: 'a2' }, from: 'NORMAL', to: 'HIGH' }], nextCursor: null });
    return Promise.resolve(undefined);
  });
  cache = createTicketCache(async (id: string) => (await api(`/api/tickets/${id}`)) as ReturnType<typeof ticket>, 60_000);
  Object.assign(globalThis, { useApi: () => api, $fetch: api, useTicketCache: () => cache });
}

const splitDialog = (wrapper: ReturnType<typeof mountDetail>): HTMLDialogElement => wrapper.get('[data-part="confirm-split"]').element.closest('dialog') as HTMLDialogElement;

const admin: AgentMe = { ...me, memberships: [{ productId: 'p', role: 'PRODUCT_ADMIN' }] };
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const mountDetail = (ticketId: string, agent: AgentMe = me, workflows?: WorkflowVersions, showBack = false) =>
  mount(TicketDetail, {
    props: { ticketId, me: agent, lookup, now: NOW, canGoPrevious: true, canGoNext: true, showBack, ...(workflows === undefined ? {} : { workflows }) },
    attachTo: document.body,
    global: { stubs: { NuxtLink } },
  });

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
    await wrapper.get('[data-part="more-actions"]').trigger('click');
    await wrapper.get('[data-part="discard"]').trigger('click');
    const dialog = wrapper.get('[data-part="confirm-discard"]').element.closest('dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    await wrapper.get('#discard-reason').setValue('SPAM');

    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect((wrapper.get('[data-part="confirm-discard"]').element.closest('dialog') as HTMLDialogElement).open).toBe(false);

    await wrapper.get('[data-part="more-actions"]').trigger('click');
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
    await wrapper.get('[data-part="open-note"]').trigger('click');
    await write(wrapper.get('[data-part="note-composer"]'), 'Una nota para el ticket anterior');
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect(wrapper.get('[data-part="note-composer"]').isVisible()).toBe(false); // the next ticket opens with no composer
    await wrapper.get('[data-part="open-note"]').trigger('click');
    expect(textOf(wrapper.get('[data-part="note-composer"]'))).toBe('');
    wrapper.unmount();
  });

  it('closes the subject editor of the previous ticket, with its draft', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Un asunto a medio escribir');
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect(wrapper.find('input:not([type="file"])').exists()).toBe(false); // the file pickers of the composers stay
    wrapper.unmount();
  });
});

// ADR-0127 §4: the participants are read with the detail, and shown in the header and in the reply composer.
describe('the people in copy of the ticket', () => {
  it('reads them with the detail and shows them under «Contacto» and between the title and the editor of the reply', async () => {
    participantsOnServer = { count: 1, participants: [{ address: 'bob@acme.example.com', contactId: 'ct2', displayName: 'Bob Stone' }] };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(calls.some((call) => call.url === '/api/tickets/tk1/participants' && call.method === 'GET')).toBe(true);
    expect(wrapper.get('[data-part="in-copy"]').text()).toContain('Bob Stone');
    expect(wrapper.get('[data-part="reply-recipients"] [data-part="reply-cc"]').text()).toBe('Bob Stone');
    expect(wrapper.get('[data-part="reply-recipients"] [data-part="reply-to"]').text()).toBe('Jane Customer');
  });

  it('shows no row and no recipients when the read fails: the ticket works without it', async () => {
    participantsOnServer = new Error('down');
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('[data-part="in-copy"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="reply-recipients"]').exists()).toBe(false);
  });
});

// ADR-0145 §8: from «Faltan campos obligatorios» to a reply that asks for them.
describe('asking the customer for the missing fields (ADR-0145 §8)', () => {
  const askButton = (wrapper: ReturnType<typeof mountDetail>) => wrapper.find('[data-part="ask-customer"]');
  const replyOf = (wrapper: ReturnType<typeof mountDetail>) => wrapper.get('[data-part="reply-composer"]');
  const linkMark = (wrapper: ReturnType<typeof mountDetail>) => replyOf(wrapper).find('[data-part="request-missing-fields"] input');
  const replies = () => calls.filter((call) => call.method === 'POST' && call.url.endsWith('/replies'));

  it('opens the reply with a text that names them, in the language of the product, and sends it with the mark', async () => {
    changedOnServer = { tk1: { source: 'EMAIL' } };
    customerLanguage = 'en';
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await askButton(wrapper).trigger('click');
    await flushPromises();
    expect(textOf(replyOf(wrapper))).toContain('Hi, to move forward with your request IBU-1 we need this information:');
    expect(textOf(replyOf(wrapper))).toContain('Obra');
    expect((linkMark(wrapper).element as HTMLInputElement).checked).toBe(true);
    await replyOf(wrapper).trigger('submit');
    await flushPromises();
    expect(replies()).toEqual([{ url: '/api/tickets/tk1/replies', method: 'POST', body: { body: expect.stringContaining('Obra'), requestMissingFields: true } }]);
    expect(linkMark(wrapper).exists()).toBe(false);
    wrapper.unmount();
  });

  it('writes in Spanish when the language of the product cannot be read', async () => {
    changedOnServer = { tk1: { source: 'EMAIL' } };
    customerLanguage = new Error('down');
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await askButton(wrapper).trigger('click');
    await flushPromises();
    expect(textOf(replyOf(wrapper))).toContain('Hola, para avanzar con tu consulta IBU-1 necesitamos estos datos:');
    wrapper.unmount();
  });

  it.each([
    ['did not arrive by e-mail', { source: 'WEB' as const }],
    ['is solved: its link would not open', { source: 'EMAIL' as const, statusCategory: 'SOLVED' as const }],
    ['is of a read-only mailbox', { source: 'EMAIL' as const, mailboxReadOnly: true as const }],
    ['is read by an agent outside the help desk', { source: 'EMAIL' as const, productAccess: true as const }],
  ])('is not offered on a ticket that %s', async (_, changes) => {
    changedOnServer = { tk1: changes };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('[data-part="missing-required"]').exists()).toBe(true);
    expect(askButton(wrapper).exists()).toBe(false);
    wrapper.unmount();
  });

  it('writes nothing on the ticket opened while the language was being read', async () => {
    changedOnServer = { tk1: { source: 'EMAIL' }, tk2: { source: 'EMAIL' } };
    let release = (): void => undefined;
    holdLanguage = new Promise((resolve) => (release = resolve));
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await askButton(wrapper).trigger('click');
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    release();
    await flushPromises();
    expect(wrapper.find('[data-part="open-reply"]').exists()).toBe(true); // the composer stays closed
    expect(textOf(replyOf(wrapper))).toBe('');
    expect(linkMark(wrapper).exists()).toBe(false);
    wrapper.unmount();
  });

  it('brings the mark back to the composer with an undone reply', async () => {
    changedOnServer = { tk7: { source: 'EMAIL' } };
    undoneCopy = { requestMissingFields: true };
    const wrapper = mountDetail('tk7');
    await flushPromises();
    await wrapper.get('[data-part="undo"]').trigger('click');
    await flushPromises();
    expect((linkMark(wrapper).element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });
});

// ADR-0141: the owner help desk changes the copy of an e-mail ticket from the row and from the reply composer.
describe('changing the people in copy (ADR-0141)', () => {
  const bob = { address: 'bob@acme.example.com', contactId: 'ct2', displayName: 'Bob Stone' };
  const carol = { address: 'carol@supplier.example.org' };
  const refusal = (code: string) => Object.assign(new Error('refused'), { statusCode: 422, data: { data: { code } } });
  const emailTicket = (id = 'tk1') => {
    changedOnServer = { [id]: { source: 'EMAIL' } };
    participantsOnServer = { count: 2, participants: [bob, carol] };
  };
  const patches = () => calls.filter((call) => call.method === 'PATCH');
  const replyOf = (wrapper: ReturnType<typeof mountDetail>) => wrapper.get('[data-part="reply-composer"]');

  it('adds people from the row at once and shows the list the API answers', async () => {
    emailTicket();
    participantsChange = { count: 3, participants: [bob, carol, { address: 'ana@acme.example.com', awaitingFirstReply: true }] };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="in-copy-add"]').trigger('click');
    await wrapper.get('[data-part="in-copy"] [data-part="copy-field"] input').setValue('Ana@Acme.example.com');
    await wrapper.get('[data-part="in-copy"] [data-part="copy-add"]').trigger('click');
    await flushPromises();
    expect(patches()).toEqual([{ url: '/api/tickets/tk1/participants', method: 'PATCH', body: { add: ['ana@acme.example.com'] } }]);
    expect(wrapper.findAll('[data-part="in-copy-person"]').map((person) => person.text())).toEqual([expect.stringContaining('Bob Stone'), expect.stringContaining('carol@'), expect.stringContaining('ana@acme.example.com')]);
    expect(wrapper.find('[data-part="in-copy"] [data-part="copy-field"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says in words, by its code, why the API refused an address, and keeps what was typed', async () => {
    emailTicket();
    participantsChange = refusal('PARTICIPANT_IS_SUPPORT_MAILBOX');
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="in-copy-add"]').trigger('click');
    await wrapper.get('[data-part="in-copy"] [data-part="copy-field"] input').setValue('soporte@acme.example.com');
    await wrapper.get('[data-part="in-copy"] [data-part="copy-add"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="in-copy"] [data-part="copy-field"] [data-part="error"]').text()).toBe(es.errors.PARTICIPANT_IS_SUPPORT_MAILBOX);
    expect((wrapper.get('[data-part="in-copy"] [data-part="copy-field"] input').element as HTMLInputElement).value).toBe('soporte@acme.example.com');
    wrapper.unmount();
  });

  it('takes someone out after the confirmation, and shows the list the API answers', async () => {
    emailTicket();
    participantsChange = { count: 1, participants: [bob] };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.findAll('[data-part="in-copy-remove"]')[1]?.trigger('click');
    expect(patches()).toEqual([]);
    wrapper.get('[data-part="in-copy-remove-confirm"]').element.closest('dialog')?.querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(patches()).toEqual([{ url: '/api/tickets/tk1/participants', method: 'PATCH', body: { remove: ['carol@supplier.example.org'] } }]);
    expect(wrapper.findAll('[data-part="in-copy-person"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('lets the composer edit the copy, sends only the changes with the reply, and clears them once it was scheduled', async () => {
    emailTicket();
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await flushPromises();
    await replyOf(wrapper).get('[data-part="reply-cc-field"] input').setValue('ana@acme.example.com');
    await replyOf(wrapper).get('[data-part="reply-cc-field"] [data-part="copy-add"]').trigger('click');
    await replyOf(wrapper).findAll('[data-part="reply-cc-remove"]')[1]?.trigger('click');
    await replyOf(wrapper).get('[data-part="include-conversation"] input').setValue(true);
    await write(replyOf(wrapper), 'Hola');
    await replyOf(wrapper).trigger('submit');
    await flushPromises();
    expect(calls.filter((call) => call.method === 'POST' && call.url.endsWith('/replies'))).toEqual([
      { url: '/api/tickets/tk1/replies', method: 'POST', body: { body: 'Hola', cc: { add: ['ana@acme.example.com'], remove: ['carol@supplier.example.org'] }, includeConversation: true } },
    ]);
    expect(patches()).toEqual([]); // nothing changes in the ticket until the reply is delivered
    expect(replyOf(wrapper).findAll('[data-part="reply-cc-person"]')).toHaveLength(2);
    expect(replyOf(wrapper).find('[data-part="include-conversation"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the copy of the composer read-only for a reader who sees only the count, and for a ticket that did not arrive by e-mail', async () => {
    changedOnServer = { tk1: { source: 'EMAIL' } };
    participantsOnServer = { count: 2 };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('[data-part="reply-cc-field"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="in-copy-add"]').exists()).toBe(false);
    wrapper.unmount();
    participantsOnServer = { count: 1, participants: [bob] };
    changedOnServer = {};
    const web = mountDetail('tk2');
    await flushPromises();
    expect(web.find('[data-part="reply-cc-field"]').exists()).toBe(false);
    expect(web.find('[data-part="in-copy-add"]').exists()).toBe(false);
    web.unmount();
  });

  it('brings the copy changes and the conversation mark back to the composer with an undone reply', async () => {
    changedOnServer = { tk7: { source: 'EMAIL' } };
    participantsOnServer = { count: 2, participants: [bob, carol] };
    undoneCopy = { cc: { add: ['ana@acme.example.com'], remove: ['carol@supplier.example.org'] }, includeConversation: true };
    const wrapper = mountDetail('tk7');
    await flushPromises();
    await wrapper.get('[data-part="undo"]').trigger('click');
    await flushPromises();
    expect(replyOf(wrapper).findAll('[data-part="reply-cc-person"]').map((person) => person.text())).toEqual([expect.stringContaining('Bob Stone'), expect.stringContaining('ana@acme.example.com')]);
    expect((replyOf(wrapper).get('[data-part="include-conversation"] input').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it('says why the API refused a reply that carries an address it does not accept', async () => {
    emailTicket();
    replyRefusal = refusal('PARTICIPANT_IS_CONTACT');
    toasts.value = [];
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await flushPromises();
    await replyOf(wrapper).get('[data-part="reply-cc-field"] input').setValue('jane@acme.example.com');
    await replyOf(wrapper).get('[data-part="reply-cc-field"] [data-part="copy-add"]').trigger('click');
    await write(replyOf(wrapper), 'Hola');
    await replyOf(wrapper).trigger('submit');
    await flushPromises();
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: es.errors.PARTICIPANT_IS_CONTACT });
    expect(replyOf(wrapper).findAll('[data-part="reply-cc-person"]')).toHaveLength(3); // the edits stay for the agent to fix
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
    expect(wrapper.find('input:not([type="file"])').exists()).toBe(false); // the file pickers of the composers stay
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
    expect(calls.filter((call) => call.url.endsWith('/customer-company'))).toEqual([{ url: '/api/tickets/tk1/customer-company', method: 'PUT', body: { companyId: null } }]);
    expect((dialogEl(wrapper).element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  // ADR-0041: the dialog reads how many other open tickets the customer has when it opens, and asks only when there are some.
  describe('the other open tickets of the customer', () => {
    const open = async (agent: AgentMe = admin) => {
      const wrapper = mountDetail('tk1', agent);
      await flushPromises();
      await wrapper.get('[data-part="link-company"]').trigger('click');
      await flushPromises();
      return wrapper;
    };

    it('reads the count of the ticket on screen when the dialog opens, and not before', async () => {
      const wrapper = mountDetail('tk1', admin);
      await flushPromises();
      expect(calls.filter((call) => call.url.endsWith('/customer-open-tickets'))).toEqual([]);
      await wrapper.get('[data-part="link-company"]').trigger('click');
      await flushPromises();
      expect(calls.filter((call) => call.url.endsWith('/customer-open-tickets'))).toEqual([{ url: '/api/tickets/tk1/customer-open-tickets', method: 'GET' }]);
      wrapper.unmount();
    });

    it('asks nothing when there are none: the link goes without the flag', async () => {
      const wrapper = await open();
      await dialogEl(wrapper).get('select').setValue('c2');
      expect(dialogEl(wrapper).find('input[type="checkbox"]').exists()).toBe(false);
      await dialogEl(wrapper).get('form').trigger('submit');
      await flushPromises();
      expect(calls.filter((call) => call.url.endsWith('/customer-company')).map((call) => call.body)).toEqual([{ companyId: 'c2' }]);
      wrapper.unmount();
    });

    it('says how many there are and links them too only when the box is ticked', async () => {
      otherOpen = 3;
      const wrapper = await open();
      await dialogEl(wrapper).get('select').setValue('c2');
      expect(dialogEl(wrapper).get('[data-part="other-open"]').text()).toBe('Jane Customer tiene 3 tickets abiertos más.');
      await dialogEl(wrapper).get('input[type="checkbox"]').setValue(true);
      await dialogEl(wrapper).get('form').trigger('submit');
      await flushPromises();
      expect(calls.filter((call) => call.url.endsWith('/customer-company')).map((call) => call.body)).toEqual([{ companyId: 'c2', includeOtherOpenTickets: true }]);
      expect((dialogEl(wrapper).element as HTMLDialogElement).open).toBe(false);
      wrapper.unmount();
    });

    it('links only this ticket when the box is left alone', async () => {
      otherOpen = 3;
      const wrapper = await open();
      await dialogEl(wrapper).get('select').setValue('c2');
      await dialogEl(wrapper).get('form').trigger('submit');
      await flushPromises();
      expect(calls.filter((call) => call.url.endsWith('/customer-company')).map((call) => call.body)).toEqual([{ companyId: 'c2' }]);
      wrapper.unmount();
    });

    it('says it could not check when the count fails, and still lets the admin link this ticket', async () => {
      failing = { count: new Error('down') };
      const wrapper = await open();
      await dialogEl(wrapper).get('select').setValue('c2');
      expect(dialogEl(wrapper).get('[data-part="other-open-failed"]').text()).toBe(es.tickets.company.countFailed);
      await dialogEl(wrapper).get('form').trigger('submit');
      await flushPromises();
      expect(calls.filter((call) => call.url.endsWith('/customer-company')).map((call) => call.body)).toEqual([{ companyId: 'c2' }]);
      wrapper.unmount();
    });

    it('keeps the count of the latest opening when an earlier one answers late', async () => {
      let releaseFirst: (value: { count: number }) => void = () => undefined;
      heldCounts = [new Promise<{ count: number }>((resolve) => (releaseFirst = resolve))];
      otherOpen = 2; // the second opening is answered at once
      const wrapper = mountDetail('tk1', admin);
      await flushPromises();
      await wrapper.get('[data-part="link-company"]').trigger('click');
      await dialogEl(wrapper).get('[data-part="cancel"]').trigger('click');
      await wrapper.get('[data-part="link-company"]').trigger('click');
      await flushPromises();
      await dialogEl(wrapper).get('select').setValue('c2');
      expect(dialogEl(wrapper).get('[data-part="other-open"]').text()).toBe('Jane Customer tiene 2 tickets abiertos más.');
      releaseFirst({ count: 9 }); // the first opening answers after the second
      await flushPromises();
      expect(dialogEl(wrapper).get('[data-part="other-open"]').text()).toBe('Jane Customer tiene 2 tickets abiertos más.');
      wrapper.unmount();
    });

    it('does not show the count of the ticket before when the agent moves on and opens the dialog again', async () => {
      otherOpen = 3;
      const wrapper = await open();
      await wrapper.setProps({ ticketId: 'tk2' });
      await flushPromises();
      otherOpen = 0;
      await wrapper.get('[data-part="link-company"]').trigger('click');
      await flushPromises();
      await dialogEl(wrapper).get('select').setValue('c2');
      expect(dialogEl(wrapper).find('[data-part="other-open"]').exists()).toBe(false);
      wrapper.unmount();
    });
  });

  it('stays open and says why when the API refuses', async () => {
    failing = { company: Object.assign(new Error('refused'), { statusCode: 403, data: { data: { code: 'CUSTOMER_COMPANY_LINK_NOT_ALLOWED' } } }) };
    const wrapper = mountDetail('tk1', admin);
    await flushPromises();
    await wrapper.get('[data-part="link-company"]').trigger('click');
    await dialogEl(wrapper).get('select').setValue('');
    await dialogEl(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect((dialogEl(wrapper).element as HTMLDialogElement).open).toBe(true);
    expect(dialogEl(wrapper).get('[data-part="error"]').text()).toBe(es.errors.CUSTOMER_COMPANY_LINK_NOT_ALLOWED);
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

// ADR-0091 §2: the tags change from the header, also on a ticket read through the product, in one request with the tags to add and to remove.
describe('changing the tags of the ticket', () => {
  it('takes a tag away from its chip with one request', async () => {
    const wrapper = mountDetail('tk9');
    await flushPromises();
    await wrapper.get('[data-part="remove-tag"]').trigger('click');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk9/tags', method: 'POST', body: { add: [], remove: ['tg-churn'] } });
    wrapper.unmount();
  });

  it('adds the chosen tags from the dialog and closes it', async () => {
    const wrapper = mountDetail('tk9');
    await flushPromises();
    await wrapper.get('[data-part="edit-tags"]').trigger('click');
    const dialog = wrapper.findAll('dialog').find((d) => d.text().includes(es.tags.ticket.title))!;
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    const vip = dialog.findAll('.check').find((row) => row.text() === 'VIP')!;
    await vip.get('input').setValue(true);
    await dialog.get('[data-part="submit"]').trigger('click');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk9/tags', method: 'POST', body: { add: ['tg-vip'], remove: [] } });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0042: the owner team changes the topic of a ticket with cascading selectors.
describe('changing the topic of the ticket', () => {
  const topicDialog = (wrapper: ReturnType<typeof mountDetail>) => wrapper.findAll('dialog').find((d) => d.text().includes(es.tickets.topic.title))!;

  it('opens the choice from the header, sends the most specific topic and closes', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="change-topic"]').trigger('click');
    const dialog = topicDialog(wrapper);
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    const [, level2] = dialog.findAll('select');
    await level2!.setValue('t2');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk1/topic', method: 'PUT', body: { topicId: 't2' } });
    expect((dialog.element as HTMLDialogElement).open).toBe(false);
  });

  it('stays open and says why when the API refuses, keeping the choice', async () => {
    failing = { topic: Object.assign(new Error('refused'), { data: { code: 'TOPIC_NOT_AVAILABLE' } }) };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="change-topic"]').trigger('click');
    const dialog = topicDialog(wrapper);
    await dialog.findAll('select')[1]!.setValue('t2');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect((dialog.element as HTMLDialogElement).open).toBe(true);
    expect(dialog.get('[data-part="error"]').text()).toBe(es.errors.TOPIC_NOT_AVAILABLE);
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

// T7: each fact of the ticket once, in the header, changed in place; the actions in the top bar; nothing between the header and the conversation.
describe('the layout of the open ticket', () => {
  it('changes the topic, the priority, the assignee and the status in the header, each once', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    const head = wrapper.get('header.head');
    for (const id of ['#ticket-priority', '#ticket-assignee']) expect(head.findAll(id)).toHaveLength(1);
    expect(head.findAll('[data-part="change-topic"]')).toHaveLength(1);
    expect(head.find('[data-part="team"]').exists()).toBe(true);
    expect(wrapper.findAll('#ticket-assignee')).toHaveLength(1);
    expect(wrapper.find('[data-part="assignee"]').exists()).toBe(false); // the select says who has it: no second line says it again
    wrapper.unmount();
  });

  it('puts «Derivar» and «Más acciones» in the top bar, and leaves no band of actions under the header', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    const bar = wrapper.get('.detail__bar');
    expect(bar.find('[data-part="escalate"]').exists()).toBe(true);
    expect(bar.get('[data-part="more-actions"]').attributes('aria-label')).toBe(es.tickets.actions.more);
    expect(wrapper.find('section.actions').exists()).toBe(false);
    expect(wrapper.get('header.head').element.nextElementSibling?.matches('.detail__bar, section.actions') ?? false).toBe(false); // the header may close its column
    wrapper.unmount();
  });

  it('keeps the way back and the arrows in the bar beside the actions', async () => {
    const wrapper = mountDetail('tk1', me, undefined, true);
    await flushPromises();
    const bar = wrapper.get('.detail__bar');
    for (const part of ['back', 'previous', 'next', 'escalate', 'more-actions']) expect(bar.find(`[data-part="${part}"]`).exists()).toBe(true);
    wrapper.unmount();
  });

  it('gives what sits under the pinned bar its real height, read again whenever the bar grows or shrinks (a note under «Derivar», a second row)', async () => {
    const observed: Array<{ callback: ResizeObserverCallback; targets: Element[]; disconnected: boolean }> = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        private readonly entry: (typeof observed)[number];
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback, targets: [], disconnected: false };
          observed.push(this.entry);
        }
        observe(target: Element): void {
          this.entry.targets.push(target);
        }
        unobserve(): void {}
        disconnect(): void {
          this.entry.disconnected = true;
        }
      },
    );
    try {
      const wrapper = mountDetail('tk1');
      await flushPromises();
      const bar = wrapper.get('.detail__bar').element as HTMLElement;
      const detail = wrapper.get('section.detail').element as HTMLElement;
      const observer = observed.find((entry) => entry.targets.includes(bar));
      expect(observer).toBeDefined();
      const resizeTo = async (height: number): Promise<void> => {
        bar.getBoundingClientRect = () => ({ left: 0, right: 460, top: 0, bottom: height, width: 460, height, x: 0, y: 0, toJSON: () => ({}) });
        observer?.callback([], observer as unknown as ResizeObserver);
        await flushPromises();
      };

      await resizeTo(53);
      expect(detail.style.getPropertyValue('--detail-bar-height')).toBe('53px');
      await resizeTo(78);
      expect(detail.style.getPropertyValue('--detail-bar-height')).toBe('78px');

      wrapper.unmount();
      expect(observer?.disconnected).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('«Derivar» from the actions of the ticket (ADR-0055 §1)', () => {
  it('opens the escalate dialog of the escalations panel', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    await wrapper.get('[data-part="escalate"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog[open]').text()).toContain(es.escalations.dialog.escalate.title);
    wrapper.unmount();
  });
});

describe('«Vincular a una derivación abierta» from the actions of the ticket (ADR-0066 §7)', () => {
  it('opens the link dialog of the escalations panel on a ticket without escalations, whose panel stays hidden', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('[data-part="escalations"]').exists()).toBe(false);
    await wrapper.get('.detail__bar [data-part="more-actions"]').trigger('click');
    await wrapper.get('.detail__bar [data-part="menu-panel"] [data-part="link-escalation"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('dialog[open]').text()).toContain(es.escalations.link.title);
    expect(wrapper.get('dialog[open] [data-part="no-candidates"]').text()).toBe(es.escalations.link.none);
    expect(calls.some((call) => call.url === '/api/me/escalations')).toBe(true);
    wrapper.unmount();
  });
});

describe('what the ticket says under its header', () => {
  it('says a ticket gets no survey as a plain fact, and a read-only mailbox as a warning', async () => {
    const wrapper = mountDetail('tk0');
    await flushPromises();
    expect(wrapper.get('[data-part="read-only"]').classes()).toContain('notice--warning');
    wrapper.unmount();
    changedOnServer = { tk1: { satisfactionSurveySuppressed: true } };
    const suppressed = mountDetail('tk1');
    await flushPromises();
    const fact = suppressed.get('[data-part="survey-suppressed"]');
    expect(fact.classes()).toContain('notice--fact');
    expect(fact.text()).toBe(es.tickets.surveySuppressed);
    suppressed.unmount();
  });

  // ADR-0191 §4: an empty conversation would read as a failure, so the ticket says what happened, and offers no change the API would refuse.
  it('says when the personal data of a ticket was erased, in its notice and in each message, and offers nothing on it', async () => {
    changedOnServer = { tk1: { ...erasedTicket(), id: 'tk1', number: 'IBU-1' } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    const notice = wrapper.get('[data-part="erased"]');
    expect(notice.classes()).toContain('notice--fact');
    expect(notice.text()).toContain('7 oct 2026');
    const thread = wrapper.get('[data-part="activity"]');
    expect(thread.text()).not.toContain('Erased person');
    expect(thread.text()).toContain('Persona eliminada');
    expect(thread.findAll('[data-part="body"]').map((body) => body.text())).toEqual(['Texto eliminado', 'Texto eliminado', 'Texto eliminado']);
    expect(wrapper.find('[data-part="compose-foot"]').exists()).toBe(false);
    expect(wrapper.find('a[href*="00000000-0000-7000-8000-000000000000"]').exists()).toBe(false);
    wrapper.unmount();
  });

  // ADR-0191 §5: the API sends no message and nobody as the customer, and the ticket says why.
  it('says that the data of a ticket are frozen, shows nothing of its person and offers nothing on it', async () => {
    const withheld = { messages: [], erasedAt: undefined, contentWithheld: true as const, frozenAt: '2026-10-07T15:00:00.000Z', statusCategory: 'OPEN' as const };
    changedOnServer = { tk1: { ...erasedTicket(withheld), contact: { contactId: '00000000-0000-7000-8000-000000000000', displayName: 'Frozen data', companyId: null }, id: 'tk1', number: 'IBU-1' } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    const notice = wrapper.get('[data-part="frozen"]');
    expect(notice.classes()).toContain('notice--fact');
    expect(notice.text()).toContain('7 oct 2026');
    expect(wrapper.get('[data-part="withheld"]').text()).toBe(es.tickets.frozen.conversation);
    expect(wrapper.text()).toContain('Persona no visible');
    expect(wrapper.text()).not.toContain('Frozen data');
    expect(wrapper.find('[data-part="missing-required"]').exists()).toBe(false); // the values are withheld, not missing
    expect(wrapper.find('[data-part="compose-foot"]').exists()).toBe(false);
    expect(wrapper.find('a[href*="00000000-0000-7000-8000-000000000000"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the privacy officer the ticket whole, and that nobody changes it', async () => {
    changedOnServer = { tk1: { frozenAt: '2026-10-07T15:00:00.000Z' } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.get('[data-part="frozen"]').text()).toContain('responsable de privacidad');
    expect(wrapper.find('[data-part="withheld"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="activity"] [data-part="body"]').length).toBeGreaterThan(0);
    expect(wrapper.find('[data-part="compose-foot"]').exists()).toBe(false);
    wrapper.unmount();
  });

  // ADR-0118 §10: «Contexto», read-only, in the side column; a ticket without it shows nothing.
  it('shows the system context of a widget ticket in the side column, and nothing for a ticket without it', async () => {
    const plain = mountDetail('tk1');
    await flushPromises();
    expect(plain.find('[data-part="system-context"]').exists()).toBe(false);
    plain.unmount();
    changedOnServer = { tk1: { systemContext: { sourcePage: { url: 'https://app.example.com/obras', title: null }, browser: 'Chrome 131', os: 'Windows', viewport: null, language: null, widgetVersion: null } } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    const section = wrapper.get('.detail__side [data-part="system-context"]');
    expect(section.get('h3').text()).toBe(es.tickets.detail.systemContext.title);
    expect(section.get('a').attributes('href')).toBe('https://app.example.com/obras');
    wrapper.unmount();
  });
});

// ADR-0118 §6, §10: «Campos», by the labels of the product's catalog, in the side column; edited by the agents who change the topic.
describe('the custom fields of the ticket', () => {
  it('names the values by the catalog, warns of a missing required field and saves a change through the BFF', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    const section = wrapper.get('.detail__side [data-part="custom-fields"]');
    expect(section.get('h3').text()).toBe(es.tickets.customFields.title);
    expect(section.get('[data-part="missing-required"]').text()).toContain('«Obra»');
    await section.get('[data-part="edit-custom-fields"]').trigger('click');
    await section.get('[data-key="projectId"] input').setValue('Las Condes');
    await section.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk1/custom-fields', method: 'PUT', body: { values: { projectId: 'Las Condes' } } });
    wrapper.unmount();
  });

  it('says a refusal of the API beside the field it names', async () => {
    failing = { customFields: Object.assign(new Error('refused'), { data: { data: { code: 'CUSTOM_FIELD_INVALID', customFieldErrors: [{ key: 'projectId', reason: 'TOO_LONG' }] } } }) };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    const section = wrapper.get('[data-part="custom-fields"]');
    await section.get('[data-part="edit-custom-fields"]').trigger('click');
    await section.get('[data-key="projectId"] input').setValue('Las Condes');
    await section.get('[data-part="custom-fields-form"]').trigger('submit');
    await flushPromises();
    expect(section.get('[data-key="projectId"]').text()).toContain(es.tickets.customFields.reasons.TOO_LONG);
    expect(section.get('[data-part="custom-fields-error"]').text()).toBe(es.errors.CUSTOM_FIELD_INVALID);
    wrapper.unmount();
  });

  it('offers no edit to an agent who cannot change the ticket', async () => {
    const wrapper = mountDetail('tk9');
    await flushPromises();
    expect(wrapper.get('[data-part="custom-fields"]').find('[data-part="edit-custom-fields"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the automation change limit flag (ADR-0085 §4)', () => {
  it('warns every agent, and links the product administrator to the automation rules of the ticket\'s product (ADR-0074 §2)', async () => {
    const wrapper = mountDetail('tk8', admin);
    await flushPromises();
    const banner = wrapper.get('[data-part="review-automation-rules"]');
    expect(banner.classes()).toContain('notice--warning');
    expect(banner.text()).toContain(es.tickets.reviewAutomationRules);
    const link = banner.get('a');
    expect(link.attributes('href')).toBe('/product/automations?product=p');
    expect(link.text()).toBe(es.tickets.reviewAutomationRulesLink);
    wrapper.unmount();
  });

  it('shows the warning without the link to an agent who cannot administer the product', async () => {
    const wrapper = mountDetail('tk8');
    await flushPromises();
    const banner = wrapper.get('[data-part="review-automation-rules"]');
    expect(banner.text()).toContain(es.tickets.reviewAutomationRules);
    expect(banner.find('a').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('a ticket seen through an escalation of the agent\'s team (ADR-0055 §6)', () => {
  it('says so, offers the topic, the priority and the assignee (ADR-0063 §1), and no reply, no note, no move and no other edit', async () => {
    const wrapper = mountDetail('tk3', { ...me, teamIds: ['tech'] });
    await flushPromises();
    expect(wrapper.get('[data-part="escalation-access"]').text()).toBe(es.escalations.panel.readOnly);
    expect(wrapper.get('[data-part="escalation-access"]').classes()).toContain('notice--fact');
    expect(wrapper.find('#ticket-priority').exists()).toBe(true);
    expect(wrapper.find('#ticket-assignee').exists()).toBe(true);
    expect(wrapper.find('[data-part="change-topic"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="rich-text-field"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="open-reply"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="open-note"]').exists()).toBe(false);
    expect(wrapper.find('#ticket-status').exists()).toBe(false);
    expect(wrapper.find('[data-part="edit-subject"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="split"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="escalate"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="link-escalation"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0058 §3: «Esperar respuesta del cliente» is offered while the ticket has open escalations, as its panel last counted them, and travels with the reply.
describe('the reply that waits for the customer', () => {
  /** What the escalations panel says it counted, as it says it after each read. */
  const openCount = (wrapper: ReturnType<typeof mountDetail>, count: number): void => (wrapper.findComponent(EscalationsPanel).vm as unknown as { $emit: (event: 'open-count', value: number) => void }).$emit('open-count', count);

  it('offers the mark only while escalations are open, and sends it with the reply', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('[data-part="await-customer-reply"]').exists()).toBe(false);
    openCount(wrapper, 1);
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await wrapper.get('[data-part="await-customer-reply"] input').setValue(true);
    await write(wrapper.get('[data-part="reply-composer"]'), '¿Nos envías una captura?');
    await wrapper.get('[data-part="reply-composer"]').trigger('submit');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk1/replies', method: 'POST', body: { body: '¿Nos envías una captura?', awaitCustomerReply: true } });
    openCount(wrapper, 0);
    await flushPromises();
    expect(wrapper.find('[data-part="await-customer-reply"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0076 §5: a common reply sent from the ticket puts a held reply in its conversation once the fan-out prepared it, which can take a while.
describe('a common reply sent from the ticket', () => {
  it('reads the ticket again while the common reply is being prepared, and stops once it is not', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const statuses = ['PREPARING', 'PREPARING', 'RELEASED'];
    type Api = (url: string, options?: { method?: string; body?: unknown }) => Promise<unknown>;
    const fake = (globalThis as unknown as { useApi: () => Mock<Api> }).useApi();
    const base = fake.getMockImplementation()!;
    fake.mockImplementation((url: string, options?: { method?: string; body?: unknown }) => {
      if (url === '/api/common-replies/cr1') {
        calls.push({ url, method: 'GET' });
        const status = statuses.length > 1 ? statuses.shift() : statuses[0];
        return Promise.resolve({ id: 'cr1', status, sendAt: status === 'RELEASED' ? '2099-01-01T00:00:00.000Z' : null, tickets: [] });
      }
      return base(url, options);
    });
    // Other tests leave instances of their tickets mounted, whose polls would read them too: tkFollowed is open only here.
    const wrapper = mountDetail('tkFollowed');
    await flushPromises();
    (wrapper.findComponent(TicketActions).vm as unknown as { $emit: (event: 'reply-related') => void }).$emit('reply-related');
    await flushPromises();
    (wrapper.findComponent(CommonReplyDialog).vm as unknown as { $emit: (event: 'sent', id: string) => void }).$emit('sent', 'cr1');
    await flushPromises();
    const ticketReads = (): number => calls.filter((call) => call.url === '/api/tickets/tkFollowed' && call.method === 'GET').length;
    const afterSend = ticketReads();
    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();
    expect(ticketReads()).toBe(afterSend + 1);
    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();
    expect(ticketReads()).toBe(afterSend + 2);
    await vi.advanceTimersByTimeAsync(2000);
    await flushPromises();
    const released = ticketReads();
    expect(released).toBe(afterSend + 3);
    await vi.advanceTimersByTimeAsync(6000);
    await flushPromises();
    expect(ticketReads()).toBe(released);
    wrapper.unmount();
    vi.useRealTimers();
  });
});

// A message that arrives while the ticket is open shows up without a reload: the open ticket is read again every 10 s while the tab is visible.
describe('the open ticket kept up to date', () => {
  const setVisibility = (state: 'visible' | 'hidden'): void => {
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  };
  // Other tests leave instances of their tickets mounted, whose polls would read them too: tkLive is open only here.
  const ticketReads = (): number => calls.filter((call) => call.url === '/api/tickets/tkLive' && call.method === 'GET').length;
  afterEach(() => {
    setVisibility('visible');
    vi.useRealTimers();
  });

  it('reads the ticket again every 10 s, shows what came in, and keeps the reply being written', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const wrapper = mountDetail('tkLive');
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await write(wrapper.get('[data-part="reply-composer"]'), 'Estoy escribiendo');
    const opened = ticketReads();
    await vi.advanceTimersByTimeAsync(8_000);
    expect(ticketReads()).toBe(opened);
    changedOnServer = { tkLive: { subject: 'Nuevo mensaje del cliente' } };
    await vi.advanceTimersByTimeAsync(2_000);
    await flushPromises();
    expect(ticketReads()).toBe(opened + 1);
    expect(wrapper.text()).toContain('Nuevo mensaje del cliente');
    expect(textOf(wrapper.get('[data-part="reply-composer"]'))).toContain('Estoy escribiendo');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ticketReads()).toBe(opened + 2);
    wrapper.unmount();
  });

  it('keeps reading every 10 s when a read fails, instead of trying again on every tick', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const wrapper = mountDetail('tkLive');
    await flushPromises();
    const opened = ticketReads();
    failing = { ticket: 'tkLive' };
    await vi.advanceTimersByTimeAsync(10_000);
    await flushPromises();
    expect(ticketReads()).toBe(opened + 1);
    await vi.advanceTimersByTimeAsync(8_000);
    await flushPromises();
    expect(ticketReads()).toBe(opened + 1);
    await vi.advanceTimersByTimeAsync(2_000);
    await flushPromises();
    expect(ticketReads()).toBe(opened + 2);
    expect(wrapper.text()).toContain('IBU-11');
    wrapper.unmount();
  });

  it('reads nothing while the tab is hidden, and catches up at once when it is shown again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const wrapper = mountDetail('tkLive');
    await flushPromises();
    const opened = ticketReads();
    setVisibility('hidden');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ticketReads()).toBe(opened);
    setVisibility('visible');
    await flushPromises();
    expect(ticketReads()).toBe(opened + 1);
    wrapper.unmount();
  });
});

// ADR-0061 §8: the ticket and its composer say that an earlier e-mail to the contact bounced (reason and date, never the address), and the reply is still sent.
describe('a ticket whose contact has a bounced address', () => {
  it('warns on the ticket and in the reply composer, and still sends the reply', async () => {
    const wrapper = mountDetail('tk4');
    await flushPromises();
    expect(wrapper.findAll('[data-part="address-bounced"]').filter((warning) => warning.isVisible())).toHaveLength(1); // the ticket's; the composer's shows when it opens
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    const warnings = wrapper.findAll('[data-part="address-bounced"]');
    expect(warnings).toHaveLength(2);
    for (const warning of warnings) expect(warning.text()).toMatch(/^Un correo anterior a este contacto rebotó \(la dirección del cliente no existe, .*2026\)/);
    expect(wrapper.text()).not.toContain('@');
    await write(wrapper.get('[data-part="reply-composer"]'), 'Hola Jane');
    await wrapper.get('[data-part="reply-composer"]').trigger('submit');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk4/replies', method: 'POST', body: { body: 'Hola Jane' } });
    wrapper.unmount();
  });

  it('says nothing of it for a contact without the flag', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('[data-part="address-bounced"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// One loader of workflow versions per page: the board and the detail share it, so a version the board read is not read again when the detail opens a ticket.
describe('the workflow version of the open ticket', () => {
  const VERSION: WorkflowVersion = { id: 'w2', number: 2, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [] };
  const versionCalls = () => calls.filter((call) => call.url.includes('/workflow-versions/'));

  it('is read through the loader the page gives it, and not asked for again when the page already read it', async () => {
    const fetchVersion = vi.fn(() => Promise.resolve(VERSION));
    const workflows = createWorkflowVersions(fetchVersion);
    await workflows.load('p', 2);
    const wrapper = mountDetail('tk1', me, workflows);
    await flushPromises();
    expect(fetchVersion).toHaveBeenCalledTimes(1);
    expect(versionCalls()).toEqual([]);
    wrapper.unmount();
  });

  it('is read by the detail itself when it is mounted without a loader', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(versionCalls()).toEqual([{ url: '/api/products/p/workflow-versions/2', method: 'GET' }]);
    wrapper.unmount();
  });
});

// ADR-0063 §1-§3, §6: an agent of the product outside the owner team changes the topic, the priority and the assignee of a ticket, and nothing else.
describe('a ticket read by an agent of its product (ADR-0063)', () => {
  const colleague: AgentMe = { ...me, teamIds: ['tech'] };

  it('offers the topic, the priority and the assignee, and no reply, note, move, subject, split or discard', async () => {
    const wrapper = mountDetail('tk5', colleague);
    await flushPromises();
    expect(wrapper.find('#ticket-priority').exists()).toBe(true);
    expect(wrapper.find('#ticket-assignee').exists()).toBe(true);
    expect(wrapper.find('[data-part="change-topic"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="rich-text-field"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="open-reply"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="open-note"]').exists()).toBe(false);
    expect(wrapper.find('#ticket-status').exists()).toBe(false);
    expect(wrapper.text()).not.toContain(es.tickets.actions.noMoves);
    expect(wrapper.find('[data-part="edit-subject"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="split"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="discard"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('gives the ticket to any agent of the product, themselves included, and takes it away from who has it', async () => {
    const wrapper = mountDetail('tk5', colleague);
    await flushPromises();
    const assignee = wrapper.get('#ticket-assignee');
    expect(assignee.findAll('option').map((o) => o.text())).toEqual([es.inbox.row.unassigned, es.tickets.actions.assigneeMe.replace('{name}', 'Ada Agent'), 'Bruno Baja']);
    await assignee.setValue('a1');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk5/assignee', method: 'PUT', body: { agentId: 'a1' } });
    await wrapper.get('#ticket-assignee').setValue('');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk5/assignee', method: 'PUT', body: { agentId: null } });
    wrapper.unmount();
  });
});

// ADR-0063 §7: the current assignee outside the owner team works the ticket: notes, moves and split, never the reply or the subject.
describe('a ticket worked by its assignee outside the owner team (ADR-0063 §7)', () => {
  it('offers the note and the moves, and no reply or subject', async () => {
    const wrapper = mountDetail('tk6', { ...me, teamIds: ['tech'] });
    await flushPromises();
    expect(wrapper.find('[data-part="open-reply"]').exists()).toBe(false);
    await wrapper.get('[data-part="open-note"]').trigger('click');
    expect(wrapper.find('[data-part="reply-composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="rich-text-field"]').exists()).toBe(true);
    expect(wrapper.text()).toContain(es.tickets.actions.noMoves); // the fake workflow has no edges: the status block is there and says so
    expect(wrapper.find('[data-part="edit-subject"]').exists()).toBe(false);
    expect(wrapper.find('#ticket-assignee').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('closing the ticket', () => {
  it('has a close button, named «Cerrar», that leaves the ticket as Escape does, when the ticket sits beside the list', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    const close = wrapper.get('[data-part="close-ticket"]');
    expect(close.attributes('aria-label')).toBe(es.tickets.detail.close);
    expect(wrapper.find('[data-part="back"]').exists()).toBe(false);
    await close.trigger('click');
    expect(wrapper.emitted('back')).toHaveLength(1);
    wrapper.unmount();
  });

  it('is the back button on a narrow screen, where the ticket replaces the list: one way out, not two', async () => {
    const wrapper = mountDetail('tk1', me, undefined, true);
    await flushPromises();
    expect(wrapper.find('[data-part="close-ticket"]').exists()).toBe(false);
    await wrapper.get('[data-part="back"]').trigger('click');
    expect(wrapper.emitted('back')).toHaveLength(1);
    wrapper.unmount();
  });

  it('is there while the ticket is still loading, and when it cannot be read', async () => {
    failing = { ticket: 'tk1' };
    cache = createTicketCache(async () => Promise.reject(new Error('down')), 60_000);
    Object.assign(globalThis, { useTicketCache: () => cache });
    const wrapper = mountDetail('tk1');
    expect(wrapper.find('[data-part="close-ticket"]').exists()).toBe(true);
    await flushPromises();
    expect(wrapper.find('[data-part="close-ticket"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

// ADR-0068 §1, §3: «Ampliar» and «Reducir», in the bar, only where the page offers it (a wide screen); the page widens the ticket.
describe('widening the ticket', () => {
  const mountExpandable = (expanded: boolean, canExpand = true) =>
    mount(TicketDetail, { props: { ticketId: 'tk1', me, lookup, now: NOW, canGoPrevious: true, canGoNext: true, showBack: false, canExpand, expanded }, attachTo: document.body });

  it('offers «Ampliar» in the bar beside the side panel, and asks the page to widen the ticket', async () => {
    const wrapper = mountExpandable(false);
    await flushPromises();
    const expand = wrapper.get('.detail__bar [data-part="expand"]');
    expect(expand.text()).toBe(es.tickets.detail.expand);
    expect(expand.element.tagName).toBe('BUTTON');
    await expand.trigger('click');
    expect(wrapper.emitted('expand')).toEqual([[true]]);
    wrapper.unmount();
  });

  it('says «Reducir» when the ticket is widened, and asks the page for the side panel', async () => {
    const wrapper = mountExpandable(true);
    await flushPromises();
    const reduce = wrapper.get('[data-part="expand"]');
    expect(reduce.text()).toBe(es.tickets.detail.reduce);
    await reduce.trigger('click');
    expect(wrapper.emitted('expand')).toEqual([[false]]);
    wrapper.unmount();
  });

  it('is not offered where the page does not offer it (below 80rem), so the bar of a phone does not grow', async () => {
    const wrapper = mountExpandable(false, false);
    await flushPromises();
    expect(wrapper.find('[data-part="expand"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('is there while the ticket is still loading', () => {
    const wrapper = mountExpandable(false);
    expect(wrapper.find('[data-part="expand"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

// The seal and the number stay in the bar where the bar is pinned over the header: the side pane of a wide screen. Widened, the side column scrolls
// on its own and takes the header away, so the bar shows them too. A phone pins no bar.
describe('the seal and the number in the bar', () => {
  const mountIn = (props: { canExpand: boolean; expanded: boolean }) =>
    mount(TicketDetail, { props: { ticketId: 'tk1', me, lookup, now: NOW, canGoPrevious: true, canGoNext: true, showBack: false, ...props }, attachTo: document.body });

  it('travel from the header right after the bar in the side pane, and come up inside the bar once widened', async () => {
    const side = mountIn({ canExpand: true, expanded: false });
    await flushPromises();
    expect(side.get('[data-part="bar"]').element.nextElementSibling?.matches('.dock')).toBe(true);
    expect(side.find('.wide-dock').exists()).toBe(false);
    await side.setProps({ expanded: true });
    expect(side.find('.dock').exists()).toBe(false);
    expect(side.find('[data-part="bar"] .wide-dock').exists()).toBe(true);
    side.unmount();
    const phone = mountIn({ canExpand: false, expanded: false });
    await flushPromises();
    expect(phone.find('.dock').exists()).toBe(false);
    expect(phone.find('.wide-dock').exists()).toBe(false);
    phone.unmount();
  });

  it('follow the header of the side column once widened, with the text the header has', async () => {
    const wrapper = mountIn({ canExpand: true, expanded: true });
    await flushPromises();
    const dock = wrapper.getComponent(TicketWideDock);
    expect(dock.props()).toMatchObject({ number: wrapper.get('[data-part="number"]').text(), statusName: wrapper.get('.head__seal [data-part="status"]').text() });
    expect(document.getElementById(dock.props('column'))?.querySelector('header [data-part="seal"]')).not.toBeNull();
    wrapper.unmount();
  });

  it('take the place of the ones in the header only while they travel, and the header keeps its text', async () => {
    const wrapper = mountIn({ canExpand: true, expanded: false });
    await flushPromises();
    const dock = wrapper.getComponent(TicketDock);
    const ride = (value: string): void => (dock.vm as { $emit: (event: 'riding', value: string) => void }).$emit('riding', value);
    expect(dock.props()).toMatchObject({ number: wrapper.get('[data-part="number"]').text(), statusName: wrapper.get('.head__seal [data-part="status"]').text() });
    expect(wrapper.classes('detail--riding')).toBe(false);
    ride('seal'); // a bar without room for the number: the header keeps it
    await flushPromises();
    expect(wrapper.classes()).toContain('detail--riding');
    expect(wrapper.classes()).not.toContain('detail--riding-number');
    ride('both');
    await flushPromises();
    expect(wrapper.classes()).toEqual(expect.arrayContaining(['detail--riding', 'detail--riding-number']));
    expect(wrapper.find('header [data-part="number"]').exists()).toBe(true);
    ride('none');
    await flushPromises();
    expect(wrapper.classes('detail--riding')).toBe(false);
    wrapper.unmount();
  });

  it('leave «Ampliar» and «Reducir» as a picture with their words for a tooltip and a screen reader', async () => {
    const wrapper = mountIn({ canExpand: true, expanded: false });
    await flushPromises();
    const expand = wrapper.get('[data-part="expand"]');
    expect(expand.find('svg').exists()).toBe(true);
    expect(expand.get('.sr-only').text()).toBe(es.tickets.detail.expand);
    expect(expand.attributes('title')).toBe(es.tickets.detail.expand);
    await wrapper.setProps({ expanded: true });
    expect(wrapper.get('[data-part="expand"]').attributes('title')).toBe(es.tickets.detail.reduce);
    wrapper.unmount();
  });
});

// ADR-0068 §2: widened, the ticket is two columns: the activity and the composers on the left, the header, its notices and the escalations on the right.
describe('the widened ticket in two columns', () => {
  const mountWidened = (ticketId: string, expanded: boolean) =>
    mount(TicketDetail, { props: { ticketId, me, lookup, now: NOW, canGoPrevious: true, canGoNext: true, showBack: false, canExpand: true, expanded }, attachTo: document.body });

  it('puts the selector of «Actividad», the activity and the composers on the left, and the header with its facts on the right', async () => {
    const wrapper = mountWidened('tk1', true);
    await flushPromises();
    expect(wrapper.get('.detail').classes()).toContain('detail--wide');
    const main = wrapper.get('.detail__main');
    const side = wrapper.get('.detail__side');
    for (const selector of ['.activity-switch', '#ticket-activity', '[data-part="open-note"]', '[data-part="open-reply"]']) expect(main.find(selector).exists()).toBe(true);
    expect(side.find('header.head').exists()).toBe(true);
    expect(side.find('#ticket-priority').exists()).toBe(true);
    expect(side.find('.activity-switch').exists()).toBe(false);
    expect(wrapper.findAll('.activity-switch')).toHaveLength(1);
    wrapper.unmount();
  });

  // ADR-0146: in the side panel the edge is the page's; here only the side column of the widened ticket has one.
  it('resizes its side column, and only when it has one', async () => {
    const wrapper = mountWidened('tk1', true);
    await flushPromises();
    const handle = wrapper.get('[role="separator"][data-part="resize"]');
    expect(handle.attributes('aria-controls')).toBe(wrapper.get('.detail__side').attributes('id'));
    await wrapper.setProps({ expanded: false });
    expect(wrapper.find('[data-part="resize"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the notices of the ticket beside its header', async () => {
    const wrapper = mountWidened('tk3', true);
    await flushPromises();
    expect(wrapper.get('.detail__side').find('[data-part="escalation-access"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('stays one column in the side panel, with the selector of «Actividad» right on the activity, under the escalations', async () => {
    const wrapper = mountWidened('tk1', false);
    await flushPromises();
    expect(wrapper.get('.detail').classes()).not.toContain('detail--wide');
    expect(wrapper.get('header.head').find('.activity-switch').exists()).toBe(false);
    expect(wrapper.findAll('.activity-switch')).toHaveLength(1);
    expect(wrapper.get('.detail__switch').element.nextElementSibling).toBe(wrapper.get('.detail__body').element);
    wrapper.unmount();
  });

  it('tells the escalations whether the pane already shows its main button: the reply, in the foot or in its open composer', async () => {
    const footAction = (wrapper: ReturnType<typeof mountWidened>): boolean => (wrapper.findComponent(EscalationsPanel).vm as unknown as { footAction: boolean }).footAction;
    const replies = mountWidened('tk1', false);
    await flushPromises();
    expect(footAction(replies)).toBe(true);
    replies.unmount();
    const through = mountWidened('tk3', false); // through an escalation: no reply and no foot
    await flushPromises();
    expect(footAction(through)).toBe(false);
    through.unmount();
  });
});

// The composers open on demand: the ticket shows its thread, and a button for each composer the agent may use opens it, one at a time.
describe('the composers of the open ticket', () => {
  const reply = (wrapper: ReturnType<typeof mountDetail>) => wrapper.find('[data-part="reply-composer"]');
  const note = (wrapper: ReturnType<typeof mountDetail>) => wrapper.find('[data-part="note-composer"]');
  /** A closed composer stays in the page with its draft, hidden (out of the tab order and of the accessibility tree); an open one is shown. */
  const shown = (composer: ReturnType<typeof reply>): boolean => composer.exists() && composer.isVisible();
  const text = (composer: ReturnType<typeof reply>): string => textOf(composer);

  it('are not shown when the ticket opens; a button for each one is', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(shown(reply(wrapper))).toBe(false);
    expect(shown(note(wrapper))).toBe(false);
    expect(wrapper.findAll('[role="textbox"]').filter((field) => field.isVisible())).toEqual([]);
    expect(wrapper.get('[data-part="open-note"]').text()).toBe(es.tickets.composer.openNote);
    expect(wrapper.get('[data-part="open-reply"]').text()).toBe(es.tickets.composer.openReply);
    wrapper.unmount();
  });

  it('opens the composer of the button pressed, its field focused, and the other one after «Cancelar»', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await flushPromises();
    expect(shown(reply(wrapper))).toBe(true);
    expect(shown(note(wrapper))).toBe(false);
    expect(document.activeElement).toBe(fieldOf(reply(wrapper)).element);
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    await wrapper.get('[data-part="open-note"]').trigger('click');
    await flushPromises();
    expect(shown(reply(wrapper))).toBe(false);
    expect(shown(note(wrapper))).toBe(true);
    expect(document.activeElement).toBe(fieldOf(note(wrapper)).element);
    wrapper.unmount();
  });

  // ADR-0170 §4: «Insertar artículo» is of a reply to a customer; who opened an INTERNAL ticket is an agent of another product.
  it('asks for the articles a reply may link as the agent opens it, never on a ticket another product opened', async () => {
    const asked = () => calls.filter((call) => call.url.endsWith('/article-links'));
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(asked()).toEqual([]);
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await flushPromises();
    expect(asked()).toEqual([{ url: '/api/knowledge/products/p/article-links', method: 'POST', body: { q: '', topicId: 't1' } }]);
    wrapper.unmount();
    installApi();
    changedOnServer = { tk1: { source: 'INTERNAL' } };
    const internal = mountDetail('tk1');
    await flushPromises();
    await internal.get('[data-part="open-reply"]').trigger('click');
    await flushPromises();
    expect(asked()).toEqual([]);
    internal.unmount();
  });

  it('closes the open composer with «Cancelar», and sends nothing', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-note"]').trigger('click');
    await write(note(wrapper), 'Una nota que no va');
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    expect(shown(note(wrapper))).toBe(false);
    expect(wrapper.find('[data-part="close-composer"]').exists()).toBe(false);
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
    wrapper.unmount();
  });

  it('closes the composer once the note or the reply was sent', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-note"]').trigger('click');
    await write(note(wrapper), 'Revisar logs');
    await note(wrapper).trigger('submit');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk1/notes', method: 'POST', body: { body: 'Revisar logs' } });
    expect(shown(note(wrapper))).toBe(false);
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await write(reply(wrapper), 'Hola Jane');
    await reply(wrapper).trigger('submit');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk1/replies', method: 'POST', body: { body: 'Hola Jane' } });
    expect(shown(reply(wrapper))).toBe(false);
    await wrapper.get('[data-part="open-note"]').trigger('click');
    expect(text(note(wrapper))).toBe(''); // a sent note leaves no draft behind
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    expect(text(reply(wrapper))).toBe('');
    wrapper.unmount();
  });

  describe('when what the agent may do changes while a composer is open', () => {
    /** The ticket is read again, as after a move of its status or an escalation that moved it. */
    const readAgain = async (wrapper: ReturnType<typeof mountDetail>, change: Parameters<typeof ticket>[0]): Promise<void> => {
      changedOnServer = { tk1: change };
      (wrapper.findComponent(EscalationsPanel).vm as unknown as { $emit: (event: 'changed') => void }).$emit('changed');
      await flushPromises();
    };

    it.each([['reply', 'open-reply'], ['note', 'open-note']] as const)('leaves no «Cancelar» behind when the ticket closes under the %s composer', async (_, opener) => {
      const wrapper = mountDetail('tk1');
      await flushPromises();
      await wrapper.get(`[data-part="${opener}"]`).trigger('click');
      await readAgain(wrapper, { statusCategory: 'CLOSED' });
      expect(reply(wrapper).exists()).toBe(false);
      expect(note(wrapper).exists()).toBe(false);
      expect(wrapper.find('[data-part="close-composer"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="compose-foot"]').exists()).toBe(false);
      wrapper.unmount();
    });

    it('gives back the note button when only the reply composer went away, with the draft of the note intact', async () => {
      const wrapper = mountDetail('tk1');
      await flushPromises();
      await wrapper.get('[data-part="open-note"]').trigger('click');
      await write(note(wrapper), 'Una nota a medias');
      await wrapper.get('[data-part="close-composer"]').trigger('click');
      await wrapper.get('[data-part="open-reply"]').trigger('click');
      await readAgain(wrapper, { ownerTeamId: 'another-team' });
      expect(wrapper.find('[data-part="close-composer"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="open-reply"]').exists()).toBe(false);
      await wrapper.get('[data-part="open-note"]').trigger('click');
      expect(shown(note(wrapper))).toBe(true);
      expect(text(note(wrapper))).toBe('Una nota a medias');
      wrapper.unmount();
    });

    it('keeps the note composer open, with its draft, when only the reply went away', async () => {
      const wrapper = mountDetail('tk1');
      await flushPromises();
      await wrapper.get('[data-part="open-note"]').trigger('click');
      await write(note(wrapper), 'Una nota a medias');
      await readAgain(wrapper, { ownerTeamId: 'another-team' });
      expect(shown(note(wrapper))).toBe(true);
      expect(text(note(wrapper))).toBe('Una nota a medias');
      expect(wrapper.find('[data-part="close-composer"]').exists()).toBe(true);
      wrapper.unmount();
    });

    it('keeps the reply composer open, with its draft, when its mailbox turns read-only: the composer stays, locked', async () => {
      const wrapper = mountDetail('tk1');
      await flushPromises();
      await wrapper.get('[data-part="open-reply"]').trigger('click');
      await write(reply(wrapper), 'Una respuesta a medias');
      await readAgain(wrapper, { mailboxReadOnly: true });
      expect(shown(reply(wrapper))).toBe(true);
      expect(text(reply(wrapper))).toBe('Una respuesta a medias');
      expect(wrapper.find('[data-part="close-composer"]').exists()).toBe(true);
      wrapper.unmount();
    });

    it('does not open the composer by itself when the capability comes back', async () => {
      const wrapper = mountDetail('tk1');
      await flushPromises();
      await wrapper.get('[data-part="open-reply"]').trigger('click');
      await readAgain(wrapper, { statusCategory: 'CLOSED' });
      await readAgain(wrapper, { statusCategory: 'NEW' });
      expect(shown(reply(wrapper))).toBe(false);
      expect(wrapper.find('[data-part="close-composer"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="compose-foot"]').exists()).toBe(true);
      wrapper.unmount();
    });
  });

  it('reopens the reply composer with the text of an undone reply', async () => {
    const wrapper = mountDetail('tk7');
    await flushPromises();
    expect(shown(reply(wrapper))).toBe(false);
    await wrapper.get('[data-part="undo"]').trigger('click');
    await flushPromises();
    expect(calls).toContainEqual({ url: '/api/tickets/tk7/replies/m9/cancel', method: 'POST' });
    expect(text(reply(wrapper))).toBe('El texto de la respuesta deshecha');
    expect(fieldOf(reply(wrapper)).get('strong').text()).toBe('deshecha'); // ADR-0087 §4: a MARKDOWN reply comes back with its formatting
    wrapper.unmount();
  });

  it('puts the files of an undone reply back in the reply composer, its image shown and its file named where they were', async () => {
    undoneFiles = [
      { id: IMAGE, filename: 'captura.png', contentType: 'image/png', size: 3, scanStatus: 'CLEAN', expiredAt: null },
      { id: FILE, filename: 'log.txt', contentType: 'text/plain', size: 5, scanStatus: 'NOT_SCANNED', expiredAt: null },
    ];
    const wrapper = mountDetail('tk7');
    await flushPromises();
    await wrapper.get('[data-part="undo"]').trigger('click');
    await flushPromises();
    expect(fieldOf(reply(wrapper)).get('img').attributes('src')).toBe(`/api/tickets/tk7/attachments/${IMAGE}?disposition=inline`);
    expect(text(reply(wrapper))).toContain('log.txt');
    expect(reply(wrapper).findAll('[data-part="attachment-item"]')).toHaveLength(2);
    wrapper.unmount();
  });

  // ADR-0087 §2: the toast of a refused body says why, not only that the format is not valid.
  it('says the reason of a note the API refused for its markdown', async () => {
    failing = { note: Object.assign(new Error('refused'), { statusCode: 422, data: { data: { code: 'INVALID_MESSAGE_MARKDOWN', reason: 'HTML_NOT_ALLOWED' } } }) };
    toasts.value = [];
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-note"]').trigger('click');
    await write(note(wrapper), 'Hola');
    await note(wrapper).trigger('submit');
    await flushPromises();
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message: es.tickets.editor.reasons.HTML_NOT_ALLOWED });
    wrapper.unmount();
  });

  it('are closed again when another ticket opens in the same place', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    expect(shown(reply(wrapper))).toBe(false);
    expect(wrapper.get('[data-part="open-reply"]').attributes('aria-expanded')).toBe('false');
    wrapper.unmount();
  });

  it('reads what the customer read once per ticket, for the pane and for «Insertar artículo» alike', async () => {
    const asked = () => calls.filter((call) => call.url.endsWith('/readings')).map((call) => call.url);
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await flushPromises();
    expect(asked()).toEqual(['/api/knowledge/tickets/tk1/readings']);
    wrapper.unmount();
  });

  it('keeps the draft of a composer closed with «Cancelar», and shows it again when it reopens', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await write(reply(wrapper), 'Hola Jane, a medio escribir');
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    expect(shown(reply(wrapper))).toBe(false);
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await flushPromises();
    expect(shown(reply(wrapper))).toBe(true);
    expect(text(reply(wrapper))).toBe('Hola Jane, a medio escribir');
    expect(document.activeElement).toBe(fieldOf(reply(wrapper)).element);
    expect(calls.filter((call) => call.method === 'POST' && !call.url.endsWith('/article-links'))).toEqual([]); // looking for articles sends nothing
    wrapper.unmount();
  });

  it('keeps the draft of each composer when the agent goes from one to the other', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-note"]').trigger('click');
    await write(note(wrapper), 'Una nota a medias');
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await write(reply(wrapper), 'Una respuesta a medias');
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    await wrapper.get('[data-part="open-note"]').trigger('click');
    expect(text(note(wrapper))).toBe('Una nota a medias');
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    expect(text(reply(wrapper))).toBe('Una respuesta a medias');
    wrapper.unmount();
  });

  it('never carries a draft to another ticket opened in the same place', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    await write(reply(wrapper), 'Para el primer ticket');
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    await wrapper.get('[data-part="open-note"]').trigger('click');
    await write(note(wrapper), 'Nota del primer ticket');
    await wrapper.setProps({ ticketId: 'tk2' });
    await flushPromises();
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    expect(text(reply(wrapper))).toBe('');
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    await wrapper.get('[data-part="open-note"]').trigger('click');
    expect(text(note(wrapper))).toBe('');
    wrapper.unmount();
  });
});

// The reply is the main move of the view: it stays in sight at the foot of the pane while the conversation scrolls. What is offered is still what `capabilitiesOf` allows (golden rule 1).
describe('the foot of the open ticket', () => {
  const foot = (wrapper: ReturnType<typeof mountDetail>) => wrapper.find('[data-part="compose-foot"]');
  const opened = async (ticketId: string) => {
    const wrapper = mountDetail(ticketId);
    await flushPromises();
    return wrapper;
  };

  it('offers the reply first, as the main action, and the note after it, as a secondary one', async () => {
    const wrapper = await opened('tk1');
    const buttons = foot(wrapper).findAll('button');
    expect(buttons.map((button) => button.attributes('data-part'))).toEqual(['open-reply', 'open-note']);
    expect(buttons[0]!.classes()).toContain('btn--action');
    expect(buttons[1]!.classes()).toContain('btn--secondary');
    wrapper.unmount();
  });

  it('is a direct part of the ticket, outside the conversation, so it can stay in sight over the whole scroll of the pane', async () => {
    const wrapper = await opened('tk1');
    expect(wrapper.find('.detail__body [data-part="compose-foot"]').exists()).toBe(false);
    expect(wrapper.get('.detail__main').find('[data-part="compose-foot"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('sits at the foot of the left column of the widened ticket, under the conversation', async () => {
    const wrapper = mount(TicketDetail, { props: { ticketId: 'tk1', me, lookup, now: NOW, canGoPrevious: true, canGoNext: true, showBack: false, canExpand: true, expanded: true }, attachTo: document.body });
    await flushPromises();
    // The customer's conversation, which closes the left column (ADR-0110 §5: the request tabs, when there are any, follow it hidden).
    const conversation = wrapper.get('.detail__main > .detail__conversation');
    expect([...conversation.element.children].at(-1)).toBe(wrapper.get('[data-part="compose-foot"]').element);
    expect(wrapper.get('.detail__side').find('[data-part="compose-foot"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each(['open-reply', 'open-note'])('goes away while the composer of %s is open, so the actions of the composer are the only ones, and returns with «Cancelar», the focus on the button that opened it', async (part) => {
    const wrapper = await opened('tk1');
    await wrapper.get(`[data-part="${part}"]`).trigger('click');
    await flushPromises();
    expect(foot(wrapper).exists()).toBe(false);
    expect(wrapper.find('[data-part="open-reply"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="open-note"]').exists()).toBe(false);
    await wrapper.get('[data-part="close-composer"]').trigger('click');
    await flushPromises();
    expect(foot(wrapper).exists()).toBe(true);
    expect(wrapper.find('[data-part="close-composer"]').exists()).toBe(false);
    expect(document.activeElement).toBe(wrapper.get(`[data-part="${part}"]`).element);
    wrapper.unmount();
  });

  it('returns once a note was sent', async () => {
    const wrapper = await opened('tk1');
    await wrapper.get('[data-part="open-note"]').trigger('click');
    const composer = wrapper.get('[data-part="note-composer"]');
    await write(composer, 'Revisar logs');
    await composer.trigger('submit');
    await flushPromises();
    expect(foot(wrapper).exists()).toBe(true);
    wrapper.unmount();
  });

  it('goes away when an undone reply gives its text back in the composer', async () => {
    const wrapper = await opened('tk7');
    await wrapper.get('[data-part="undo"]').trigger('click');
    await flushPromises();
    expect(foot(wrapper).exists()).toBe(false);
    wrapper.unmount();
  });

  it('offers a specialist who is the assignee the note alone, never a reply', async () => {
    const wrapper = mountDetail('tk6', { ...me, teamIds: ['technology'] });
    await flushPromises();
    expect(foot(wrapper).findAll('button').map((button) => button.attributes('data-part'))).toEqual(['open-note']);
    expect(foot(wrapper).find('.btn--action').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([['through an escalation', 'tk3'], ['as an agent of the product', 'tk5'], ['when it is closed', 'tk9']])('is not there for who may neither reply nor add a note, %s', async (_, ticketId) => {
    const wrapper = await opened(ticketId);
    expect(foot(wrapper).exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps the way to the locked composer of a read-only mailbox, but not as the main action: the API refuses that reply', async () => {
    const wrapper = await opened('tk0');
    const buttons = foot(wrapper).findAll('button');
    expect(buttons.map((button) => button.attributes('data-part'))).toEqual(['open-reply', 'open-note']);
    expect(buttons[0]!.classes()).toContain('btn--secondary');
    expect(foot(wrapper).find('.btn--action').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the «Actividad» area in place of the conversation (ADR-0067 §1, §9)', () => {
  const views = (wrapper: ReturnType<typeof mountDetail>) => wrapper.findAll('[role="radio"]');
  const checked = (wrapper: ReturnType<typeof mountDetail>) => views(wrapper).find((radio) => radio.attributes('aria-checked') === 'true')?.text();
  beforeEach(() => localStorage.clear());

  it('opens on «Conversación» with the conversation as it was, and reads no history', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.get('[role="radiogroup"]').attributes('aria-label')).toBe(es.tickets.activity.label);
    expect(checked(wrapper)).toBe(es.tickets.activity.views.conversation);
    expect(wrapper.findAll('article')).toHaveLength(3);
    expect(calls.filter((call) => call.url.endsWith('/activity'))).toEqual([]);
    wrapper.unmount();
  });

  it('shows the history of the ticket in «Historial» and both in «Todo», and remembers the choice of the agent in this browser', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await views(wrapper)[1]!.trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="history"]').text()).toContain('Bruno Baja cambió la prioridad a Alta');
    expect(wrapper.findAll('article')).toHaveLength(0);
    expect(calls.filter((call) => call.url.endsWith('/activity')).map((call) => call.url)).toEqual(['/api/tickets/tk1/activity']);

    await views(wrapper)[2]!.trigger('click');
    await flushPromises();
    expect(wrapper.findAll('article')).toHaveLength(3);
    expect(wrapper.get('.thread').text()).toContain('Bruno Baja cambió la prioridad a Alta');
    wrapper.unmount();

    const again = mountDetail('tk2');
    await flushPromises();
    expect(checked(again)).toBe(es.tickets.activity.views.all);
    again.unmount();
    const other = mountDetail('tk2', { ...me, id: 'a2' });
    await flushPromises();
    expect(checked(other)).toBe(es.tickets.activity.views.conversation);
    other.unmount();
  });

  it('reads the history again after a change of the ticket here and after a change of one of its escalations', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await views(wrapper)[1]!.trigger('click');
    await flushPromises();
    const reads = () => calls.filter((call) => call.url === '/api/tickets/tk1/activity').length;
    expect(reads()).toBe(1);

    await wrapper.get('[data-part="edit-subject"]').trigger('click');
    await wrapper.get('input').setValue('Un asunto nuevo');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(reads()).toBe(2);

    (wrapper.findComponent(EscalationsPanel).vm as unknown as { $emit: (event: 'changed') => void }).$emit('changed');
    await flushPromises();
    expect(reads()).toBe(3);
    wrapper.unmount();
  });

  it('keeps the selector right on the area it controls, so nothing sits between them', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.get('.detail__switch').find('[role="radiogroup"]').exists()).toBe(true);
    expect(wrapper.get('[role="radio"]').attributes('aria-controls')).toBe(wrapper.get('[data-part="activity"]').attributes('id'));
    wrapper.unmount();
  });
});

// ADR-0110: the requests of the ticket to other products, and where a dependent ticket came from.
describe('the internal requests of the ticket', () => {
  const mountConversations = (conversationHash = '') =>
    mount(TicketDetail, {
      props: { ticketId: 'tk1', me, lookup, now: NOW, canGoPrevious: true, canGoNext: true, showBack: false, conversationHash },
      attachTo: document.body,
      global: { stubs: { NuxtLink } },
    });
  const tabs = (wrapper: ReturnType<typeof mountConversations>) => wrapper.findAll('[data-part="conversation-tabs"] [role="tab"]');
  const selectedTab = (wrapper: ReturnType<typeof mountConversations>) => wrapper.get('[data-part="conversation-tabs"] [aria-selected="true"]').attributes('data-tab');
  const requestPanel = (wrapper: ReturnType<typeof mountConversations>, id: string) => wrapper.get(`[role="tabpanel"] [data-dependency-id="${id}"]`).element.closest<HTMLElement>('[role="tabpanel"]')!;
  const customerPanel = (wrapper: ReturnType<typeof mountConversations>) => wrapper.get('[data-part="activity"]').element.closest<HTMLElement>('[role="tabpanel"]')!;

  it('has no tabs on a ticket without requests to other products', async () => {
    const wrapper = mountConversations();
    await flushPromises();
    expect(wrapper.find('[data-part="conversation-tabs"]').exists()).toBe(false);
    expect(wrapper.find('[role="tabpanel"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('puts each request in a tab beside the customer’s, and a selected tab shows its conversation instead and writes its hash', async () => {
    dependencies = [dependency(), dependency({ ticketId: 'dep3', number: 'FAC-31', productName: 'FAC', statusCategory: 'OPEN' })];
    const wrapper = mountConversations();
    await flushPromises();
    expect(tabs(wrapper).map((tab) => tab.text())).toEqual([es.internalRequests.tabs.customer, 'TI-4 Espera', 'FAC-31']);
    expect(selectedTab(wrapper)).toBe('customer');
    expect(customerPanel(wrapper).style.display).toBe('');
    expect(requestPanel(wrapper, 'dep1').style.display).toBe('none');

    await tabs(wrapper)[1]!.trigger('click');
    expect(selectedTab(wrapper)).toBe('dep1');
    expect(requestPanel(wrapper, 'dep1').style.display).toBe('');
    expect(customerPanel(wrapper).style.display).toBe('none');
    expect(wrapper.emitted('update:conversationHash')?.at(-1)).toEqual(['#internal-request-dep1']);
    expect(requestPanel(wrapper, 'dep1').getAttribute('aria-labelledby')).toBe(tabs(wrapper)[1]!.attributes('id'));

    await tabs(wrapper)[0]!.trigger('click');
    expect(wrapper.emitted('update:conversationHash')?.at(-1)).toEqual(['']);
    wrapper.unmount();
  });

  it('keeps the draft of each tab while the agent moves between them', async () => {
    dependencies = [dependency()];
    const wrapper = mountConversations();
    await flushPromises();
    await tabs(wrapper)[1]!.trigger('click');
    await wrapper.get('[data-part="internal-request-composer"] textarea').setValue('A medio escribir');
    await tabs(wrapper)[0]!.trigger('click');
    await tabs(wrapper)[1]!.trigger('click');
    expect((wrapper.get('[data-part="internal-request-composer"] textarea').element as HTMLTextAreaElement).value).toBe('A medio escribir');
    wrapper.unmount();
  });

  it('sends the tab’s message to the dependent ticket', async () => {
    dependencies = [dependency()];
    const wrapper = mountConversations('#internal-request-dep1');
    await flushPromises();
    await wrapper.get('[data-part="internal-request-composer"] textarea').setValue('Desde la oficina');
    await wrapper.get('[data-part="internal-request-composer"]').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/tickets/tk1/dependencies/dep1/messages', method: 'POST', body: { body: 'Desde la oficina' } });
    wrapper.unmount();
  });

  it('opens on the tab a reload’s hash names', async () => {
    dependencies = [dependency(), dependency({ ticketId: 'dep3', number: 'FAC-31', statusCategory: 'OPEN' })];
    const wrapper = mountConversations('#internal-request-dep3');
    await flushPromises();
    expect(selectedTab(wrapper)).toBe('dep3');
    wrapper.unmount();
  });

  it('opens a notice on the request that waits on this side, focused, and writes that tab’s hash', async () => {
    dependencies = [dependency({ ticketId: 'dep3', number: 'FAC-31', statusCategory: 'OPEN' }), dependency()];
    const wrapper = mountConversations('#internal-requests');
    await flushPromises();
    expect(selectedTab(wrapper)).toBe('dep1');
    expect(document.activeElement?.getAttribute('data-tab')).toBe('dep1');
    expect(wrapper.emitted('update:conversationHash')?.at(-1)).toEqual(['#internal-request-dep1']);
    wrapper.unmount();
  });

  it('selects a request’s tab from its chip in the side, the focus on the tab', async () => {
    dependencies = [dependency()];
    const wrapper = mountConversations();
    await flushPromises();
    await wrapper.get('#internal-requests [data-part="request-chip"]').trigger('click');
    await flushPromises();
    expect(selectedTab(wrapper)).toBe('dep1');
    expect(document.activeElement?.getAttribute('data-tab')).toBe('dep1');
    expect(wrapper.emitted('update:conversationHash')?.at(-1)).toEqual(['#internal-request-dep1']);
    wrapper.unmount();
  });

  it('lists each request of the ticket to another product in the side, and offers to open one from «Más acciones»', async () => {
    dependencies = [dependency()];
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.get('#internal-requests [data-dependency-id="dep1"]').text()).toContain('TI-4');
    await wrapper.get('[data-part="more-actions"]').trigger('click');
    await wrapper.get('[data-part="menu-panel"] [data-part="open-internal-request"]').trigger('click');
    await flushPromises();
    expect(calls.some((call) => call.url === '/api/internal-request-targets')).toBe(true);
    expect(document.body.querySelector('dialog[open]')?.textContent).toContain(es.internalRequests.open.title);
    wrapper.unmount();
  });

  it('says where an INTERNAL ticket came from and signs its requester messages with the agent who wrote them', async () => {
    origin = { number: 'IBU-77', productId: 'p0', productName: 'Implementaciones', interlocutor: { agentId: 'x9', displayName: 'Olga Origen' }, ended: null, ticket: null };
    changedOnServer = { tk1: { source: 'INTERNAL', messages: [{ ...ticket().messages[0]!, writtenByAgentId: 'x9' }] } };
    cache.invalidate('tk1');
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(calls.some((call) => call.url === '/api/tickets/tk1/dependency-origin')).toBe(true);
    expect(wrapper.get('[data-part="dependency-origin"]').text()).toContain('Solicitud interna desde IBU-77 · Implementaciones · Responde: Olga Origen');
    expect(wrapper.get('article [data-part="author"]').text()).toBe('Olga Origen');
    wrapper.unmount();
  });

  // Decision of 2026-12-03: the requester of an INTERNAL ticket is a person of the origin product, so the reply names them instead of «el cliente».
  it('names the origin product and its interlocutor on the reply of an INTERNAL ticket, not a customer', async () => {
    origin = { number: 'IBU-77', productId: 'p0', productName: 'Implementaciones', interlocutor: { agentId: 'x9', displayName: 'Olga Origen' }, ended: null, ticket: null };
    changedOnServer = { tk1: { source: 'INTERNAL' } };
    cache.invalidate('tk1');
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.get('[data-part="open-reply"]').text()).toBe('Responder a Implementaciones');
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    expect(wrapper.get('[data-part="reply-label"]').text()).toBe('Responder a Implementaciones · lo verá Olga Origen en IBU-77');
    wrapper.unmount();
  });

  it('speaks of the requester on the reply of an INTERNAL ticket while its origin is unknown', async () => {
    changedOnServer = { tk1: { source: 'INTERNAL' } };
    cache.invalidate('tk1');
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.get('[data-part="open-reply"]').text()).toBe('Responder al solicitante');
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    expect(wrapper.get('[data-part="reply-label"]').text()).toBe('Responder al solicitante · lo verá quien pidió la solicitud');
    wrapper.unmount();
  });

  it('keeps «Responder al cliente» on the reply of a ticket that did not come from another one', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.get('[data-part="open-reply"]').text()).toBe('Responder al cliente');
    await wrapper.get('[data-part="open-reply"]').trigger('click');
    expect(wrapper.get('[data-part="reply-label"]').text()).toBe('Responder al cliente · lo verá el cliente');
    wrapper.unmount();
  });

  it('asks nothing about an origin for a ticket that did not come from another one', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(calls.some((call) => call.url.endsWith('/dependency-origin'))).toBe(false);
    expect(wrapper.find('[data-part="dependency-origin"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0110 §3: resolving a ticket with open requests to other products asks first, and goes ahead only once «Resolver de todas formas» is ticked.
describe('resolving a ticket with open requests to other products', () => {
  const solvedLookup = createLookup({
    defaultNewStatusId: 's-new',
    statuses: [
      { id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null },
      { id: 's-prog', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null },
      { id: 's-done', name: 'Resuelto', category: 'SOLVED', archived: false, syncRole: null },
    ],
    topics: [], teams: [], agents: [], companies: [], tags: [],
  });
  const edges = { id: 'w2', number: 2, productId: 'p', publishedAt: '2026-10-01T00:00:00.000Z', transitions: [{ fromStatusId: 's-new', toStatusId: 's-done', conditions: {}, validators: [] }, { fromStatusId: 's-new', toStatusId: 's-prog', conditions: {}, validators: [] }] } as unknown as WorkflowVersion;
  const mountSolving = () =>
    mount(TicketDetail, {
      props: { ticketId: 'tk1', me, lookup: solvedLookup, now: NOW, canGoPrevious: true, canGoNext: true, showBack: false, workflows: createWorkflowVersions(() => Promise.resolve(edges)) },
      attachTo: document.body,
      global: { stubs: { NuxtLink } },
    });
  const warning = (): HTMLDialogElement | null => document.body.querySelector<HTMLElement>('[data-part="open-dependencies"]')?.closest('dialog') ?? null;
  const transitions = () => calls.filter((call) => call.url.endsWith('/transitions'));
  /** The agent picks a status in the header (`TicketFields` asks the detail for the change). */
  const chooseStatus = (wrapper: ReturnType<typeof mountSolving>, statusId: string): void => (wrapper.findComponent(TicketFields).vm as unknown as { $emit: (event: 'transition', id: string) => void }).$emit('transition', statusId);

  it('warns before solving a ticket whose card shows open requests, and solves it only once confirmed', async () => {
    dependencies = [dependency()];
    const wrapper = mountSolving();
    await flushPromises();
    chooseStatus(wrapper, 's-done');
    await flushPromises();
    expect(transitions()).toEqual([]);
    expect(warning()?.open).toBe(true);
    expect(warning()?.textContent).toContain('IBU-1 tiene 1 solicitud abierta');
    expect(warning()?.textContent).toContain('TI-4 · TI');
    const confirm = document.body.querySelector<HTMLButtonElement>('[data-part="confirm-resolve"]')!;
    expect(confirm.disabled).toBe(true);
    const box = warning()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flushPromises();
    expect(confirm.disabled).toBe(false);
    confirm.click();
    await flushPromises();
    expect(transitions().map((call) => call.body)).toEqual([{ statusId: 's-done', confirmOpenDependencies: true }]);
    expect(warning()).toBeNull();
    wrapper.unmount();
  });

  it('asks nothing for a move that does not resolve', async () => {
    dependencies = [dependency()];
    const wrapper = mountSolving();
    await flushPromises();
    chooseStatus(wrapper, 's-prog');
    await flushPromises();
    expect(transitions().map((call) => call.body)).toEqual([{ statusId: 's-prog' }]);
    expect(warning()?.open ?? false).toBe(false);
    wrapper.unmount();
  });

  it('shows the warning when the API refuses for open requests the panel did not know of, and repeats the move with the confirmation', async () => {
    openOnServer = [{ ticketId: 'd9', number: 'FAC-2', productId: 'fac' }];
    const wrapper = mountSolving();
    await flushPromises();
    toasts.value = [];
    chooseStatus(wrapper, 's-done');
    await flushPromises();
    expect(warning()?.open).toBe(true);
    expect(warning()?.textContent).toContain('FAC-2');
    expect(toasts.value).toEqual([]);
    const box = warning()!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flushPromises();
    document.body.querySelector<HTMLButtonElement>('[data-part="confirm-resolve"]')!.click();
    await flushPromises();
    expect(transitions().map((call) => call.body)).toEqual([{ statusId: 's-done' }, { statusId: 's-done', confirmOpenDependencies: true }]);
    wrapper.unmount();
  });
});

// ADR-0095 section 9: «Mover a otro producto» from «Más acciones»: the dialog lists the other products and the internal notes, and the move is the API's.
describe('moving the ticket to another product', () => {
  const products = [{ id: 'p', name: 'Portal de obras', active: true }, { id: 'p2', name: 'Agenda', active: true }] as never;
  beforeEach(() => stubWorkspace(products));
  afterEach(() => stubWorkspace());

  async function openMove(wrapper: ReturnType<typeof mountDetail>): Promise<void> {
    await wrapper.get('[data-part="more-actions"]').trigger('click');
    await wrapper.get('[data-part="move-to-product"]').trigger('click');
    await flushPromises();
  }

  it('moves it with the product, the topic, the reason and the notes checked, and says the new number', async () => {
    toasts.value = [];
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openMove(wrapper);
    expect(wrapper.get('select#move-product').findAll('option').map((option) => option.text())).toEqual([es.tickets.move.chooseProduct, 'Agenda']);
    await wrapper.get('select#move-product').setValue('p2');
    await wrapper.get('select#move-topic').setValue('tp2');
    const reason = wrapper.get('[data-part="move-notes"]').element.closest('form')!.querySelector('textarea')!;
    reason.value = 'Es de Agenda';
    reason.dispatchEvent(new Event('input'));
    const boxes = wrapper.findAll('[data-part="move-notes"] input[type="checkbox"]');
    expect(boxes.map((box) => (box.element as HTMLInputElement).checked)).toEqual([false]);
    await boxes[0]!.setValue(true);
    wrapper.get('[data-part="move-notes"]').element.closest('form')!.dispatchEvent(new Event('submit'));
    await flushPromises();
    expect(calls.find((call) => call.url === '/api/tickets/tk1/product-move')).toEqual({ url: '/api/tickets/tk1/product-move', method: 'POST', body: { productId: 'p2', reason: 'Es de Agenda', topicId: 'tp2', noteIds: ['m2'] } });
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: es.tickets.toast.movedToProduct.replace('{number}', 'AGE-12') });
    expect((wrapper.get('select#move-product').element.closest('dialog') as HTMLDialogElement).open).toBe(false);
    wrapper.unmount();
  });

  it('says why the API refused, by its reason, and keeps the dialog open', async () => {
    failing = { move: Object.assign(new Error('refused'), { data: { data: { code: 'TICKET_NOT_MOVABLE', reason: 'OPEN_ESCALATIONS' } } }) };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openMove(wrapper);
    await wrapper.get('select#move-product').setValue('p2');
    const form = wrapper.get('[data-part="move-notes"]').element.closest('form')!;
    const reason = form.querySelector('textarea')!;
    reason.value = 'Es de Agenda';
    reason.dispatchEvent(new Event('input'));
    await flushPromises();
    form.dispatchEvent(new Event('submit'));
    await flushPromises();
    expect(wrapper.get('[data-part="move-error"]').text()).toBe(es.tickets.move.notMovable.OPEN_ESCALATIONS);
    expect(reason.value).toBe('Es de Agenda');
    wrapper.unmount();
  });

  it('says that the ticket may only go to the products of the portal it entered through when the API refuses the destination (ADR-0116 §13)', async () => {
    failing = { move: Object.assign(new Error('refused'), { data: { data: { code: 'PRODUCT_NOT_IN_TICKET_GROUP' } } }) };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openMove(wrapper);
    await wrapper.get('select#move-product').setValue('p2');
    const form = wrapper.get('[data-part="move-notes"]').element.closest('form')!;
    const reason = form.querySelector('textarea')!;
    reason.value = 'Es de Agenda';
    reason.dispatchEvent(new Event('input'));
    await flushPromises();
    form.dispatchEvent(new Event('submit'));
    await flushPromises();
    expect(wrapper.get('[data-part="move-error"]').text()).toBe(es.errors.PRODUCT_NOT_IN_TICKET_GROUP);
    wrapper.unmount();
  });

  // ADR-0116 §13: a ticket that entered through a portal may only go to the products of that portal, and the dialog says so.
  it('asks only for the products of the portal the ticket entered through and says so, and asks for every product otherwise', async () => {
    changedOnServer = { tk1: { groupId: 'g1', aliasLabel: 'Algo no funciona' } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openMove(wrapper);
    expect(calls.filter((call) => call.url === '/api/ticket-move-targets')).toEqual([{ url: '/api/ticket-move-targets', method: 'GET', query: { groupId: 'g1' } }]);
    expect(wrapper.get('[data-part="move-group-note"]').text()).toBe(es.tickets.move.groupNote);
    wrapper.unmount();
    changedOnServer = {};
    calls = [];
    const plain = mountDetail('tk2');
    await flushPromises();
    await openMove(plain);
    expect(calls.filter((call) => call.url === '/api/ticket-move-targets')).toEqual([{ url: '/api/ticket-move-targets', method: 'GET' }]);
    expect(plain.find('[data-part="move-group-note"]').exists()).toBe(false);
    plain.unmount();
  });

  it('is not offered on a ticket that is already solved', async () => {
    changedOnServer = { tk1: { statusCategory: 'SOLVED' } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await wrapper.get('[data-part="more-actions"]').trigger('click');
    expect(wrapper.find('[data-part="move-to-product"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0095 section 10: «Dividir» chooses where the new ticket opens: this product by default (the split of always, no body), or another one with its topic and a reason.
describe('splitting a message into another product', () => {
  async function openSplit(wrapper: ReturnType<typeof mountDetail>): Promise<void> {
    await wrapper.get('[data-part="split"]').trigger('click');
    await flushPromises();
  }
  const reasonField = (): HTMLTextAreaElement => document.body.querySelector<HTMLTextAreaElement>('[data-part="split-reason"] textarea')!;
  async function writeReason(text: string): Promise<void> {
    reasonField().value = text;
    reasonField().dispatchEvent(new Event('input'));
    await flushPromises();
  }
  const confirm = (wrapper: ReturnType<typeof mountDetail>) => wrapper.get('[data-part="confirm-split"]');

  it('offers this product first, chosen, and the others after it', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openSplit(wrapper);
    const select = wrapper.get('select#split-product');
    expect(select.findAll('option').map((option) => option.text())).toEqual([es.tickets.split.thisProduct, 'Agenda']);
    expect((select.element as HTMLSelectElement).value).toBe('');
    expect(document.body.querySelector('[data-part="split-reason"]')).toBeNull(); // the split of always asks for nothing more
    wrapper.unmount();
  });

  it('splits into another product with the topic and the reason, says the new number and stays on this ticket', async () => {
    toasts.value = [];
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openSplit(wrapper);
    await wrapper.get('select#split-product').setValue('p2');
    expect(confirm(wrapper).attributes('disabled')).toBeDefined(); // the reason is required with another product
    await wrapper.get('select#split-topic').setValue('tp2');
    await writeReason('  Es de Agenda ');
    expect(confirm(wrapper).attributes('disabled')).toBeUndefined();
    await confirm(wrapper).trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.url.endsWith('/split'))).toEqual([{ url: '/api/tickets/tk1/messages/m1/split', method: 'POST', body: { productId: 'p2', topicId: 'tp2', reason: 'Es de Agenda' } }]);
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: es.tickets.toast.splitToProduct.replace('{number}', 'AGE-13') });
    expect(splitDialog(wrapper).open).toBe(false);
    expect(wrapper.emitted('back')).toBeUndefined();
    wrapper.unmount();
  });

  it.each([
    ['TICKET_NOT_MOVABLE', 'DESTINATION_HAS_NO_MAILBOX', es.tickets.move.notMovable.DESTINATION_HAS_NO_MAILBOX],
    ['TICKET_NOT_MODIFIABLE', undefined, es.errors.TICKET_NOT_MODIFIABLE],
    ['PRODUCT_NOT_IN_TICKET_GROUP', undefined, es.errors.PRODUCT_NOT_IN_TICKET_GROUP], // ADR-0116 §13
  ])('says why the API refused (%s %s) in the dialog, with what was typed kept', async (code, reason, text) => {
    toasts.value = [];
    failing = { split: Object.assign(new Error('refused'), { data: { data: { code, ...(reason === undefined ? {} : { reason }) } } }) };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openSplit(wrapper);
    await wrapper.get('select#split-product').setValue('p2');
    await writeReason('Es de Agenda');
    await confirm(wrapper).trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="split-error"]').text()).toBe(text);
    expect(splitDialog(wrapper).open).toBe(true);
    expect((wrapper.get('select#split-product').element as HTMLSelectElement).value).toBe('p2');
    expect(reasonField().value).toBe('Es de Agenda');
    expect(toasts.value.filter((toast) => toast.kind === 'error')).toEqual([]);
    wrapper.unmount();
  });

  it('offers only the products of the portal the ticket entered through, and says so (ADR-0116 §13)', async () => {
    changedOnServer = { tk1: { groupId: 'g1', aliasLabel: 'Algo no funciona' } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openSplit(wrapper);
    expect(calls.filter((call) => call.url === '/api/ticket-move-targets').map((call) => call.query)).toEqual([{ groupId: 'g1' }]);
    expect(wrapper.get('[data-part="split-group-note"]').text()).toBe(es.tickets.move.groupNote);
    wrapper.unmount();
  });

  it('still splits into this product when the list of products cannot be read', async () => {
    failing = { targets: new Error('down') };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openSplit(wrapper);
    expect(wrapper.find('select#split-product').exists()).toBe(false);
    expect(wrapper.find('[data-part="split-retry"]').exists()).toBe(true);
    await confirm(wrapper).trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.url.endsWith('/split'))).toEqual([{ url: '/api/tickets/tk1/messages/m1/split', method: 'POST' }]);
    wrapper.unmount();
  });

  it('reads the list of products again on retry and offers them once it arrives', async () => {
    failing = { targets: new Error('down') };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openSplit(wrapper);
    expect(wrapper.find('select#split-product').exists()).toBe(false);
    failing = {}; // the second read succeeds
    await wrapper.get('[data-part="split-retry"]').trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.url === '/api/ticket-move-targets')).toHaveLength(2);
    expect(wrapper.find('[data-part="split-retry"]').exists()).toBe(false);
    expect(wrapper.get('select#split-product').findAll('option').map((option) => option.text())).toEqual([es.tickets.split.thisProduct, 'Agenda']);
    wrapper.unmount();
  });

  it('offers no other product to who splits without being of the owner help desk', async () => {
    const wrapper = mountDetail('tk6', { ...me, teamIds: ['tech'] });
    await flushPromises();
    await openSplit(wrapper);
    expect(wrapper.find('select#split-product').exists()).toBe(false);
    expect(calls.some((call) => call.url === '/api/ticket-move-targets')).toBe(false);
    wrapper.unmount();
  });

  // A closed ticket offers no split at all (`capabilities.split`); the dialog can still be open when the ticket is read again closed, and a closed original takes no note (the API refuses).
  it('offers no other product once the ticket is read again closed, even to the owner help desk', async () => {
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await openSplit(wrapper);
    expect(wrapper.find('select#split-product').exists()).toBe(true);
    changedOnServer = { tk1: { statusCategory: 'CLOSED' } };
    (wrapper.findComponent(EscalationsPanel).vm as unknown as { $emit: (event: 'changed') => void }).$emit('changed');
    await flushPromises();
    expect(wrapper.find('select#split-product').exists()).toBe(false);
    expect(wrapper.find('[data-part="split-other-product"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="split-retry"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// The page follows the product of the ticket: a link between tickets names no product, and the people, topics and statuses on offer are those of the product in use.
describe('the product of the ticket the detail opened', () => {
  it('is said once per ticket opened, and not again when the ticket is read again', async () => {
    changedOnServer = { tk3: { productId: 'p2' } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.emitted('opened')).toEqual([['p']]);
    (wrapper.findComponent(EscalationsPanel).vm as unknown as { $emit: (event: 'changed') => void }).$emit('changed');
    await flushPromises();
    expect(wrapper.emitted('opened')).toEqual([['p']]);
    await wrapper.setProps({ ticketId: 'tk3' });
    await flushPromises();
    expect(wrapper.emitted('opened')).toEqual([['p'], ['p2']]);
    wrapper.unmount();
  });

  it('is not said for a ticket that could not be read', async () => {
    failing = { ticket: 'tk1' };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.emitted('opened')).toBeUndefined();
    wrapper.unmount();
  });
});

describe('the bulletin of the ticket (ADR-0173 §5)', () => {
  const choose = async (wrapper: ReturnType<typeof mountDetail>, part: string) => {
    await wrapper.get('[data-part="more-actions"]').trigger('click');
    await wrapper.get(`[data-part="${part}"]`).trigger('click');
    await flushPromises();
  };
  const changes = () => calls.filter((call) => call.url.endsWith('/bulletin'));
  const radio = (wrapper: ReturnType<typeof mountDetail>) => wrapper.get('input[type="radio"][value="b1"]');
  const submit = async (wrapper: ReturnType<typeof mountDetail>) => {
    await radio(wrapper).setValue();
    radio(wrapper).element.closest('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
  };

  it('links it from the menu, and takes the link away with no question asked', async () => {
    toasts.value = [];
    const wrapper = mountDetail('tk1');
    await flushPromises();
    expect(wrapper.find('[data-part="ticket-bulletin"]').exists()).toBe(false);
    await choose(wrapper, 'link-bulletin');
    await submit(wrapper);
    expect(changes()).toEqual([{ url: '/api/tickets/tk1/bulletin', method: 'PUT', body: { bulletinId: 'b1' } }]);
    expect(toasts.value.map((toast) => toast.message)).toContain('Ticket vinculado al comunicado');
    expect(wrapper.find('input[type="radio"][value="b1"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="ticket-bulletin"]').text()).toContain('No se puede ingresar a iBuilder');
    await choose(wrapper, 'unlink-bulletin');
    expect(changes().at(-1)).toMatchObject({ body: { bulletinId: null } });
    expect(toasts.value.map((toast) => toast.message)).toContain('Ticket quitado del comunicado');
    expect(wrapper.find('[data-part="ticket-bulletin"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('keeps a refusal in the dialog, and says one of the menu in a toast', async () => {
    toasts.value = [];
    failing = { bulletin: Object.assign(new Error('refused'), { data: { data: { code: 'TICKET_NOT_MODIFIABLE' } } }) };
    changedOnServer = { tk1: { bulletinId: null } };
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await choose(wrapper, 'link-bulletin');
    await submit(wrapper);
    expect(toasts.value).toEqual([]);
    expect(radio(wrapper).element.closest('dialog')!.querySelector('[data-part="error"]')).not.toBeNull();
    wrapper.unmount();

    changedOnServer = { tk1: { bulletinId: 'b1' } };
    cache.invalidate('tk1');
    const linked = mountDetail('tk1');
    await flushPromises();
    await choose(linked, 'unlink-bulletin');
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['error']);
    linked.unmount();
  });

  it('answers from the ticket the ones of its product linked to the same bulletin', async () => {
    changedOnServer = { tk1: { bulletinId: 'b1' } };
    linkedProducts = [{ productId: 'p', productName: 'Portal de obras', count: 3, openCount: 2 }];
    const wrapper = mountDetail('tk1');
    await flushPromises();
    await choose(wrapper, 'reply-linked');
    expect(wrapper.getComponent(CommonReplyDialog).props()).toMatchObject({
      origin: { id: 'tk1' },
      bulletin: { id: 'b1', title: 'No se puede ingresar a iBuilder', productId: 'p', ownerTeamId: ticket().ownerTeamId },
    });
    wrapper.unmount();
  });

  it.each([
    ['when it is the only one of its product', me, [{ productId: 'p', productName: 'Portal de obras', count: 1, openCount: 1 }, { productId: 'p2', productName: 'Agenda', count: 4, openCount: 4 }]],
    ['to who is not in its help desk', { ...me, teamIds: [] }, [{ productId: 'p', productName: 'Portal de obras', count: 3, openCount: 3 }]],
  ])('does not offer it %s', async (_, agent, products) => {
    changedOnServer = { tk1: { bulletinId: 'b1', productAccess: true } };
    linkedProducts = products;
    const wrapper = mountDetail('tk1', agent);
    await flushPromises();
    expect(wrapper.get('[data-part="ticket-bulletin"]').text()).toContain('No se puede ingresar a iBuilder');
    expect(wrapper.getComponent(TicketActions).props('canReplyLinked')).toBe(false);
    wrapper.unmount();
  });
});
