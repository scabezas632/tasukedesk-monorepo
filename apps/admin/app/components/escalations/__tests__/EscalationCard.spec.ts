// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentMe, Escalation } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import EscalationCard from '../EscalationCard.vue';
import { escalation, helpDesk, lookup, question, specialist, supervisor } from './fixtures';

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const card = (value: Escalation, me: AgentMe = specialist) => mount(EscalationCard, { props: { escalation: value, me, lookup, now: NOW }, attachTo: document.body });
const actionsOf = (wrapper: ReturnType<typeof card>): string[] => wrapper.findAll('[role="group"] button').map((button) => button.attributes('data-part') ?? '');

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

describe('an escalation as the panel shows it', () => {
  it('says where it is, how it stands, why it was opened and what the team needs to know', () => {
    const wrapper = card(escalation());
    expect(wrapper.get('h3').text()).toBe('Derivación a Tecnología');
    expect(wrapper.get('[data-part="escalation-state"]').text()).toBe(es.escalations.state.PENDING);
    expect(wrapper.get('[data-part="taker"]').text()).toBe(es.escalations.card.notTaken);
    expect(wrapper.get('[data-part="team"]').text()).toBe('Tecnología');
    expect(wrapper.get('[data-part="level"]').text()).toBe('2');
    expect(wrapper.get('[data-part="redirects"]').text()).toBe('0 de 2');
    expect(wrapper.text()).toContain('por Ada Mesa');
    expect(wrapper.get('[data-part="reason"]').text()).toBe('Falla la exportación');
    expect(wrapper.get('[data-part="summary"]').text()).toBe('El cliente no puede exportar las obras desde ayer');
    wrapper.unmount();
  });

  // ADR-0058 §6: the most urgent level clock, and the target met once none runs; no clocks (SLA off) shows nothing.
  it('says how it stands against its level target, as the ticket says it of its own', () => {
    const paused = card(escalation({ state: 'AWAITING_INFORMATION', sla: { take: { state: 'STOPPED', standing: 'MET', metAt: '2026-10-15T09:00:00.000Z' }, resolve: { state: 'PAUSED', standing: 'PAUSED' } } }));
    expect(paused.get('[data-part="sla-badge"] [data-part="sla-text"]').text()).toBe(es.tickets.sla.badge.paused);
    expect(paused.get('[data-part="sla-badge"] .sr-only').text()).toBe(`${es.tickets.sla.clock.resolve}:`);
    const met = card(escalation({ state: 'IN_PROGRESS', sla: { take: { state: 'STOPPED', standing: 'MET', metAt: '2026-10-15T09:00:00.000Z' }, resolve: { state: 'STOPPED', standing: 'STOPPED' } } }));
    expect(met.get('[data-part="sla-badge"] [data-part="sla-text"]').text()).toBe(es.tickets.sla.badge.met);
    const off = card(escalation({ sla: null }));
    expect(off.find('[data-part="sla-badge"]').exists()).toBe(false);
    paused.unmount();
    met.unmount();
    off.unmount();
  });

  // A take clock that breached and then stopped (taken late) is still said in the detail, next to the clock that runs now, with when it breached as its title.
  it('says it was taken late once its clock to take it breached before someone took it', () => {
    const late = card(
      escalation({
        state: 'IN_PROGRESS',
        sla: { take: { state: 'STOPPED', standing: 'BREACHED', breachedAt: '2026-10-15T09:00:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T14:15:00.000Z' } },
      }),
    );
    const note = late.get('[data-part="taken-late"]');
    expect(note.text()).toBe(es.escalations.sla.takenLate);
    expect(note.attributes('title')).toMatch(/^Tomar · venció el 15 oct 2026, \d{2}:00$/); // the moment is in the viewer's zone
    expect(late.get('[data-part="sla-badge"] [data-part="sla-text"]').text()).toBe('Vence en 2 h 15 min');
    const onTime = card(escalation({ state: 'IN_PROGRESS', sla: { take: { state: 'STOPPED', standing: 'MET', metAt: '2026-10-15T09:00:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T14:15:00.000Z' } } }));
    expect(onTime.find('[data-part="taken-late"]').exists()).toBe(false);
    late.unmount();
    onTime.unmount();
  });

  // ADR-0060 §8.8: next to the badge, the policy whose targets the level clocks kept, or that it was deleted since; nothing with the SLA off.
  it('names the SLA policy of its level clocks, says when it was deleted, and nothing with the SLA off', () => {
    const clocks = { take: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T14:15:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T18:15:00.000Z' } } as const;
    const named = card(escalation({ sla: { ...clocks, policyId: 'p1', policyName: 'Premium', policyDeleted: false } }));
    expect(named.get('.escalation__standing [data-part="sla-applied-policy"]').text()).toBe('Política: Premium');
    const deleted = card(escalation({ sla: { ...clocks, policyId: 'p1', policyName: null, policyDeleted: true } }));
    expect(deleted.get('.escalation__standing [data-part="sla-applied-policy"]').text()).toBe(es.tickets.sla.policy.deleted);
    const off = card(escalation({ sla: null }));
    expect(off.find('[data-part="sla-applied-policy"]').exists()).toBe(false);
    named.unmount();
    deleted.unmount();
    off.unmount();
  });

  // Who holds it is the first thing read: the agent by name once taken, the redirects counted against the limit.
  it('names who took it and counts its redirects against the limit', () => {
    const wrapper = card(escalation({ state: 'IN_PROGRESS', takerId: 'tomas', redirectCount: 1 }));
    expect(wrapper.get('[data-part="taker"]').text()).toBe('Tomás Técnico');
    expect(wrapper.get('[data-part="redirects"]').text()).toBe('1 de 2');
    wrapper.unmount();
  });

  it('shows its route through the teams once it was redirected, with the reason of each redirect', () => {
    const legs = [
      { teamId: 'billing', level: 3, reason: null, startedAt: '2026-10-13T10:00:00.000Z', takenAt: null, takenBy: null },
      { teamId: 'tech', level: 2, reason: 'Es un problema técnico', startedAt: '2026-10-13T12:00:00.000Z', takenAt: null, takenBy: null },
    ];
    const wrapper = card(escalation({ legs, redirectCount: 1 }));
    const route = wrapper.get('[data-part="legs"]');
    expect(route.findAll('li').map((item) => item.text())).toEqual([expect.stringMatching(/^Redirigida de Facturación a Tecnología · nivel 2 · .+Motivo: Es un problema técnico$/)]);
    expect(card(escalation()).find('[data-part="legs"]').exists()).toBe(false); // a route of one leg is the escalation being opened
    wrapper.unmount();
  });

  it('shows its questions with their answers, its notes and how it closed, as one thread in the order they happened', () => {
    const answered = { ...question, answer: 'La 4.2', answeredAt: '2026-10-13T11:30:00.000Z', answeredBy: 'ada' };
    const wrapper = card(
      escalation({
        state: 'RESOLVED',
        takerId: 'tomas',
        informationRequests: [answered],
        notes: [{ id: 'n1', authorId: 'tomas', body: 'Revisando los registros', createdAt: '2026-10-13T11:10:00.000Z' }],
        closure: { kind: 'RESOLVED', by: 'tomas', at: '2026-10-13T13:00:00.000Z', text: 'Corregido en la 4.3' },
      }),
    );
    expect(wrapper.get('[data-part="questions"]').text()).toContain('¿Qué versión usa?');
    expect(wrapper.get('[data-part="answer"]').text()).toBe('La 4.2');
    expect(wrapper.get('[data-part="notes"]').text()).toContain('Revisando los registros');
    expect(wrapper.get('[data-part="closure"]').text()).toContain('Resuelta por Tomás Técnico');
    expect(wrapper.get('[data-part="closure"]').text()).toContain('Corregido en la 4.3');
    expect(wrapper.find('[role="group"]').exists()).toBe(false); // a closed escalation offers nothing
    const thread = wrapper.findAll('[data-part="questions"] li');
    expect(thread.map((item) => item.classes().find((name) => name.startsWith('activity__item--')))).toEqual([
      'activity__item--question',
      'activity__item--note',
      'activity__item--answer',
      'activity__item--closure',
    ]);
    expect(thread[2]?.text()).toContain(es.escalations.card.helpDesk); // the answer is the help desk's voice
    wrapper.unmount();
  });

  it('says a question has no answer yet, and shows no activity before anyone wrote', () => {
    const waiting = card(escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] }));
    expect(waiting.get('[data-part="questions"]').text()).toContain(es.escalations.card.unanswered);
    expect(waiting.find('[data-part="answer"]').exists()).toBe(false);
    const fresh = card(escalation());
    expect(fresh.text()).not.toContain(es.escalations.card.activity);
    waiting.unmount();
    fresh.unmount();
  });
});

