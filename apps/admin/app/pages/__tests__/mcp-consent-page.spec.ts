// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../i18n/locales/es.json';
import ConsentPage from '../oauth/consent.vue';
import ErrorPage from '../oauth/error.vue';

/**
 * ADR-0103 §2, §7, §8 outside Nuxt: the consent of an MCP authorization (sign in first, then the facts and the decision, a full navigation to the client) and its one
 * error page (a reference, never the reason).
 */
const T = 'tXn0aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-AB';
const copy = es.auth.mcp;
type Consent = { status: 'AWAITING_SIGN_IN' | 'AWAITING_CONSENT'; client?: string; clientName: string; redirectHost: string; organizationName: string | null; agentName: string | null; scopes: string[]; expiresAt: string };
const awaitingSignIn: Consent = { status: 'AWAITING_SIGN_IN', clientName: 'Claude', redirectHost: 'claude.ai', organizationName: 'Acme', agentName: null, scopes: ['mcp:tickets'], expiresAt: '2026-11-08T12:10:00.000Z' };
const awaitingConsent: Consent = { ...awaitingSignIn, status: 'AWAITING_CONSENT', agentName: 'Ana Pérez' };
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback?code=c0de&state=st';

let consent: Consent;
let answers: Record<string, unknown>;
let refusals: Record<string, Error>;
let api: ReturnType<typeof vi.fn>;
let assign: ReturnType<typeof vi.fn<(url: string | URL) => void>>;
let navigate: ReturnType<typeof vi.fn>;
let query: Record<string, string>;

const refusal = (reference: string) => Object.assign(new Error('refused'), { data: { data: { code: 'MCP_AUTHORIZATION_FAILED', reference } } });

