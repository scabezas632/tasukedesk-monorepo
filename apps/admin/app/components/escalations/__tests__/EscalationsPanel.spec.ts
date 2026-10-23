// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentMe, AgentTicketView, Escalation } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { toasts } from '../../../utils/toasts';
import { ticket } from '../../tickets/__tests__/fixtures';
import EscalationsPanel from '../EscalationsPanel.vue';
import { escalation, helpDesk, lookup, question, specialist } from './fixtures';

interface Call {
  readonly url: string;
  readonly method: string;
  readonly body?: unknown;
}

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
let calls: Call[];
let stored: Escalation[];
let refuse: string | undefined;

beforeEach(() => {
  calls = [];
  stored = [];
  refuse = undefined;
  toasts.value = [];
  const api = vi.fn((url: string, options?: { method?: string; body?: unknown }) => {
    calls.push({ url, method: options?.method ?? 'GET', ...(options?.body === undefined ? {} : { body: options.body }) });
    if ((options?.method ?? 'GET') === 'GET') return Promise.resolve({ items: stored });
    if (refuse !== undefined) return Promise.reject(Object.assign(new Error(refuse), { data: { data: { code: refuse } } }));
    if (url.endsWith('/escalations')) stored = [escalation()];
    return Promise.resolve({ escalationId: 'e1' });
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const deskTicket = (overrides: Partial<AgentTicketView> = {}): AgentTicketView => ticket({ ownerTeamId: 'desk', statusCategory: 'OPEN', ...overrides });
const panel = (value: AgentTicketView, me: AgentMe = helpDesk, focus = false) =>
  mount(EscalationsPanel, { props: { ticket: value, me, lookup, focus }, attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } } });

describe('the escalations of a ticket', () => {
  it('lists every escalation of the ticket, with a way to open each one', async () => {
    stored = [escalation(), escalation({ id: 'e2', state: 'RESOLVED', closure: { kind: 'RESOLVED', by: 'tomas', at: '2026-10-13T13:00:00.000Z', text: 'Hecho' } })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(calls[0]?.url).toBe('/api/tickets/tk1/escalations');
    expect(wrapper.findAll('[data-escalation-id]').map((item) => item.attributes('data-escalation-id'))).toEqual(['e1', 'e2']);
    expect(wrapper.findAll('[data-part="open-escalation"]').map((link) => link.attributes('href'))).toEqual(['/escalations/e1', '/escalations/e2']);
    expect(wrapper.emitted('open-count')?.at(-1)).toEqual([1]);
    wrapper.unmount();
  });

  // ADR-0058 §6: each escalation of the ticket says how it stands against its level target, with the time of the page.
  it('shows how each escalation stands against its level target', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    stored = [escalation({ sla: { take: { state: 'RUNNING', standing: 'AT_RISK', dueAt: '2026-10-15T12:40:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-16T12:00:00.000Z' } } })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(wrapper.get('[data-escalation-id="e1"] [data-part="sla-badge"] [data-part="sla-text"]').text()).toBe('En riesgo · vence en 40 min');
    wrapper.unmount();
  });

  it('shows nothing on a ticket without escalations, so its first message stays right under the actions', async () => {
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(wrapper.find('[data-part="escalations"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('says when the escalations cannot be read, with a way to try again', async () => {
    const api = vi.fn(() => Promise.reject(Object.assign(new Error('down'), { data: { data: { code: 'UNKNOWN' } } })));
    Object.assign(globalThis, { useApi: () => api });
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(wrapper.get('[data-part="escalations"] [role="alert"]').text()).toContain(es.errors.UNKNOWN);
    wrapper.unmount();
  });
});

describe('«Derivar» (ADR-0055 §1)', () => {
  it('escalates to a team of level 2 or more of the product, with the reason and the summary, and tells the ticket', async () => {
    const wrapper = panel(deskTicket());
    await flushPromises();
    (wrapper.vm as unknown as { openEscalate: () => void }).openEscalate();
    await flushPromises();
    const dialog = wrapper.get('dialog');
    expect(dialog.findAll('#escalate-team option').map((option) => option.text())).toEqual([es.escalations.dialog.escalate.choose, 'Facturación · Nivel 3', 'Tecnología · Nivel 2']);
    await dialog.get('#escalate-team').setValue('tech');
    const [reason, summary] = dialog.findAll('input, textarea');
    await reason!.setValue('  Falla la exportación ');
    await summary!.setValue('No exporta las obras');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/tickets/tk1/escalations', method: 'POST', body: { teamId: 'tech', reason: 'Falla la exportación', summary: 'No exporta las obras' } });
    expect(wrapper.find('dialog').exists()).toBe(false);
    expect(wrapper.findAll('[data-escalation-id]')).toHaveLength(1);
    expect(wrapper.emitted('changed')).toHaveLength(1);
    expect(toasts.value.map((toast) => toast.message)).toContain(es.escalations.toast.created);
    wrapper.unmount();
  });

  it('does not send an escalation without a summary', async () => {
    const wrapper = panel(deskTicket());
    await flushPromises();
    (wrapper.vm as unknown as { openEscalate: () => void }).openEscalate();
    await flushPromises();
    await wrapper.get('#escalate-team').setValue('tech');
    await wrapper.findAll('dialog input')[0]!.setValue('Motivo');
    await wrapper.get('dialog form').trigger('submit');
    expect(calls.filter((call) => call.method === 'POST')).toEqual([]);
    expect(wrapper.get('dialog [data-part="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('keeps the dialog open with the reason when the API refuses', async () => {
    refuse = 'TICKET_NOT_ESCALATABLE';
    const wrapper = panel(deskTicket());
    await flushPromises();
    (wrapper.vm as unknown as { openEscalate: () => void }).openEscalate();
    await flushPromises();
    await wrapper.get('#escalate-team').setValue('tech');
    const [reason, summary] = wrapper.findAll('dialog input, dialog textarea');
    await reason!.setValue('Motivo');
    await summary!.setValue('Resumen');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('dialog [data-part="error"]').text()).toBe(es.errors.TICKET_NOT_ESCALATABLE);
    wrapper.unmount();
  });

});

describe('working an escalation from the ticket', () => {
  it('lets the help desk answer the question of the specialists from the composer, with the question in sight', async () => {
    stored = [escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(wrapper.get('[data-part="pending-question"]').text()).toContain('¿Qué versión usa?');
    await wrapper.get('[data-part="composer-text"] textarea').setValue('La 4.2');
    await wrapper.get('[data-part="composer-send"]').trigger('click');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/escalations/e1/provide-information', method: 'POST', body: { answer: 'La 4.2' } });
    expect(wrapper.emitted('changed')).toHaveLength(1);
    expect(wrapper.find('dialog').exists()).toBe(false); // no dialog: it is written in the thread
    wrapper.unmount();
  });

  it('says why the API refused what was written in the composer, in a toast, and keeps the text', async () => {
    stored = [escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    refuse = 'INVALID_ESCALATION_TRANSITION';
    await wrapper.get('[data-part="composer-text"] textarea').setValue('La 4.2');
    await wrapper.get('[data-part="composer-send"]').trigger('click');
    await flushPromises();
    expect(toasts.value.map((toast) => toast.message)).toContain(es.errors.INVALID_ESCALATION_TRANSITION);
    expect(wrapper.get<HTMLTextAreaElement>('[data-part="composer-text"] textarea').element.value).toBe('La 4.2');
    wrapper.unmount();
  });

  it('lets the target team take it in one click', async () => {
    stored = [escalation()];
    const wrapper = panel(deskTicket({ escalationAccess: true }), specialist);
    await flushPromises();
    await wrapper.get('[data-part="take"]').trigger('click');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/escalations/e1/take', method: 'POST' });
    wrapper.unmount();
  });

  it('redirects only to another team of level 2 or more of the product', async () => {
    stored = [escalation()];
    const wrapper = panel(deskTicket({ escalationAccess: true }), specialist);
    await flushPromises();
    await wrapper.get('[data-part="redirect"]').trigger('click');
    expect(wrapper.findAll('#redirect-team option').map((option) => option.attributes('value'))).toEqual(['', 'billing']);
    wrapper.unmount();
  });
});

describe('reading the escalations again after a change', () => {
  it('keeps what it showed when the quiet read after a change fails, and says it may be out of date until a retry reads it', async () => {
    let failReads = false;
    const api = vi.fn((url: string, options?: { method?: string }) => {
      if ((options?.method ?? 'GET') !== 'GET') return Promise.resolve({ escalationId: 'e1', state: 'IN_PROGRESS' });
      return failReads ? Promise.reject(Object.assign(new Error('down'), { data: { data: { code: 'API_UNAVAILABLE' } } })) : Promise.resolve({ items: [escalation()] });
    });
    Object.assign(globalThis, { useApi: () => api });
    const wrapper = panel(deskTicket({ escalationAccess: true }), specialist);
    await flushPromises();
    failReads = true;
    await wrapper.get('[data-part="take"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-escalation-id]')).toHaveLength(1);
    expect(wrapper.find('[data-part="escalations"] [role="alert"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="stale"]').text()).toContain(es.escalations.stale);
    expect(wrapper.emitted('changed')).toHaveLength(1);

    failReads = false;
    await wrapper.get('[data-part="stale"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="stale"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('still tells the ticket it changed when the agent moved to another ticket while the escalation was on its way', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const api = vi.fn((url: string, options?: { method?: string }) => {
      calls.push({ url, method: options?.method ?? 'GET' });
      if ((options?.method ?? 'GET') === 'GET') return Promise.resolve({ items: [] });
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    Object.assign(globalThis, { useApi: () => api });
    const wrapper = panel(deskTicket());
    await flushPromises();
    (wrapper.vm as unknown as { openEscalate: () => void }).openEscalate();
    await flushPromises();
    await wrapper.get('#escalate-team').setValue('tech');
    const [reason, summary] = wrapper.findAll('dialog input, dialog textarea');
    await reason!.setValue('Motivo');
    await summary!.setValue('Resumen');
    await wrapper.get('dialog form').trigger('submit');
    await wrapper.setProps({ ticket: deskTicket({ id: 'tk2' }) });
    finish({ escalationId: 'e1' });
    await flushPromises();
    expect(wrapper.emitted('changed')).toHaveLength(1);
    expect(calls.filter((call) => call.method === 'GET').map((call) => call.url)).toEqual(['/api/tickets/tk1/escalations', '/api/tickets/tk2/escalations']);
    wrapper.unmount();
  });
});

describe('the panel when the agent came for it', () => {
  it('takes the focus once the escalations are there (a notice of a new escalation)', async () => {
    stored = [escalation()];
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    const wrapper = panel(deskTicket({ escalationAccess: true }), specialist, true);
    await flushPromises();
    expect(document.activeElement?.textContent?.trim()).toBe(es.escalations.panel.title);
    expect(scrolled).toHaveBeenCalled();
    wrapper.unmount();
  });
});

describe('«Vincular a una derivación abierta» (ADR-0066 §7)', () => {
  const open = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    productId: 'p',
    ownerTeamId: 'desk',
    teamId: 'tech',
    ticketIds: ['tk7'],
    tickets: [{ id: 'tk7', number: 'IBU-7', subject: null, excerpt: '', priority: 'HIGH' }],
    state: 'PENDING',
    level: 2,
    redirectCount: 0,
    takerId: null,
    openedAt: '2026-10-13T10:00:00.000Z',
    legStartedAt: '2026-10-13T10:00:00.000Z',
    ...overrides,
  });
  let pages: Record<string, { items: unknown[]; nextCursor: string | null }>;
  let refusal: { code: string; reason?: string } | undefined;
  let reads: Array<Record<string, unknown> | undefined>;

  beforeEach(() => {
    pages = { first: { items: [], nextCursor: null } };
    refusal = undefined;
    reads = [];
    const api = vi.fn((url: string, options?: { method?: string; body?: unknown; query?: Record<string, unknown> }) => {
      const method = options?.method ?? 'GET';
      calls.push({ url, method, ...(options?.body === undefined ? {} : { body: options.body }) });
      if (url === '/api/me/escalations') {
        reads.push(options?.query);
        return Promise.resolve(pages[typeof options?.query?.cursor === 'string' ? options.query.cursor : 'first']);
      }
      if (method === 'GET') return Promise.resolve({ items: stored });
      if (refusal !== undefined) return Promise.reject(Object.assign(new Error(refusal.code), { data: { data: refusal } }));
      stored = [escalation({ id: 'e2', ticketIds: ['tk7', 'tk1'] })];
      return Promise.resolve({ escalationId: 'e2', ticketId: 'tk1', linked: true });
    });
    Object.assign(globalThis, { useApi: () => api });
  });

  const openLink = async (wrapper: ReturnType<typeof panel>) => {
    (wrapper.vm as unknown as { openLink: () => void }).openLink();
    await flushPromises();
  };

  it('lists the open escalations of the help desk the ticket can join, links the chosen one and tells the ticket', async () => {
    pages.first = { items: [open('e2'), open('e3', { ticketIds: ['tk8', 'tk1'] }), open('e4', { productId: 'q' }), open('e5', { teamId: 'billing', ticketIds: ['tk8', 'tk9'], tickets: [{ id: 'tk8', number: 'IBU-8', subject: null, excerpt: '', priority: 'LOW' }] })], nextCursor: null };
    const wrapper = panel(deskTicket());
    await flushPromises();
    await openLink(wrapper);
    expect(reads[0]).toEqual({ scope: 'all', limit: 100 });
    const dialog = wrapper.get('dialog');
    expect(dialog.findAll('#link-escalation option').map((option) => option.text())).toEqual([es.escalations.link.choose, 'Tecnología · IBU-7', 'Facturación · IBU-8 +1']);
    await dialog.get('#link-escalation').setValue('e2');
    await dialog.get('form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/escalations/e2/tickets', method: 'POST', body: { ticketId: 'tk1' } });
    expect(wrapper.find('dialog').exists()).toBe(false);
    expect(wrapper.emitted('changed')).toHaveLength(1);
    expect(toasts.value.map((toast) => toast.message)).toContain(es.escalations.toast.linked);
    expect(wrapper.findAll('[data-escalation-id]').map((item) => item.attributes('data-escalation-id'))).toEqual(['e2']);
    wrapper.unmount();
  });

  it('reads every page of «Mis derivaciones» before choosing', async () => {
    pages.first = { items: [open('e2')], nextCursor: 'c2' };
    pages.c2 = { items: [open('e3')], nextCursor: null };
    const wrapper = panel(deskTicket());
    await flushPromises();
    await openLink(wrapper);
    expect(reads).toEqual([{ scope: 'all', limit: 100 }, { scope: 'all', limit: 100, cursor: 'c2' }]);
    expect(wrapper.findAll('#link-escalation option')).toHaveLength(3);
    expect(wrapper.find('[data-part="link-truncated"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('stops after five pages and says only the first ones are shown', async () => {
    for (let page = 0; page < 6; page += 1) pages[page === 0 ? 'first' : `c${String(page)}`] = { items: [open(`e${String(page + 10)}`)], nextCursor: `c${String(page + 1)}` };
    const wrapper = panel(deskTicket());
    await flushPromises();
    await openLink(wrapper);
    expect(reads).toHaveLength(5);
    expect(wrapper.get('[data-part="link-truncated"]').text()).toBe('Se revisaron las primeras 5 derivaciones: puede haber otras abiertas que no aparecen aquí.');
    wrapper.unmount();
  });

  it('says when there is no open escalation to join, and sends nothing', async () => {
    pages.first = { items: [open('e3', { ticketIds: ['tk1'] })], nextCursor: null };
    const wrapper = panel(deskTicket());
    await flushPromises();
    await openLink(wrapper);
    expect(wrapper.get('dialog [data-part="no-candidates"]').text()).toBe(es.escalations.link.none);
    expect(wrapper.get('dialog [data-part="submit"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('keeps the dialog open with the reason the API gives when it refuses the ticket', async () => {
    pages.first = { items: [open('e2')], nextCursor: null };
    refusal = { code: 'TICKET_NOT_LINKABLE', reason: 'SOLVED' };
    const wrapper = panel(deskTicket());
    await flushPromises();
    await openLink(wrapper);
    await wrapper.get('#link-escalation').setValue('e2');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('dialog [data-part="link-error"]').text()).toBe(es.escalations.link.notLinkable.SOLVED);
    wrapper.unmount();
  });

  it('offers no link button of its own: the action is the ticket\'s, next to «Derivar»', async () => {
    stored = [escalation()];
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(wrapper.find('[data-part="escalations"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="link-escalation"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

// ADR-0076 §2 and «Consecuencias»: the help desk sees, before escalating, that the related tickets will be linked too.
describe('escalating a ticket with related tickets', () => {
  it('says in the dialog how many related tickets will be linked too, and says nothing without them', async () => {
    const withRelated = mount(EscalationsPanel, { props: { ticket: deskTicket(), me: helpDesk, lookup, relatedCount: 3 }, attachTo: document.body });
    await flushPromises();
    (withRelated.vm as unknown as { openEscalate: () => void }).openEscalate();
    await flushPromises();
    expect(withRelated.get('dialog [data-part="escalate-related"]').text()).toBe(es.escalations.dialog.escalate.related.split(' | ')[1]!.replace('{count}', '3'));
    withRelated.unmount();
    const alone = panel(deskTicket());
    await flushPromises();
    (alone.vm as unknown as { openEscalate: () => void }).openEscalate();
    await flushPromises();
    expect(alone.find('dialog [data-part="escalate-related"]').exists()).toBe(false);
    alone.unmount();
  });
});

