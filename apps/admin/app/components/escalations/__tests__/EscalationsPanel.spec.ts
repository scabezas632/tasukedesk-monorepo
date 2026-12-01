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
  sessionStorage.clear();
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
const panel = (value: AgentTicketView, me: AgentMe = helpDesk, focus = false, footAction = false) =>
  mount(EscalationsPanel, { props: { ticket: value, me, lookup, focus, footAction }, attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } } });
const resolved = (overrides: Partial<Escalation> = {}): Escalation => escalation({ id: 'closed', teamId: 'billing', state: 'RESOLVED', takerId: 'tomas', closure: { kind: 'RESOLVED', by: 'tomas', at: '2026-10-13T13:00:00.000Z', text: 'Hecho' }, ...overrides });
const toggleOf = (wrapper: ReturnType<typeof panel>, id: string) => wrapper.get(`[data-escalation-id="${id}"] [data-part="escalation-toggle"]`);
const expanded = (wrapper: ReturnType<typeof panel>, id: string): string | undefined => toggleOf(wrapper, id).attributes('aria-expanded');
/** The visible buttons by weight: a collapsed row's stay out of sight. */
const visibleActions = (wrapper: ReturnType<typeof panel>) => wrapper.findAll('.btn--action').filter((button) => button.isVisible());

