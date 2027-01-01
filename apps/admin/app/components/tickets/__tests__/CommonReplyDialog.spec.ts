// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMe, CommonReply, CommonReplyTicket, Escalation, RelatedTicket, TicketListItem } from '@tasuke/sdk';
import { escalation as anEscalation } from '../../escalations/__tests__/fixtures';
import es from '../../../../i18n/locales/es.json';
import { contentOfPlainText } from '../../../utils/rich-text';
import RichTextEditor from '../../editor/RichTextEditor.vue';
import AttachmentPicker from '../AttachmentPicker.vue';
import CommonReplyDialog from '../CommonReplyDialog.vue';
import { lookup, ticket } from './fixtures';

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body?: unknown;
}

const me: AgentMe = { kind: 'AGENT', id: 'a1', displayName: 'Ada Agent', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['team1'], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' } };
const related = (id: string, overrides: Partial<RelatedTicket> = {}): RelatedTicket => ({ id, number: `IBU-${id}`, subject: `Asunto ${id}`, statusId: 's-prog', statusCategory: 'OPEN', assigneeId: null, discard: null, relatedAt: '2026-10-21T10:00:00.000Z', ...overrides });
const outcome = (ticketId: string, overrides: Partial<CommonReplyTicket> = {}): CommonReplyTicket => ({ ticketId, status: 'PENDING', messageId: null, code: null, deliveryStatus: null, ...overrides });
const record = (overrides: Partial<CommonReply> = {}): CommonReply => ({
  id: 'cr1',
  status: 'PREPARING',
  group: { kind: 'RELATED', ticketId: 'tk1' },
  authorId: 'a1',
  body: 'Ya está resuelto',
  bodyFormat: 'MARKDOWN',
  attachmentIds: [],
  requestedAt: '2026-10-21T12:00:00.000Z',
  sendAt: null,
  tickets: [outcome('tk1'), outcome('tk2')],
  ...overrides,
});

let calls: Call[];
let relatedItems: RelatedTicket[];
let reads: CommonReply[];
let cancelled: CommonReply;
let settings: { signature: string | null; undoWindowSeconds: number };
/** When set, how a progress read or the send answers (a test holds or fails it). */
let progressRead: (() => Promise<CommonReply>) | undefined;
/** The escalation as the API answers it when the dialog reads it again (ADR-0076 §3: «Responder a todos los tickets»). */
let escalationRead: Escalation;
let sendAnswer: (() => Promise<unknown>) | undefined;
/** The tickets linked to the bulletin, the oldest first, as the list of tickets gives them: 100 by page. */
let linkedItems: TicketListItem[];
beforeEach(() => {
  linkedItems = [];
  escalationRead = anEscalation({
    ownerTeamId: 'team1',
    originTicketId: 'tk7',
    ticketIds: ['tk7', 'tk8', 'tk9', 'tk10', 'tk11'],
    tickets: [
      { id: 'tk7', number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No exporta', priority: 'HIGH', statusCategory: 'OPEN', discarded: false },
      { id: 'tk8', number: 'IBU-8', subject: null, excerpt: 'Tampoco exporta', priority: 'NORMAL', statusCategory: 'SOLVED', discarded: false },
      { id: 'tk9', number: 'IBU-9', subject: 'Cerrado', excerpt: 'x', priority: 'NORMAL', statusCategory: 'CLOSED', discarded: false },
      { id: 'tk10', number: 'IBU-10', subject: 'Spam', excerpt: 'x', priority: 'NORMAL', statusCategory: null, discarded: true },
      { id: 'tk11', number: 'IBU-11', subject: 'Espera', excerpt: 'x', priority: 'NORMAL', statusCategory: 'WAITING_CUSTOMER', discarded: false },
    ],
  });
  progressRead = undefined;
  sendAnswer = undefined;
  calls = [];
  relatedItems = [related('tk2'), related('tk3', { statusCategory: 'SOLVED' }), related('tk4', { statusCategory: 'CLOSED' }), related('tk5', { discard: { reason: 'SPAM', discardedAt: '2026-10-20T10:00:00.000Z' } })];
  reads = [record()];
  cancelled = record({ status: 'CANCELLED', tickets: [outcome('tk1', { status: 'CANCELLED' }), outcome('tk2', { status: 'CANCELLED' })] });
  settings = { signature: '{{agent.displayName}} · {{product.name}} · {{ticket.number}}', undoWindowSeconds: 10 };
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    const method = options?.method ?? 'GET';
    calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }) });
    if (url.endsWith('/related-tickets')) return Promise.resolve({ items: relatedItems });
    if (url === '/api/escalations/e1') return Promise.resolve(escalationRead);
    if (url.startsWith('/api/tickets?')) {
      const query = new URL(url, 'http://panel').searchParams;
      const [from, limit] = [Number(query.get('cursor') ?? 0), Number(query.get('limit'))];
      return Promise.resolve({ items: linkedItems.slice(from, from + limit), nextCursor: from + limit < linkedItems.length ? String(from + limit) : null });
    }
    if (url.endsWith('/reply-settings')) return Promise.resolve({ customerLanguage: 'es', quoteMode: 'NONE', senderName: 'AGENT_AND_PRODUCT', ...settings });
    if (url === '/api/common-replies') return sendAnswer?.() ?? Promise.resolve({ id: 'cr1' });
    if (url.endsWith('/cancel')) return Promise.resolve(cancelled);
    if (progressRead !== undefined) return progressRead();
    return Promise.resolve(reads.length > 1 ? reads.shift() : reads[0]);
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const dialog = (props: Record<string, unknown> = {}) =>
  mount(CommonReplyDialog, { props: { open: true, origin: ticket({ statusCategory: 'OPEN' }), me, lookup, productName: 'Portal de obras', ...props }, attachTo: document.body });