describe('the actions it offers (ADR-0055 §1)', () => {
  it('offers the target team to take a pending one, redirect it, return it and add a note', async () => {
    const wrapper = card(escalation());
    expect(actionsOf(wrapper)).toEqual(['take', 'redirect', 'return', 'add-note']);
    await wrapper.get('[data-part="take"]').trigger('click');
    await wrapper.get('[data-part="return"]').trigger('click');
    expect(wrapper.emitted('take')).toHaveLength(1);
    expect(wrapper.emitted('act')).toEqual([['return']]);
    wrapper.unmount();
  });

  it('offers to resolve only to whoever took it, or to a supervisor of the team', () => {
    const taken = escalation({ state: 'IN_PROGRESS', takerId: 'tomas' });
    expect(actionsOf(card(taken))).toEqual(['resolve', 'request-information', 'redirect', 'return', 'add-note']);
    expect(actionsOf(card(taken, supervisor))).toContain('resolve');
    expect(actionsOf(card(escalation({ state: 'IN_PROGRESS', takerId: 'sara' })))).not.toContain('resolve');
  });

  it('keeps the redirect in sight but disabled at the limit of two, and says why', () => {
    const wrapper = card(escalation({ state: 'IN_PROGRESS', takerId: 'tomas', redirectCount: 2 }));
    const redirect = wrapper.get('[data-part="redirect"]');
    expect(redirect.attributes('disabled')).toBeDefined();
    const why = wrapper.get('[data-part="redirect-limit"]');
    expect(why.text()).toBe(es.escalations.actions.redirectLimit);
    expect(redirect.attributes('aria-describedby')).toBe(why.attributes('id'));
    expect(actionsOf(wrapper)).toContain('return');
    wrapper.unmount();
  });

  it('still lets the help desk answer from the toolbar when the waiting question is not there to show', () => {
    const wrapper = card(escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [] }), helpDesk);
    expect(wrapper.find('[data-part="pending-question"]').exists()).toBe(false);
    expect(actionsOf(wrapper)).toEqual(['provide-information', 'add-note']);
    wrapper.unmount();
  });

  it('shows the help desk the question waiting for it, with «Responder a la derivación» inside it', async () => {
    const waiting = escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] });
    const wrapper = card(waiting, helpDesk);
    const pending = wrapper.get('[data-part="pending-question"]');
    expect(pending.text()).toContain('¿Qué versión usa?');
    expect(pending.get('[data-part="provide-information"]').text()).toBe('Responder a la derivación'); // the answer is asked where the question is
    expect(actionsOf(wrapper)).toEqual(['add-note']); // ADR-0056 §1: the help desk adds notes too
    await wrapper.get('[data-part="provide-information"]').trigger('click');
    expect(wrapper.emitted('act')).toEqual([['provide-information']]);

    const asTarget = card(waiting);
    expect(asTarget.get('[data-part="pending-question"]').text()).toContain(es.escalations.card.waiting);
    expect(actionsOf(asTarget)).toEqual(['add-note']);
  });

  it('offers the help desk none of the target team\'s work, only a note while it is open (ADR-0056 §1)', async () => {
    const wrapper = card(escalation(), helpDesk);
    expect(actionsOf(wrapper)).toEqual(['add-note']);
    await wrapper.get('[data-part="add-note"]').trigger('click');
    expect(wrapper.emitted('act')).toEqual([['note']]);
    expect(card(escalation({ state: 'RESOLVED' }), helpDesk).find('[role="group"]').exists()).toBe(false);
  });
});

// ADR-0076 §2: the skips are the API's answer to the help desk only; the card shows them when the escalation carries them.
describe('the related tickets left out of an escalation', () => {
  it('are shown only when the escalation carries them', () => {
    vi.stubGlobal('useApi', () => () => Promise.resolve({ items: [] }));
    const plain = card(escalation(), helpDesk);
    expect(plain.find('[data-part="related-skips"]').exists()).toBe(false);
    plain.unmount();
    const skipped = mount(EscalationCard, {
      props: { escalation: escalation({ originTicketId: 'tk1', relatedLinkSkips: [{ ticketId: 'tk2', reason: 'CLOSED' }] }), me: helpDesk, lookup, now: NOW },
      attachTo: document.body,
      global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
    });
    expect(skipped.find('[data-part="related-skips"]').exists()).toBe(true);
    skipped.unmount();
  });
});

