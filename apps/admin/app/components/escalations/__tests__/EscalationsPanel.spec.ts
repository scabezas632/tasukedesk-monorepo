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
  it('lets the help desk answer the question of the specialists, with the question in sight', async () => {
    stored = [escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    await wrapper.get('[data-part="provide-information"]').trigger('click');
    expect(wrapper.get('dialog [data-part="question"]').text()).toContain('¿Qué versión usa?');
    await wrapper.get('dialog textarea').setValue('La 4.2');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/escalations/e1/provide-information', method: 'POST', body: { answer: 'La 4.2' } });
    expect(wrapper.emitted('changed')).toHaveLength(1);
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