const checkbox = (wrapper: ReturnType<typeof dialog>, id: string) => wrapper.find(`[data-recipient="${id}"] input[type="checkbox"]`);

type Dialog = ReturnType<typeof dialog>;
const editorOf = (wrapper: Dialog): Editor => (wrapper.findComponent(RichTextEditor).vm as unknown as { editor: Editor }).editor;
/** The markdown the visual editor holds (ADR-0087 §4). */
const bodyOf = (wrapper: Dialog): string => (wrapper.findComponent(RichTextEditor).vm as unknown as { state: { markdown: string } }).state.markdown;
/** The agent writes in the visual editor, as they would type it. */
async function write(wrapper: Dialog, text: string): Promise<void> {
  editorOf(wrapper).commands.setContent(contentOfPlainText(text), { emitUpdate: true });
  await flushPromises();
}

async function send(wrapper: ReturnType<typeof dialog>): Promise<void> {
  await write(wrapper, 'Ya está resuelto');
  await wrapper.get('form').trigger('submit');
  await flushPromises();
}

describe('who receives a common reply (ADR-0076 §3)', () => {
  it('lists exactly the tickets of the group: the origin ticket first, then its related tickets', async () => {
    const wrapper = dialog();
    await flushPromises();
    expect(calls.map((call) => call.url)).toEqual(expect.arrayContaining(['/api/tickets/tk1/related-tickets', '/api/products/p/reply-settings']));
    expect(wrapper.findAll('[data-recipient]').map((row) => row.attributes('data-recipient'))).toEqual(['tk1', 'tk2', 'tk3', 'tk4', 'tk5']);
    expect(wrapper.get('[data-recipient="tk1"]').text()).toContain(es.tickets.commonReply.origin);
    wrapper.unmount();
  });

  it('checks the open tickets, leaves a solved one unchecked with why, and shows a closed or discarded one without a checkbox', async () => {
    const wrapper = dialog();
    await flushPromises();
    expect((checkbox(wrapper, 'tk1').element as HTMLInputElement).checked).toBe(true);
    expect((checkbox(wrapper, 'tk2').element as HTMLInputElement).checked).toBe(true);
    expect((checkbox(wrapper, 'tk3').element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.get('[data-recipient="tk3"]').text()).toContain(es.tickets.commonReply.reason.solved);
    expect(checkbox(wrapper, 'tk4').exists()).toBe(false);
    expect(wrapper.get('[data-recipient="tk4"]').text()).toContain(es.tickets.commonReply.reason.closed);
    expect(checkbox(wrapper, 'tk5').exists()).toBe(false);
    expect(wrapper.get('[data-recipient="tk5"]').text()).toContain(es.tickets.commonReply.reason.discarded);
    wrapper.unmount();
  });

  it('previews the signature of the product, says each customer gets only their own copy, and warns when the product sends without a window', async () => {
    settings = { signature: '{{agent.displayName}} · {{product.name}} · {{ticket.number}}', undoWindowSeconds: 0 };
    const wrapper = dialog();
    await flushPromises();
    expect(wrapper.get('[data-part="common-reply-signature"]').text()).toContain(`Ada Agent · Portal de obras · ${es.tickets.commonReply.eachNumber}`);
    expect(wrapper.get('[data-part="common-reply-privacy"]').text()).toBe(es.tickets.commonReply.privacy);
    expect(wrapper.get('[data-part="common-reply-no-window"]').text()).toBe(es.tickets.commonReply.noWindow);
    wrapper.unmount();
  });

  it('sends one public text to the tickets checked, a solved one only when the agent checks it', async () => {
    const wrapper = dialog();
    await flushPromises();
    await checkbox(wrapper, 'tk3').setValue(true);
    await send(wrapper);
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/common-replies', method: 'POST', body: { group: { kind: 'RELATED', ticketId: 'tk1' }, ticketIds: ['tk1', 'tk2', 'tk3'], body: 'Ya está resuelto' } });
    wrapper.unmount();
  });

  it('says in words why the API refused the tickets, and keeps the text', async () => {
    const api = vi.fn((url: string, options?: { method?: string }) => {
      if (url.endsWith('/related-tickets')) return Promise.resolve({ items: relatedItems });
      if (url.endsWith('/reply-settings')) return Promise.resolve({ signature: null, undoWindowSeconds: 10 });
      if (options?.method === 'POST') return Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'COMMON_REPLY_TICKETS_REFUSED', reason: 'CLOSED' } } }));
      return Promise.resolve(record());
    });
    Object.assign(globalThis, { useApi: () => api });
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    expect(wrapper.get('[data-part="common-reply-error"]').text()).toBe(es.tickets.commonReply.refused.CLOSED);
    expect(bodyOf(wrapper)).toBe('Ya está resuelto');
    wrapper.unmount();
  });
});