describe('the escalations of a ticket', () => {
  it('lists every escalation of the ticket, the open ones first, with a way to open each one', async () => {
    stored = [resolved({ id: 'e2' }), escalation()];
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(calls[0]?.url).toBe('/api/tickets/tk1/escalations');
    expect(wrapper.findAll('[data-escalation-id]').map((item) => item.attributes('data-escalation-id'))).toEqual(['e1', 'e2']);
    expect(wrapper.findAll('[data-part="open-escalation"]').map((link) => link.attributes('href'))).toEqual(['/escalations/e1', '/escalations/e2']);
    expect(wrapper.get('[data-part="open-escalation"]').text()).toBe(es.escalations.card.open);
    expect(wrapper.emitted('open-count')?.at(-1)).toEqual([1]);
    expect(wrapper.get('[data-part="escalations-count"]').text()).toBe('1 abierta de 2');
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

describe('each escalation as a row that opens', () => {
  // ADR-0130 §6: the row of a PENDING escalation that is assigned says it is assigned, not taken.
  it('says «Asignada a …» in the row of a PENDING escalation that is assigned', async () => {
    stored = [escalation({ state: 'PENDING', takerId: 'tomas' })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    const toggle = toggleOf(wrapper, 'e1');
    expect(toggle.get('[data-part="taker"]').text()).toBe('Asignada a Tomás Técnico');
    wrapper.unmount();
  });

  it('starts collapsed for a viewer with nothing to do, showing the team, the state, the SLA and who took it', async () => {
    stored = [escalation({ state: 'IN_PROGRESS', takerId: 'tomas', sla: { take: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T12:40:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-16T12:00:00.000Z' } } })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    const toggle = toggleOf(wrapper, 'e1');
    expect(toggle.element.tagName).toBe('BUTTON');
    expect(toggle.attributes('aria-expanded')).toBe('false');
    expect(toggle.get('[data-part="team"]').text()).toBe('Tecnología');
    expect(toggle.get('[data-part="escalation-state"]').text()).toBe(es.escalations.state.IN_PROGRESS);
    expect(toggle.find('[data-part="sla-badge"]').exists()).toBe(true);
    expect(toggle.get('[data-part="taker"]').text()).toBe('Tomás Técnico');
    expect(wrapper.get(`#${toggle.attributes('aria-controls') ?? ''}`).isVisible()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['the team that can take it', () => escalation(), specialist],
    ['who took it and can resolve it', () => escalation({ state: 'IN_PROGRESS', takerId: 'tomas' }), specialist],
    ['the help desk it waits for', () => escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] }), helpDesk],
  ] as const)('starts open for %s', async (_who, make, me) => {
    stored = [make()];
    const wrapper = panel(deskTicket(), me);
    await flushPromises();
    expect(expanded(wrapper, 'e1')).toBe('true');
    wrapper.unmount();
  });

  it.each([
    ['a colleague of the team who did not take it', () => escalation({ state: 'IN_PROGRESS', takerId: 'sara' }), specialist],
    ['the team while it waits for the help desk', () => escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] }), specialist],
    ['the help desk while the team has it', () => escalation(), helpDesk],
    ['anyone on a closed one', () => resolved({ id: 'e1' }), helpDesk],
  ] as const)('starts collapsed for %s', async (_who, make, me) => {
    stored = [make()];
    const wrapper = panel(deskTicket(), me);
    await flushPromises();
    expect(expanded(wrapper, 'e1')).toBe('false');
    wrapper.unmount();
  });

  it('opens and closes with a click, and stays as the agent left it when the escalations are read again', async () => {
    stored = [escalation(), escalation({ id: 'e2', teamId: 'billing' })];
    const wrapper = panel(deskTicket({ escalationAccess: true }), helpDesk);
    await flushPromises();
    await toggleOf(wrapper, 'e2').trigger('click');
    expect(expanded(wrapper, 'e2')).toBe('true');
    const row = wrapper.get('[data-escalation-id="e2"]');
    expect(row.get('[data-part="escalation-body"]').isVisible()).toBe(true);
    const reads = calls.length;
    await row.get('[data-part="composer-text"] textarea').setValue('Una nota');
    await row.get('[data-part="composer-send"]').trigger('click');
    await flushPromises();
    expect(calls.slice(reads).map((call) => call.method)).toEqual(['POST', 'GET']);
    expect(expanded(wrapper, 'e2')).toBe('true');
    expect(expanded(wrapper, 'e1')).toBe('false');
    wrapper.unmount();
  });

  it('keeps a row the viewer closed closed, even while they must act on it, when the page comes back', async () => {
    stored = [escalation()];
    const first = panel(deskTicket({ escalationAccess: true }), specialist);
    await flushPromises();
    await toggleOf(first, 'e1').trigger('click');
    first.unmount();
    const again = panel(deskTicket({ escalationAccess: true }), specialist);
    await flushPromises();
    expect(expanded(again, 'e1')).toBe('false');
    again.unmount();
  });

  it('does not close a row under the agent who just acted on it, nor carry the choice to another ticket', async () => {
    stored = [escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    stored = [escalation({ state: 'IN_PROGRESS', takerId: 'tomas', informationRequests: [{ ...question, answer: 'La 4.2', answeredAt: '2026-10-13T12:00:00.000Z', answeredBy: 'ada' }] })];
    await wrapper.get('[data-part="composer-text"] textarea').setValue('La 4.2');
    await wrapper.get('[data-part="composer-send"]').trigger('click');
    await flushPromises();
    expect(expanded(wrapper, 'e1')).toBe('true');
    await wrapper.setProps({ ticket: deskTicket({ id: 'tk2' }) });
    await flushPromises();
    expect(expanded(wrapper, 'e1')).toBe('false');
    wrapper.unmount();
  });

  it('keeps a draft written in a row while the row closes and opens', async () => {
    stored = [escalation()];
    const wrapper = panel(deskTicket({ escalationAccess: true }), helpDesk);
    await flushPromises();
    await toggleOf(wrapper, 'e1').trigger('click');
    await wrapper.get('[data-part="composer-text"] textarea').setValue('Medio escrito');
    await toggleOf(wrapper, 'e1').trigger('click');
    await toggleOf(wrapper, 'e1').trigger('click');
    expect(wrapper.get<HTMLTextAreaElement>('[data-part="composer-text"] textarea').element.value).toBe('Medio escrito');
    wrapper.unmount();
  });

  it('still shows the escalations and opens a row when the browser denies the storage', async () => {
    const own = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get: () => { throw new DOMException('denied', 'SecurityError'); } });
    try {
      stored = [escalation({ state: 'IN_PROGRESS', takerId: 'tomas' })];
      const wrapper = panel(deskTicket());
      await flushPromises();
      expect(wrapper.findAll('[data-escalation-id]')).toHaveLength(1);
      await toggleOf(wrapper, 'e1').trigger('click');
      expect(expanded(wrapper, 'e1')).toBe('true');
      wrapper.unmount();
    } finally {
      if (own === undefined) Reflect.deleteProperty(globalThis, 'sessionStorage');
      else Object.defineProperty(globalThis, 'sessionStorage', own);
    }
  });

  it('keeps one composer through a re-read that makes the row wait for the help desk, with what was half written', async () => {
    stored = [escalation({ state: 'IN_PROGRESS', takerId: 'tomas' }), escalation({ id: 'e2', teamId: 'billing', state: 'IN_PROGRESS', takerId: 'tomas' })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    await toggleOf(wrapper, 'e1').trigger('click');
    await toggleOf(wrapper, 'e2').trigger('click');
    const first = wrapper.get('[data-escalation-id="e1"]');
    const field = first.get<HTMLTextAreaElement>('[data-part="composer-text"] textarea');
    await field.setValue('Medio escrito');
    stored = [escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] }), stored[1]!];
    const second = wrapper.get('[data-escalation-id="e2"]');
    await second.get('[data-part="composer-text"] textarea').setValue('Otra nota');
    await second.get('[data-part="composer-send"]').trigger('click');
    await flushPromises();
    expect(first.find('[data-part="pending-question"]').exists()).toBe(true);
    const after = first.get<HTMLTextAreaElement>('[data-part="composer-text"] textarea');
    expect(after.element).toBe(field.element);
    expect(after.element.value).toBe('Medio escrito');
    wrapper.unmount();
  });

  it('leaves the focus in the composer after the help desk answers, with the row reading on', async () => {
    stored = [escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    stored = [escalation({ state: 'IN_PROGRESS', takerId: 'tomas', informationRequests: [{ ...question, answer: 'La 4.2', answeredAt: '2026-10-13T12:00:00.000Z', answeredBy: 'ada' }] })];
    await wrapper.get('[data-part="composer-text"] textarea').setValue('La 4.2');
    const send = wrapper.get<HTMLButtonElement>('[data-part="composer-send"]');
    send.element.focus();
    await send.trigger('click');
    await flushPromises();
    const field = wrapper.get('[data-part="composer-text"] textarea');
    expect(document.activeElement).toBe(field.element);
    expect([...wrapper.get('[data-part="escalation-body"]').element.children].indexOf(wrapper.get('[data-part="composer"]').element)).toBeGreaterThan(0); // back to its place, after the facts
    wrapper.unmount();
  });

  it('says who holds it, the level and how it opened in one line, the reason and the latest entry, with the team once', async () => {
    stored = [escalation({ state: 'IN_PROGRESS', takerId: 'tomas', notes: [{ id: 'n1', authorId: 'tomas', body: 'Lo reproduje', createdAt: '2026-10-13T12:00:00.000Z' }] })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    await toggleOf(wrapper, 'e1').trigger('click');
    const body = wrapper.get('[data-part="escalation-body"]');
    const line = body.get('[data-part="ownership"]').text();
    expect(line).toContain(`${es.escalations.card.takerLabel} Tomás Técnico`);
    expect(line).toContain('Nivel 2');
    expect(line).toContain('Ada Mesa');
    expect(body.find('[data-part="redirects"]').exists()).toBe(false);
    expect(body.get('[data-part="reason"]').text()).toBe('Falla la exportación');
    const latest = body.get('[data-part="last-activity"]');
    expect(latest.text()).toContain(es.escalations.card.lastActivity);
    expect(latest.text()).toContain('Lo reproduje');
    expect(latest.text()).toContain(es.escalations.card.note);
    expect(body.text()).not.toContain('Tecnología');
    expect(toggleOf(wrapper, 'e1').find('[data-part="taker"]').exists()).toBe(false); // the line says it while the row is open
    expect(wrapper.find('[data-part="activity-thread"]').exists()).toBe(false); // the whole timeline is on the page of the escalation
    wrapper.unmount();
  });

  it('counts the redirects only when there are any', async () => {
    stored = [escalation({ state: 'IN_PROGRESS', takerId: 'tomas', redirectCount: 1 })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(wrapper.get('[data-part="redirects"]').text()).toContain('1 de 2');
    wrapper.unmount();
  });

  it('opens a bare address of the reason and of the latest entry through the redirect page (ADR-0108 §2)', async () => {
    const written = 'Ver https://logs.example.com/run/42.\nDesde ayer';
    stored = [escalation({ state: 'IN_PROGRESS', takerId: 'tomas', reason: written, notes: [{ id: 'n1', authorId: 'tomas', body: written, createdAt: '2026-10-13T12:00:00.000Z' }] })];
    const wrapper = panel(deskTicket());
    await flushPromises();
    await toggleOf(wrapper, 'e1').trigger('click');
    const body = wrapper.get('[data-part="escalation-body"]');
    for (const part of [body.get('[data-part="reason"]'), body.get('[data-part="last-activity"] .row__text')]) {
      expect(part.element.textContent).toBe(written);
      expect(part.get('a').text()).toBe('https://logs.example.com/run/42');
      expect(part.get('a').attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Flogs.example.com%2Frun%2F42', target: '_blank', rel: 'noopener noreferrer nofollow' });
    }
    wrapper.unmount();
  });

  it('has no latest entry to show on an escalation nobody wrote in', async () => {
    stored = [escalation()];
    const wrapper = panel(deskTicket());
    await flushPromises();
    expect(wrapper.find('[data-part="last-activity"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the question waiting for the help desk', () => {
  const waiting = () => escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] });

  it('comes first with the composer, on the internal note material, in words that it stays inside', async () => {
    stored = [waiting()];
    const wrapper = panel(deskTicket(), helpDesk, false, true);
    await flushPromises();
    const body = wrapper.get('[data-part="escalation-body"]');
    const asked = body.get('[data-part="pending-question"]');
    expect(asked.classes()).toContain('internal');
    expect(asked.text()).toContain('¿Qué versión usa?');
    expect(asked.text()).toContain(es.escalations.card.pendingQuestion.replace('{agent}', 'Tomás Técnico'));
    expect(asked.text()).toContain('interna, no sale al cliente');
    const order = [...body.element.children];
    expect(order[0]).toBe(asked.element);
    expect(order[1]).toBe(body.get('[data-part="composer"]').element);
    expect(order.indexOf(body.get('[data-part="ownership"]').element)).toBeGreaterThan(1);
    expect(body.find('[data-part="last-activity"]').exists()).toBe(false); // the latest entry is that question: it is not said twice
    wrapper.unmount();
  });

  it('opens a bare address of the question through the redirect page (ADR-0108 §2)', async () => {
    const written = 'Ver https://logs.example.com/run/42.\n¿Qué versión?';
    stored = [escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [{ ...question, question: written }] })];
    const wrapper = panel(deskTicket(), helpDesk, false, true);
    await flushPromises();
    const asked = wrapper.get('[data-part="pending-question"] .internal__text');
    expect(asked.element.textContent).toBe(written);
    expect(asked.get('a').attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Flogs.example.com%2Frun%2F42', target: '_blank', rel: 'noopener noreferrer nofollow' });
    wrapper.unmount();
  });

  it('leaves the team that asked with the question as its latest entry, still on the note material', async () => {
    stored = [waiting()];
    const wrapper = panel(deskTicket(), specialist);
    await flushPromises();
    await toggleOf(wrapper, 'e1').trigger('click');
    const body = wrapper.get('[data-part="escalation-body"]');
    expect([...body.element.children][0]).toBe(body.get('[data-part="ownership"]').element);
    const latest = body.get('[data-part="last-activity"]');
    expect(latest.get('.internal').text()).toContain('¿Qué versión usa?');
    wrapper.unmount();
  });
});

describe('the one main button of the pane', () => {
  it('steps back for a viewer whose foot already shows «Responder al cliente»', async () => {
    stored = [escalation()];
    const wrapper = panel(deskTicket(), specialist, false, true);
    await flushPromises();
    expect(wrapper.get('[data-part="take"]').classes()).toContain('btn--secondary');
    expect(visibleActions(wrapper)).toHaveLength(0);
    wrapper.unmount();
  });

  it.each([
    ['take', () => escalation()],
    ['resolve', () => escalation({ state: 'IN_PROGRESS', takerId: 'tomas' })],
  ] as const)('stays the main button of a specialist with no foot: %s', async (part, make) => {
    stored = [make()];
    const wrapper = panel(deskTicket({ escalationAccess: true }), specialist);
    await flushPromises();
    expect(wrapper.get(`[data-part="${part}"]`).classes()).toContain('btn--action');
    expect(visibleActions(wrapper)).toHaveLength(1); // the send of the composer steps back
    wrapper.unmount();
  });

  it('is one across rows: the first open row the viewer must act on holds it', async () => {
    stored = [escalation(), escalation({ id: 'e2', teamId: 'tech' })];
    const wrapper = panel(deskTicket({ escalationAccess: true }), specialist);
    await flushPromises();
    expect(wrapper.get('[data-escalation-id="e1"] [data-part="take"]').classes()).toContain('btn--action');
    expect(wrapper.get('[data-escalation-id="e2"] [data-part="take"]').classes()).toContain('btn--secondary');
    await toggleOf(wrapper, 'e1').trigger('click');
    expect(wrapper.get('[data-escalation-id="e2"] [data-part="take"]').classes()).toContain('btn--action'); // the row out of sight gives it up
    expect(visibleActions(wrapper)).toHaveLength(1);
    wrapper.unmount();
  });

  it('is the answer of a help desk whose foot has no main button, and steps back when it has one', async () => {
    stored = [escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] })];
    const locked = panel(deskTicket(), helpDesk);
    await flushPromises();
    expect(locked.get('[data-part="composer-send"]').classes()).toContain('btn--action');
    locked.unmount();
    const replying = panel(deskTicket(), helpDesk, false, true);
    await flushPromises();
    expect(replying.get('[data-part="composer-send"]').classes()).toContain('btn--secondary');
    replying.unmount();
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
  const scrolled = vi.fn();
  beforeEach(() => {
    scrolled.mockClear();
    Element.prototype.scrollIntoView = scrolled;
  });

  it('takes the focus once the escalations are there (a notice of a new escalation)', async () => {
    stored = [escalation()];
    const wrapper = panel(deskTicket({ escalationAccess: true }), specialist, true);
    await flushPromises();
    expect(document.activeElement).toBe(toggleOf(wrapper, 'e1').element);
    expect(scrolled).toHaveBeenCalled();
    wrapper.unmount();
  });

  it('expands the open escalation it came for when it was collapsed, and leaves a closed one alone', async () => {
    stored = [resolved(), escalation({ state: 'IN_PROGRESS', takerId: 'tomas' })];
    const wrapper = panel(deskTicket(), helpDesk, true);
    await flushPromises();
    expect(expanded(wrapper, 'e1')).toBe('true');
    expect(expanded(wrapper, 'closed')).toBe('false');
    expect(document.activeElement).toBe(toggleOf(wrapper, 'e1').element);
    wrapper.unmount();
  });

  it('goes to the one the viewer must act on, even after the one before it', async () => {
    stored = [escalation({ id: 'watched', teamId: 'billing', state: 'IN_PROGRESS', takerId: 'tomas' }), escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] })];
    const wrapper = panel(deskTicket(), helpDesk, true);
    await flushPromises();
    expect(document.activeElement).toBe(toggleOf(wrapper, 'e1').element);
    expect(expanded(wrapper, 'watched')).toBe('false');
    wrapper.unmount();
  });

  it('expands a closed one when it is all the ticket has', async () => {
    stored = [resolved()];
    const wrapper = panel(deskTicket(), helpDesk, true);
    await flushPromises();
    expect(expanded(wrapper, 'closed')).toBe('true');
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

