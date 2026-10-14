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

  it('says when the ticket has none', async () => {
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(wrapper.text()).toContain(es.escalations.panel.empty);
    wrapper.unmount();
  });
});

describe('«Derivar» (ADR-0055 §1)', () => {
  it('escalates to a team of level 2 or more of the product, with the reason and the summary, and tells the ticket', async () => {
    const wrapper = panel(deskTicket());
    await flushPromises();
    await wrapper.get('[data-part="escalate"]').trigger('click');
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
    await wrapper.get('[data-part="escalate"]').trigger('click');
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
    await wrapper.get('[data-part="escalate"]').trigger('click');
    await wrapper.get('#escalate-team').setValue('tech');
    const [reason, summary] = wrapper.findAll('dialog input, dialog textarea');
    await reason!.setValue('Motivo');
    await summary!.setValue('Resumen');
    await wrapper.get('dialog form').trigger('submit');
    await flushPromises();
    expect(wrapper.get('dialog [data-part="error"]').text()).toBe(es.errors.TICKET_NOT_ESCALATABLE);
    wrapper.unmount();
  });

  it.each([
    ['discarded', { statusCategory: 'NEW', discard: { reason: 'SPAM', discardedAt: '2026-10-13T00:00:00.000Z' } }, es.escalations.panel.notEscalatable.DISCARDED],
    ['solved', { statusCategory: 'SOLVED' }, es.escalations.panel.notEscalatable.SOLVED],
    ['closed', { statusCategory: 'CLOSED' }, es.escalations.panel.notEscalatable.CLOSED],
  ] as const)('is disabled on a %s ticket, and says why', async (_label, overrides, why) => {
    const wrapper = panel(deskTicket(overrides));
    await flushPromises();
    const button = wrapper.get('[data-part="escalate"]');
    expect(button.attributes('disabled')).toBeDefined();
    const reason = wrapper.get('[data-part="escalate-blocked"]');
    expect(reason.text()).toBe(why);
    expect(button.attributes('aria-describedby')).toBe(reason.attributes('id'));
    wrapper.unmount();
  });

  it('is not offered to anyone outside the help desk, nor through an escalation', async () => {
    const outside = panel(deskTicket(), specialist);
    const through = panel(deskTicket({ escalationAccess: true }), { ...helpDesk, teamIds: ['desk', 'tech'] });
    await flushPromises();
    expect(outside.find('[data-part="escalate"]').exists()).toBe(false);
    expect(through.find('[data-part="escalate"]').exists()).toBe(false);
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