// ADR-0087 §3, T11: a common reply is written in the same visual editor and sent as markdown of the subset, with the product's signature as it will read.
describe('the text of a common reply in the visual editor', () => {
  it('sends the markdown the editor writes, and nothing over the 25,000 characters of the API', async () => {
    const wrapper = dialog();
    await flushPromises();
    expect(wrapper.find('[data-part="common-reply-body"] textarea').exists()).toBe(false);
    await write(wrapper, 'Ya está resuelto');
    editorOf(wrapper).chain().selectAll().toggleBold().run();
    await flushPromises();
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')?.body).toMatchObject({ body: '**Ya está resuelto**' });
    wrapper.unmount();
    const long = dialog();
    await flushPromises();
    await write(long, 'x'.repeat(25_001));
    expect(long.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    long.unmount();
  });

  it('offers images and files in the text, uploaded to the origin ticket', async () => {
    const wrapper = dialog();
    await flushPromises();
    expect(wrapper.find('[data-part="common-reply-body"] [data-tool="image"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it.each([
    ['CLEAN', true],
    ['UNSCANNABLE', false],
  ] as const)('draws an image of the reply whose scan said %s: %s (ADR-0193 §4)', async (scanStatus, drawn) => {
    const image = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e6f';
    const wrapper = dialog();
    await flushPromises();
    const picker = wrapper.getComponent(AttachmentPicker).vm as unknown as { seed: (copies: { id: string; fileName: string; size: number; scanStatus: string }[]) => void };
    picker.seed([{ id: image, fileName: 'captura.png', size: 3, scanStatus }]);
    editorOf(wrapper).commands.setContent({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'attachmentImage', attrs: { attachmentId: image, alt: 'captura' } }] }] });
    await flushPromises();
    expect(wrapper.get('[data-part="common-reply-body"]').find('img[data-attachment-id]').exists()).toBe(drawn);
    wrapper.unmount();
  });

  it('previews a markdown signature with its formatting, its values as literal text and its images from the product', async () => {
    const LOGO = '0195f3a8-7c1e-7b2a-9d4e-1a2b3c4d5e72';
    settings = { signature: `**{{agent.displayName}}** · {{product.name}} ![logo](attachment:${LOGO})`, undoWindowSeconds: 10 };
    const wrapper = dialog({ productName: 'Obras **[beta]**' });
    await flushPromises();
    const signature = wrapper.get('[data-part="common-reply-signature"]');
    expect(signature.get('strong').text()).toBe('Ada Agent');
    expect(signature.text()).toContain('Obras **[beta]**');
    expect(signature.get('img').attributes('src')).toBe(`/api/products/p/reply-settings/signature-attachments/${LOGO}?disposition=inline`);
    wrapper.unmount();
  });

  it('says in words why the API refused the markdown, and keeps the text', async () => {
    sendAnswer = () => Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'INVALID_MESSAGE_MARKDOWN', reason: 'LINK_SCHEME_NOT_ALLOWED' } } }));
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    expect(wrapper.get('[data-part="common-reply-error"]').text()).toBe(es.tickets.editor.reasons.LINK_SCHEME_NOT_ALLOWED);
    expect(bodyOf(wrapper)).toBe('Ya está resuelto');
    wrapper.unmount();
  });
});