beforeEach(() => {
  consent = awaitingSignIn;
  answers = { approval: { redirectTo: CLAUDE }, denial: { redirectTo: 'https://claude.ai/api/mcp/auth_callback?error=access_denied&state=st' }, 'sign-in': { location: 'https://accounts.example.com/authorize?state=s1' } };
  refusals = {};
  query = { transaction: T };
  api = vi.fn((url: string) => {
    if (url === '/api/auth/providers') return Promise.resolve([{ name: 'google', label: 'Google Workspace' }, { name: 'backoffice', label: 'Backoffice' }]);
    if (url === `/api/oauth/transactions/${T}`) return refusals.consent === undefined ? Promise.resolve(consent) : Promise.reject(refusals.consent);
    const step = url.split('/').pop() ?? '';
    if (refusals[step] !== undefined) return Promise.reject(refusals[step]);
    if (url.startsWith(`/api/oauth/transactions/${T}/`)) return Promise.resolve(answers[step]);
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  assign = vi.fn<(url: string | URL) => void>();
  navigate = vi.fn(() => Promise.resolve());
  Object.assign(globalThis, { useApi: () => api, definePageMeta: () => undefined, useHead: () => undefined, useRoute: () => ({ query }), navigateTo: navigate });
  vi.spyOn(window.location, 'assign').mockImplementation(assign);
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

async function open() {
  const wrapper = mount(ConsentPage, { attachTo: document.body });
  await flushPromises();
  return wrapper;
}
const posts = (): Array<[unknown, unknown]> =>
  (api.mock.calls as Array<[unknown, { method?: string; body?: unknown } | undefined]>).filter(([, options]) => options?.method === 'POST').map(([url, options]) => [url, options?.body]);

describe('the consent before signing in', () => {
  it('names the client and shows the organization and the host it returns to as facts of one list', async () => {
    const wrapper = await open();
    expect(wrapper.get('h1').text()).toBe('Claude quiere consultar Tasuke Desk como tú');
    expect(wrapper.get('[data-part="kicker"]').text()).toBe(copy.consent.kicker);
    const facts = wrapper.get('[data-part="consent-facts"]');
    expect(facts.element.tagName).toBe('DL');
    expect(facts.findAll('dt').map((term) => term.text())).toEqual([copy.consent.organization, copy.consent.returnsTo]);
    expect(wrapper.get('[data-part="consent-organization"]').text()).toBe('Acme');
    expect(wrapper.get('[data-part="consent-redirect-host"]').text()).toBe('claude.ai');
    wrapper.unmount();
  });

  it('offers the organization’s identity providers like the login page, and no «Permitir» yet', async () => {
    const wrapper = await open();
    const buttons = wrapper.get('[data-part="consent-providers"]').findAll('button');
    expect(buttons.map((button) => button.text())).toEqual(['Continuar con Google Workspace', 'Continuar con Backoffice']);
    expect(wrapper.find('[data-part="consent-allow"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="consent-can"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('starts the sign-in of the transaction with the chosen provider and sends the browser to it', async () => {
    const wrapper = await open();
    await wrapper.get('[data-provider="backoffice"]').trigger('click');
    await flushPromises();
    expect(posts()).toEqual([[`/api/oauth/transactions/${T}/sign-in`, { provider: 'backoffice' }]]);
    expect(assign).toHaveBeenCalledWith('https://accounts.example.com/authorize?state=s1');
    wrapper.unmount();
  });

  it('cancels before signing in: the denial, then the client', async () => {
    const wrapper = await open();
    await wrapper.get('[data-part="consent-cancel"]').trigger('click');
    await flushPromises();
    expect(posts()).toEqual([[`/api/oauth/transactions/${T}/denial`, undefined]]);
    expect(assign).toHaveBeenCalledWith('https://claude.ai/api/mcp/auth_callback?error=access_denied&state=st');
    wrapper.unmount();
  });

  it('names a scope this panel has no words for as a permission it does not know, with its name', async () => {
    consent = { ...awaitingSignIn, status: 'AWAITING_CONSENT', agentName: 'Ana Pérez', scopes: ['mcp:tickets', 'mcp:files' as never] };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual(['ver tus tickets y derivaciones como hechos', 'un permiso que este panel aún no describe (mcp:files)']);
    wrapper.unmount();
  });

  it('names mcp-remote in the panel\'s language (ADR-0133 §1) and every other client by the API name', async () => {
    consent = { ...awaitingSignIn, client: 'mcp-remote', clientName: 'mcp-remote', redirectHost: '127.0.0.1:3335' };
    const wrapper = await open();
    expect(wrapper.get('h1').text()).toBe('mcp-remote (aplicación local) quiere consultar Tasuke Desk como tú');
    wrapper.unmount();

    consent = { ...awaitingSignIn, client: 'claude', clientName: 'Claude Code', redirectHost: 'localhost:53682' };
    const other = await open();
    expect(other.get('h1').text()).toBe('Claude Code quiere consultar Tasuke Desk como tú');
    other.unmount();
  });

  it('says this computer for a client that returns to a loopback address (Claude Code)', async () => {
    consent = { ...awaitingSignIn, clientName: 'Claude Code', redirectHost: 'localhost:53682' };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-redirect-host"]').text()).toBe('esta computadora (localhost:53682)');
    wrapper.unmount();
  });
});

describe('the consent once signed in', () => {
  beforeEach(() => {
    consent = awaitingConsent;
  });

  it('shows who signed in among the facts, what the AI may do in words and what it may not', async () => {
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-facts"]').findAll('dt').map((term) => term.text())).toEqual([copy.consent.organization, copy.consent.as, copy.consent.returnsTo]);
    expect(wrapper.get('[data-part="consent-agent"]').text()).toBe('Ana Pérez');
    expect(wrapper.get('[data-part="consent-can"]').text()).toBe('ver tus tickets y derivaciones como hechos');
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.cannotRead, copy.consent.cannotWrite]);
    expect(wrapper.find('[data-part="consent-providers"]').exists()).toBe(false);
    expect(api).not.toHaveBeenCalledWith('/api/auth/providers');
    wrapper.unmount();
  });

  it('says in words each content scope it asks for (ADR-0104 §2), that a third party processes what it reads, and no longer that it cannot read what people write', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes'] };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual([
      copy.consent.scopes.tickets,
      copy.consent.scopes.conversation,
      copy.consent.scopes['internal-notes'],
    ]);
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.cannotReadDialogue, copy.consent.cannotReadTicketData, copy.consent.cannotReadOther, copy.consent.cannotWrite]);
    expect(wrapper.get('[data-part="consent-content-notice"]').text()).toBe(copy.consent.contentNotice.replace('{client}', 'Claude'));
    wrapper.unmount();
  });

  it.each([
    ['the conversation alone: it still cannot read the internal notes', ['mcp:tickets', 'mcp:conversation'], 'cannotReadNotes'],
    ['the internal notes alone: it still cannot read the conversation', ['mcp:tickets', 'mcp:internal-notes'], 'cannotReadConversation'],
  ] as const)('says what it cannot read for %s', async (_, scopes, missing) => {
    consent = { ...awaitingConsent, scopes: [...scopes] };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([
      copy.consent[missing],
      copy.consent.cannotReadDialogue,
      copy.consent.cannotReadTicketData,
      copy.consent.cannotReadOther,
      copy.consent.cannotWrite,
    ]);
    wrapper.unmount();
  });

  it('says in words the escalation dialogue it asks for, and still that it cannot read the conversation nor the notes it was not given (ADR-0104 §2)', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'mcp:escalation-dialogue'] };
    const wrapper = await open();
    expect(copy.consent.scopes['escalation-dialogue']).toMatch(/\S/); // the words come from the messages, never from this test
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.scopes.tickets, copy.consent.scopes['escalation-dialogue']]);
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([
      copy.consent.cannotReadConversation,
      copy.consent.cannotReadNotes,
      copy.consent.cannotReadTicketData,
      copy.consent.cannotReadOther,
      copy.consent.cannotWrite,
    ]);
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says in words the attachments scope it asks for (ADR-0157 §1), as reading content, and no longer that it cannot see the content of attachments', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'mcp:attachments'] };
    const wrapper = await open();
    expect(copy.consent.scopes.attachments).toBe('leer y descargar los adjuntos de los mensajes que ya puede leer, en su nombre');
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.scopes.tickets, copy.consent.scopes.attachments]);
    const cannot = wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text());
    expect(cannot).toEqual([copy.consent.cannotReadConversation, copy.consent.cannotReadNotes, copy.consent.cannotReadDialogue, copy.consent.cannotReadTicketData, copy.consent.cannotReadOtherWithAttachments, copy.consent.cannotWrite]);
    expect(copy.consent.cannotReadOtherWithAttachments).not.toContain('contenido de los adjuntos');
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(true);
    expect(wrapper.text()).not.toContain('un permiso que este panel aún no describe');
    wrapper.unmount();
  });

  it('says in words the ticket data it asks for, and still that it cannot read the conversation, the notes nor the dialogue (ADR-0104 §2)', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'mcp:ticket-data'] };
    const wrapper = await open();
    expect(copy.consent.scopes['ticket-data']).toBe('ver las etiquetas de los tickets y de sus empresas y los valores de los campos compartidos con integraciones, y filtrar por ellos');
    expect(copy.consent.cannotReadTicketData).toBe('ver las etiquetas ni los campos personalizados de los tickets');
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.scopes.tickets, copy.consent.scopes['ticket-data']]);
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([
      copy.consent.cannotReadConversation,
      copy.consent.cannotReadNotes,
      copy.consent.cannotReadDialogue,
      copy.consent.cannotReadOther,
      copy.consent.cannotWrite,
    ]);
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('names no kind it cannot read once every content scope is asked for, only what never leaves', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'mcp:conversation', 'mcp:internal-notes', 'mcp:escalation-dialogue', 'mcp:ticket-data'] };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.cannotReadOther, copy.consent.cannotWrite]);
    wrapper.unmount();
  });

  it('says in words the reply scope it asks for (ADR-0153 §4, §8), and no longer that it cannot reply, nor that it reads content', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'mcp:reply'] };
    const wrapper = await open();
    expect(copy.consent.scopes.reply).toBe('responder a los clientes en su nombre. Cada respuesta sale con su firma 60 segundos después; mientras tanto, se puede deshacer en el panel');
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.scopes.tickets, copy.consent.scopes.reply]);
    // Replying is not reading content: the facts-only line stays, and the line about writing no longer says «responder».
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.cannotRead, copy.consent.cannotWriteExceptActions]);
    expect(copy.consent.cannotWriteExceptActions).not.toContain('responder');
    // «nada más»: what it may do is the action named above, so «No podrá» does not contradict it.
    expect(copy.consent.cannotWriteExceptActions).toBe('cambiar ni crear nada más');
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['mcp:edit', 'cambiar el estado (nunca a cerrado), el tema, el asignado, la prioridad, las etiquetas y los campos de los tickets en su nombre'],
    ['mcp:note', 'agregar notas internas a los tickets en su nombre'],
    ['mcp:escalate', 'derivar tickets a otros equipos en su nombre'],
    ['mcp:linear', 'crear el issue de Linear de un ticket en su nombre'],
  ])('says in words the %s scope it asks for (ADR-0156 §12), not as a content kind, and names what it still cannot do', async (scope, text) => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', scope] };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.scopes.tickets, text]);
    // Acting is not reading content: the facts-only line stays, the writing line says «nada más», and there is no content notice.
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.cannotRead, copy.consent.cannotWriteExceptActions]);
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('un permiso que este panel aún no describe');
    wrapper.unmount();
  });

  it('lists several action scopes with a content scope, each in words, still naming what it cannot read', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'mcp:conversation', 'mcp:reply', 'mcp:edit', 'mcp:linear'] };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-can"]').findAll('li')).toHaveLength(5);
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([
      copy.consent.cannotReadNotes,
      copy.consent.cannotReadDialogue,
      copy.consent.cannotReadTicketData,
      copy.consent.cannotReadOther,
      copy.consent.cannotWriteExceptActions,
    ]);
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('lists the reply scope beside the content scopes, still naming what it cannot read', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'mcp:conversation', 'mcp:reply'] };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.scopes.tickets, copy.consent.scopes.conversation, copy.consent.scopes.reply]);
    expect(wrapper.get('[data-part="consent-cannot"]').findAll('li').map((item) => item.text())).toEqual([
      copy.consent.cannotReadNotes,
      copy.consent.cannotReadDialogue,
      copy.consent.cannotReadTicketData,
      copy.consent.cannotReadOther,
      copy.consent.cannotWriteExceptActions,
    ]);
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('names a scope it does not know with the generic line, never nothing, and treats it as content with the third-party notice', async () => {
    consent = { ...awaitingConsent, scopes: ['mcp:tickets', 'openid'] };
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-can"]').findAll('li').map((item) => item.text())).toEqual([copy.consent.scopes.tickets, 'un permiso que este panel aún no describe (openid)']);
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('shows no third-party notice for the facts alone', async () => {
    const wrapper = await open();
    expect(wrapper.find('[data-part="consent-content-notice"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('approves and sends the browser, with a full navigation, to the address the BFF answered', async () => {
    const wrapper = await open();
    expect(wrapper.get('[data-part="consent-allow"]').text()).toBe('Permitir');
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    await flushPromises();
    expect(posts()).toEqual([[`/api/oauth/transactions/${T}/approval`, undefined]]);
    expect(assign).toHaveBeenCalledWith(CLAUDE);
    expect(navigate).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('cancels after signing in: the denial, then the client', async () => {
    const wrapper = await open();
    await wrapper.get('[data-part="consent-cancel"]').trigger('click');
    await flushPromises();
    expect(posts()).toEqual([[`/api/oauth/transactions/${T}/denial`, undefined]]);
    expect(assign).toHaveBeenCalledOnce();
    wrapper.unmount();
  });

  it('sends a decision once, however often it is clicked', async () => {
    const wrapper = await open();
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    await wrapper.get('[data-part="consent-cancel"]').trigger('click');
    await flushPromises();
    expect(posts()).toHaveLength(1);
    wrapper.unmount();
  });

  it.each([
    ['another host', 'https://evil.example/api/mcp/auth_callback?code=c0de'],
    ['plain http to a website', 'http://claude.ai/api/mcp/auth_callback?code=c0de'],
    ['a relative address', '/inbox'],
  ])('never sends the browser to %s: the generic error instead', async (_label, redirectTo) => {
    answers.approval = { redirectTo };
    const wrapper = await open();
    await wrapper.get('[data-part="consent-allow"]').trigger('click');
    await flushPromises();
    expect(assign).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({ path: '/oauth/error', query: {} }, { replace: true });
    wrapper.unmount();
  });
});

describe('a failure', () => {
  it('of the read is the one error page, with the reference the BFF answered', async () => {
    refusals.consent = refusal('K7Q29FD4');
    const wrapper = await open();
    expect(navigate).toHaveBeenCalledWith({ path: '/oauth/error', query: { reference: 'K7Q29FD4' } }, { replace: true });
    wrapper.unmount();
  });

  it.each(['approval', 'denial'])('of the %s is the one error page', async (step) => {
    consent = awaitingConsent;
    refusals[step] = refusal('ABCD2345');
    const wrapper = await open();
    await wrapper.get(step === 'approval' ? '[data-part="consent-allow"]' : '[data-part="consent-cancel"]').trigger('click');
    await flushPromises();
    expect(navigate).toHaveBeenCalledWith({ path: '/oauth/error', query: { reference: 'ABCD2345' } }, { replace: true });
    expect(assign).not.toHaveBeenCalled();
    wrapper.unmount();
  });

  it('of the sign-in start is the one error page', async () => {
    refusals['sign-in'] = refusal('ABCD2345');
    const wrapper = await open();
    await wrapper.get('[data-provider="google"]').trigger('click');
    await flushPromises();
    expect(navigate).toHaveBeenCalledWith({ path: '/oauth/error', query: { reference: 'ABCD2345' } }, { replace: true });
    wrapper.unmount();
  });

  it.each([
    ['a relative address', '/inbox'],
    ['a script address', 'javascript:alert(1)'],
    ['plain http to a website', 'http://accounts.example.com/authorize?state=s1'],
  ])('of a sign-in start that answers %s is the one error page, never a navigation there', async (_label, location) => {
    answers['sign-in'] = { location };
    const wrapper = await open();
    await wrapper.get('[data-provider="google"]').trigger('click');
    await flushPromises();
    expect(assign).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({ path: '/oauth/error', query: {} }, { replace: true });
    wrapper.unmount();
  });

  it('leaves every choice disabled once a step failed: the page is on its way to the error', async () => {
    refusals['sign-in'] = refusal('ABCD2345');
    navigate.mockReturnValue(new Promise<void>(() => undefined)); // the navigation to the error page never ends here
    const wrapper = await open();
    await wrapper.get('[data-provider="google"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('button').every((button) => button.attributes('disabled') !== undefined)).toBe(true);
    wrapper.unmount();
  });

  it.each([
    ['no transaction', {}],
    ['a transaction that is not one', { transaction: 'short' }],
  ])('with %s in the address is the one error page, without asking the BFF', async (_label, address) => {
    query = address;
    const wrapper = await open();
    expect(api).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({ path: '/oauth/error', query: {} }, { replace: true });
    wrapper.unmount();
  });

  it('never carries a reference that is not one of the BFF’s', async () => {
    refusals.consent = refusal('<b>CSRF_MISMATCH</b>');
    const wrapper = await open();
    expect(navigate).toHaveBeenCalledWith({ path: '/oauth/error', query: {} }, { replace: true });
    wrapper.unmount();
  });
});

describe('the error page of an MCP authorization', () => {
  const show = (address: Record<string, string>) => {
    query = address;
    return mount(ErrorPage, { attachTo: document.body });
  };

  it('says one thing for every failure, with Tasu fixing, and what to do next', () => {
    const wrapper = show({ reference: 'K7Q29FD4' });
    expect(wrapper.get('h1').text()).toBe(copy.error.title);
    const notice = wrapper.get('[data-part="mcp-error"]');
    expect(notice.attributes('role')).toBe('alert');
    expect(notice.text()).toContain(copy.error.noticeTitle);
    expect(notice.text()).toContain(copy.error.text);
    expect(wrapper.find('button').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['the panel’s reference, in two groups', 'K7Q29FD4', 'Referencia: K7Q2 9FD4'],
    ['the API’s reference, in groups of four like the panel’s', 'aB3_x-9QwErT', 'Referencia: aB3_ x-9Q wErT'],
  ])('shows %s', (_label, reference, text) => {
    const wrapper = show({ reference });
    expect(wrapper.get('[data-part="mcp-error-reference"]').text()).toBe(text);
    wrapper.unmount();
  });

  it.each(['<script>', 'CSRF_MISMATCH', 'k7q29fd4', 'a'.repeat(40)])('shows no reference for %s, and never the address’s other words', (reference) => {
    const wrapper = show({ reference, reason: 'BROWSER_MISMATCH' });
    expect(wrapper.find('[data-part="mcp-error-reference"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain('MISMATCH');
    expect(wrapper.text()).not.toContain(reference);
    wrapper.unmount();
  });
});