describe('after sending (ADR-0076 §5)', () => {
  it('shows where the reply of each ticket is, with one undo while the shared window is open', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-10-21T12:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    reads = [record({ status: 'RELEASED', sendAt: '2026-10-21T12:00:15.000Z', tickets: [outcome('tk1', { status: 'PREPARED', messageId: 'm1', deliveryStatus: 'SCHEDULED' }), outcome('tk2', { status: 'SKIPPED', code: 'MAILBOX_READ_ONLY' })] })];
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    expect(wrapper.get('[data-common-reply-ticket="tk1"]').attributes('data-outcome')).toBe('PREPARED');
    expect(wrapper.get('[data-common-reply-ticket="tk2"]').text()).toContain(es.tickets.commonReply.skip.MAILBOX_READ_ONLY);
    expect(wrapper.findAll('[data-part="common-undo"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('hides the undo once the shared instant passed, and while nothing can be undone', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-10-21T12:00:20.000Z'), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    reads = [record({ status: 'RELEASED', sendAt: '2026-10-21T12:00:15.000Z', tickets: [outcome('tk1', { status: 'PREPARED', messageId: 'm1', deliveryStatus: 'SENDING' }), outcome('tk2', { status: 'SENT', messageId: 'm2' })] })];
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    expect(wrapper.find('[data-part="common-undo"]').exists()).toBe(false);
    expect(wrapper.get('[data-common-reply-ticket="tk1"]').text()).toContain(es.tickets.commonReply.outcome.SENDING);
    wrapper.unmount();
  });

  it('undoes the whole send with one press, and offers to send it again', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-10-21T12:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    reads = [record()];
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    await wrapper.get('[data-part="common-undo"]').trigger('click');
    await flushPromises();
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.url)).toEqual(['/api/common-replies', '/api/common-replies/cr1/cancel']);
    expect(wrapper.findAll('[data-common-reply-ticket]').map((row) => row.attributes('data-outcome'))).toEqual(['CANCELLED', 'CANCELLED']);
    expect(wrapper.find('[data-part="common-undo"]').exists()).toBe(false);
    await wrapper.get('[data-part="common-send-again"]').trigger('click');
    expect(bodyOf(wrapper)).toBe('Ya está resuelto');
    wrapper.unmount();
  });

  it('says a failed common reply went to nobody and offers to send it again', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-10-21T12:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    reads = [record({ status: 'FAILED', tickets: [outcome('tk1', { status: 'CANCELLED', messageId: 'm1' }), outcome('tk2', { status: 'CANCELLED', messageId: 'm2' })] })];
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    expect(wrapper.get('[data-part="common-reply-status"]').text()).toBe(es.tickets.commonReply.status.FAILED);
    expect(wrapper.find('[data-part="common-send-again"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('reads the progress every two seconds and stops once every ticket has its outcome', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-10-21T12:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const sent = record({ status: 'RELEASED', sendAt: '2026-10-21T12:00:06.000Z', tickets: [outcome('tk1', { status: 'SENT', messageId: 'm1' }), outcome('tk2', { status: 'SENT', messageId: 'm2' })] });
    reads = [record(), record({ status: 'RELEASED', sendAt: '2026-10-21T12:00:06.000Z', tickets: [outcome('tk1', { status: 'PREPARED', messageId: 'm1' }), outcome('tk2', { status: 'PREPARED', messageId: 'm2' })] }), sent];
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    const progressReads = (): number => calls.filter((call) => call.url === '/api/common-replies/cr1').length;
    expect(progressReads()).toBe(1);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(progressReads()).toBe(3);
    expect(wrapper.findAll('[data-common-reply-ticket]').map((row) => row.attributes('data-outcome'))).toEqual(['SENT', 'SENT']);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(progressReads()).toBe(3);
    wrapper.unmount();
  });
});

/** A promise the test settles when it wants. */
function held<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('the progress as it moves', () => {
  const FAKE = { now: Date.parse('2026-10-21T12:00:05.000Z'), toFake: ['Date', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] } as const;
  const progressReads = (): number => calls.filter((call) => call.url === '/api/common-replies/cr1').length;

  it('never lets a read that started before the undo answered overwrite the undone send', async () => {
    vi.useFakeTimers({ ...FAKE, toFake: [...FAKE.toFake] });
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    const late = held<CommonReply>();
    progressRead = () => late.promise;
    await vi.advanceTimersByTimeAsync(2000);
    expect(progressReads()).toBe(2);
    await wrapper.get('[data-part="common-undo"]').trigger('click');
    await flushPromises();
    late.resolve(record());
    await flushPromises();
    expect(wrapper.findAll('[data-common-reply-ticket]').map((row) => row.attributes('data-outcome'))).toEqual(['CANCELLED', 'CANCELLED']);
    expect(wrapper.get('[data-part="common-reply-status"]').text()).toBe(es.tickets.commonReply.status.CANCELLED);
    wrapper.unmount();
  });

  it('never lets a read that is still preparing replace an undone send', async () => {
    vi.useFakeTimers({ ...FAKE, toFake: [...FAKE.toFake] });
    cancelled = record({ status: 'CANCELLED', tickets: [outcome('tk1', { status: 'PREPARED', messageId: 'm1', deliveryStatus: 'SENDING' }), outcome('tk2', { status: 'CANCELLED' })] });
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    await wrapper.get('[data-part="common-undo"]').trigger('click');
    await flushPromises();
    progressRead = () => Promise.resolve(record());
    await vi.advanceTimersByTimeAsync(2000);
    expect(progressReads()).toBeGreaterThan(1);
    expect(wrapper.get('[data-part="common-reply-status"]').text()).toBe(es.tickets.commonReply.status.CANCELLED);
    expect(wrapper.find('[data-part="common-undo"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('reads nothing more once the dialog is gone, even when the send answers after', async () => {
    vi.useFakeTimers({ ...FAKE, toFake: [...FAKE.toFake] });
    const answer = held<unknown>();
    sendAnswer = () => answer.promise;
    const wrapper = dialog();
    await flushPromises();
    await send(wrapper);
    wrapper.unmount();
    answer.resolve({ id: 'cr1' });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(progressReads()).toBe(0);
  });

  it('stops reading after the progress failed several times in a row, says so and offers to try again', async () => {
    vi.useFakeTimers({ ...FAKE, toFake: [...FAKE.toFake] });
    const wrapper = dialog();
    await flushPromises();
    progressRead = () => Promise.reject(new Error('offline'));
    await send(wrapper);
    await vi.advanceTimersByTimeAsync(20_000);
    const failed = progressReads();
    expect(failed).toBe(5);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(progressReads()).toBe(failed);
    expect(wrapper.get('[data-part="common-reply-error"]').text()).toBe(es.tickets.commonReply.progressLost);
    progressRead = () => Promise.resolve(record({ status: 'CANCELLED', tickets: [outcome('tk1', { status: 'CANCELLED' }), outcome('tk2', { status: 'CANCELLED' })] }));
    await wrapper.get('[data-part="common-progress-retry"]').trigger('click');
    await flushPromises();
    expect(progressReads()).toBe(failed + 1);
    expect(wrapper.find('[data-part="common-reply-error"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="common-reply-status"]').text()).toBe(es.tickets.commonReply.status.CANCELLED);
    wrapper.unmount();
  });
});

describe('«Responder a todos los tickets» of an escalation (ADR-0076 §3, §8)', () => {
  const fromEscalation = () =>
    mount(CommonReplyDialog, { props: { open: true, escalation: anEscalation({ id: 'e1', ownerTeamId: 'team1', ticketIds: ['tk7'] }), me, lookup, productName: 'Portal de obras' }, attachTo: document.body });

  it('reads the escalation again and lists its linked tickets: the origin first, open ones checked, a solved one unchecked, a closed or discarded one without a checkbox', async () => {
    const wrapper = fromEscalation();
    await flushPromises();
    expect(calls.map((call) => call.url)).toEqual(expect.arrayContaining(['/api/escalations/e1', '/api/products/p/reply-settings']));
    expect(calls.some((call) => call.url.endsWith('/related-tickets'))).toBe(false);
    expect(wrapper.text()).toContain(es.tickets.commonReply.escalation.title);
    expect(wrapper.findAll('[data-recipient]').map((row) => row.attributes('data-recipient'))).toEqual(['tk7', 'tk8', 'tk9', 'tk10', 'tk11']);
    expect(wrapper.get('[data-recipient="tk7"]').text()).toContain(es.tickets.commonReply.escalation.origin);
    expect((checkbox(wrapper, 'tk7').element as HTMLInputElement).checked).toBe(true);
    expect((checkbox(wrapper, 'tk8').element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.get('[data-recipient="tk8"]').text()).toContain(es.tickets.commonReply.reason.solved);
    expect(checkbox(wrapper, 'tk9').exists()).toBe(false);
    expect(checkbox(wrapper, 'tk10').exists()).toBe(false);
    expect(wrapper.get('[data-recipient="tk10"]').text()).toContain(es.tickets.commonReply.reason.discarded);
    expect((checkbox(wrapper, 'tk11').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it('labels as origin only the first linked ticket, the one the files go to, and not the first one it can name', async () => {
    escalationRead = { ...escalationRead, ticketIds: ['gone', ...escalationRead.ticketIds] };
    const wrapper = fromEscalation();
    await flushPromises();
    expect(wrapper.get('[data-recipient="tk7"]').text()).not.toContain(es.tickets.commonReply.escalation.origin);
    expect(wrapper.text()).not.toContain(es.tickets.commonReply.escalation.origin);
    wrapper.unmount();
  });

  it('offers neither the send nor the files when the escalation has no linked tickets', async () => {
    escalationRead = { ...escalationRead, ticketIds: [], tickets: [] };
    const wrapper = mount(CommonReplyDialog, { props: { open: true, escalation: anEscalation({ id: 'e1', ownerTeamId: 'team1', ticketIds: [] }), me, lookup, productName: 'Portal de obras' }, attachTo: document.body });
    await flushPromises();
    expect(wrapper.text()).toContain(es.tickets.commonReply.escalation.empty);
    // Inside the dialog the empty state stays plain: no card, no Tasu.
    expect(wrapper.get('.state--empty').classes()).not.toContain('state--card');
    expect(wrapper.find('[data-part="tasu"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="attachments"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="common-reply-body"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="submit"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('sends to the escalation group the tickets checked', async () => {
    const wrapper = fromEscalation();
    await flushPromises();
    await send(wrapper);
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/common-replies', method: 'POST', body: { group: { kind: 'ESCALATION', escalationId: 'e1' }, ticketIds: ['tk7', 'tk11'], body: 'Ya está resuelto' } });
    wrapper.unmount();
  });
});

// ADR-0173 §5: «La respuesta común suma un grupo: los tickets de un producto vinculados a un comunicado.»
describe('a common reply to the tickets of a product linked to a bulletin', () => {
  const words = es.tickets.commonReply.bulletin;
  const bulletin = { id: 'b1', title: 'No se puede ingresar a iBuilder', productId: 'p', ownerTeamId: 'team1' };
  const linked = (id: string, over: Partial<TicketListItem> = {}) => ({ id, number: `IBU-${id}`, subject: `Asunto ${id}`, excerpt: 'x', productId: 'p', statusCategory: 'OPEN', ...over }) as TicketListItem;
  const many = (count: number) => Array.from({ length: count }, (_, index) => linked(`l${String(index + 1)}`));
  const open = async (props: Record<string, unknown> = {}) => {
    const wrapper = dialog({ origin: undefined, bulletin, ...props });
    await flushPromises();
    return wrapper;
  };
  const shown = (wrapper: Dialog) => wrapper.findAll('[data-recipient]').map((row) => row.attributes('data-recipient'));
  const sent = () => calls.find((call) => call.method === 'POST')?.body as { group: unknown; ticketIds: string[]; body: string };
  const go = async (wrapper: Dialog, part: string) => {
    await wrapper.get(`[data-part="${part}"]`).trigger('click');
    await flushPromises();
  };

  it('lists them from the oldest, says of which product and bulletin, and goes to the ones checked, with the files on the oldest', async () => {
    linkedItems = [linked('l1'), linked('l2', { statusCategory: 'SOLVED' }), linked('l3', { statusCategory: 'CLOSED' }), linked('l4', { statusCategory: 'WAITING_CUSTOMER' })];
    const wrapper = await open();
    expect(calls.filter((call) => call.url.startsWith('/api/tickets')).map((call) => call.url)).toEqual(['/api/tickets?bulletinId=b1&productId=p&sort=oldest&limit=100']);
    expect(wrapper.get('h2').text()).toBe(words.title);
    expect(wrapper.text()).toContain('Reciben la respuesta los tickets de Portal de obras vinculados a «No se puede ingresar a iBuilder».');
    expect(shown(wrapper)).toEqual(['l1', 'l2', 'l3', 'l4']);
    expect(wrapper.text()).not.toContain(words.origin);
    expect(wrapper.find('[data-part="common-reply-batch"]').exists()).toBe(false);
    expect(wrapper.getComponent(AttachmentPicker).props('ticketId')).toBe('l1');
    await send(wrapper);
    expect(sent()).toEqual({ group: { kind: 'BULLETIN', bulletinId: 'b1', ticketId: 'l1' }, ticketIds: ['l1', 'l4'], body: 'Ya está resuelto' });
    wrapper.unmount();
  });

  it('is written from the ticket it was opened from, which goes first', async () => {
    linkedItems = [linked('l1'), linked('tk1'), linked('l2')];
    const wrapper = await open({ origin: ticket({ statusCategory: 'OPEN' }) });
    expect(shown(wrapper)).toEqual(['tk1', 'l1', 'l2']);
    expect(wrapper.get('[data-recipient="tk1"]').text()).toContain(words.origin);
    expect(wrapper.getComponent(AttachmentPicker).props('ticketId')).toBe('tk1');
    await send(wrapper);
    expect(sent()).toMatchObject({ group: { kind: 'BULLETIN', bulletinId: 'b1', ticketId: 'tk1' }, ticketIds: ['tk1', 'l1', 'l2'] });
    wrapper.unmount();
  });

  it('has room for that ticket however many are older', async () => {
    linkedItems = [...many(250), linked('tk1')];
    const wrapper = await open({ origin: ticket({ statusCategory: 'OPEN' }) });
    expect(shown(wrapper)).toEqual(['tk1', ...many(199).map((row) => row.id)]);
    await go(wrapper, 'batch-next');
    expect(shown(wrapper)).toEqual(many(250).slice(199).map((row) => row.id));
    await send(wrapper);
    expect(sent().group).toEqual({ kind: 'BULLETIN', bulletinId: 'b1', ticketId: 'tk1' });
    wrapper.unmount();
  });

  it('says there is nobody to reply to when none is linked any more', async () => {
    const wrapper = await open();
    expect(wrapper.text()).toContain('Este comunicado ya no tiene tickets de Portal de obras vinculados: no hay a quién responder.');
    expect(wrapper.find('[data-part="submit"]').exists()).toBe(false);
    wrapper.unmount();
  });

  // ADR-0173 §5: «hay hasta 200 por envío». The ones answered stay open, so a second send has to find the next ones by itself.
  it('goes 200 at a time from the oldest, there and back, keeping the text and where the files are', async () => {
    linkedItems = many(250);
    const wrapper = await open();
    expect(shown(wrapper)).toHaveLength(200);
    expect(wrapper.get('[data-part="common-reply-batch"]').text()).toContain('Cada envío llega a 200 tickets como máximo.');
    expect(wrapper.find('[data-part="batch-previous"]').exists()).toBe(false);
    await write(wrapper, 'Ya está resuelto');

    await go(wrapper, 'batch-next');
    expect(shown(wrapper)).toEqual(many(250).slice(200).map((row) => row.id));
    expect(wrapper.find('[data-part="batch-next"]').exists()).toBe(false);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(sent()).toEqual({ group: { kind: 'BULLETIN', bulletinId: 'b1', ticketId: 'l1' }, ticketIds: many(250).slice(200).map((row) => row.id), body: 'Ya está resuelto' });
    wrapper.unmount();

    const again = await open();
    await go(again, 'batch-next');
    await go(again, 'batch-previous');
    expect(shown(again)[0]).toBe('l1');
    expect(shown(again)).toHaveLength(200);
    again.unmount();
  });
});
