// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentMe, Escalation } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import type { EscalationAction } from '../../../utils/escalations';
import EscalationCard from '../EscalationCard.vue';
import { escalation, helpDesk, lookup, question, specialist, supervisor } from './fixtures';

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const sent = (): Promise<boolean> => Promise.resolve(true);
const card = (value: Escalation, me: AgentMe = specialist, send: (action: EscalationAction) => Promise<boolean> = sent) =>
  mount(EscalationCard, { props: { escalation: value, me, lookup, now: NOW, send }, attachTo: document.body });
const actionsOf = (wrapper: ReturnType<typeof card>): string[] => wrapper.findAll('[role="group"] button').map((button) => button.attributes('data-part') ?? '');
/** The modes the composer offers, by their parts; one mode shows no choice, so it is read from the form. */
const modesOf = (wrapper: ReturnType<typeof card>): string[] => {
  const composer = wrapper.find('[data-part="composer"]');
  if (!composer.exists()) return [];
  const options = composer.findAll('input[type="radio"]').map((option) => option.attributes('value') ?? '');
  return options.length > 0 ? options : [composer.attributes('data-mode') ?? ''];
};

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

  // ADR-0191 §5: its texts speak of the customer. The API leaves them empty for everybody but the privacy officer, and nobody changes it.
  it('says that the data of the customer are frozen, in the place of its texts, and offers nothing', () => {
    const frozen = { frozenAt: '2026-10-14T10:00:00.000Z' };
    const wrapper = card(escalation({ ...frozen, contentWithheld: true, reason: '', summary: '' }));
    expect(wrapper.get('[data-part="frozen"]').text()).toContain('14 oct 2026');
    expect([wrapper.find('[data-part="reason"]').exists(), wrapper.find('[data-part="summary"]').exists()]).toEqual([false, false]);
    expect([actionsOf(wrapper), modesOf(wrapper)]).toEqual([[], []]);
    wrapper.unmount();
    const read = card(escalation(frozen));
    expect(read.get('[data-part="frozen"]').text()).toContain('responsable de privacidad');
    expect(read.get('[data-part="reason"]').text()).toBe('Falla la exportación');
    expect(actionsOf(read)).toEqual([]);
    read.unmount();
  });

  it('opens a bare address of its reason and of its summary through the redirect page (ADR-0108 §2)', () => {
    const written = 'Ver https://logs.example.com/run/42.\nDesde ayer';
    const wrapper = card(escalation({ reason: written, summary: written }));
    for (const name of ['reason', 'summary']) {
      const part = wrapper.get(`[data-part="${name}"]`);
      expect(part.element.textContent).toBe(written);
      expect(part.get('a').text()).toBe('https://logs.example.com/run/42');
      expect(part.get('a').attributes()).toMatchObject({ href: '/redirect?url=https%3A%2F%2Flogs.example.com%2Frun%2F42', target: '_blank', rel: 'noopener noreferrer nofollow' });
    }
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

  // ADR-0136 §4: without a live take clock (`take: null`) the detail shows the time to resolve alone, and says no late take.
  it('shows the badge of the time to resolve alone, and no late take, when the take is null', () => {
    const without = card(escalation({ state: 'IN_PROGRESS', sla: { take: null, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-15T14:15:00.000Z' } } }));
    expect(without.get('[data-part="sla-badge"] [data-part="sla-text"]').text()).toBe('Vence en 2 h 15 min');
    expect(without.find('[data-part="taken-late"]').exists()).toBe(false);
    without.unmount();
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
  // ADR-0130 §6: PENDING with a holder is assigned, not taken: «Asignada a …», and «Tomar» stays for any member of the team.
  it('says «Asignada a …» for a PENDING escalation that is assigned, keeps «Tomar» for the team and names no taker', () => {
    const wrapper = card(escalation({ state: 'PENDING', takerId: 'sara' }));
    expect(wrapper.get('[data-part="taker"]').text()).toBe('Sara Supervisora');
    expect(wrapper.get('.owner__field:has([data-part="taker"]) dt').text()).toBe(es.escalations.card.assignedLabel);
    expect(actionsOf(wrapper)).toContain('take');
    wrapper.unmount();
  });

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
    const route = wrapper.findAll('[data-part="legs"]');
    expect(route.map((item) => item.text())).toEqual([expect.stringMatching(/^Redirigida de Facturación a Tecnología · nivel 2 · .+Motivo: Es un problema técnico$/)]);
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
    expect(wrapper.findAll('[data-part="questions"]').map((item) => item.classes('activity__item--question'))).toEqual([true, false]); // the question, then its answer
    expect(wrapper.get('[data-part="questions"]').text()).toContain('¿Qué versión usa?');
    expect(wrapper.get('[data-part="answer"]').text()).toBe('La 4.2');
    expect(wrapper.get('[data-part="notes"]').text()).toContain('Revisando los registros');
    expect(wrapper.get('[data-part="notes"]').text()).not.toContain('¿Qué versión usa?'); // each part wraps only its own kind of entry
    expect(wrapper.get('[data-part="closure"]').text()).toContain('Resuelta por Tomás Técnico');
    expect(wrapper.get('[data-part="closure"]').text()).toContain('Corregido en la 4.3');
    expect(wrapper.find('[role="group"]').exists()).toBe(false); // a closed escalation offers nothing
    const thread = wrapper.findAll('.activity__thread > li');
    expect(thread.map((item) => item.classes().find((name) => name.startsWith('activity__item--')))).toEqual([
      'activity__item--question',
      'activity__item--note',
      'activity__item--answer',
      'activity__item--closure',
    ]);
    expect(thread[2]?.text()).toContain(es.escalations.card.helpDesk); // the answer is the help desk's voice
    expect(thread[2]?.classes()).toContain('activity__item--desk'); // in its own column
    expect(thread[1]?.classes()).not.toContain('activity__item--desk'); // Tomás is of the team it is at
    wrapper.unmount();
  });

  it('says the help desk\'s notes in the help desk\'s column', () => {
    const wrapper = card(escalation({ notes: [{ id: 'n1', authorId: 'ada', body: 'El cliente usa Outlook', createdAt: '2026-10-13T11:10:00.000Z' }] }));
    const note = wrapper.get('[data-part="notes"]');
    expect(note.classes()).toContain('activity__item--desk');
    expect(note.text()).toContain(es.escalations.card.helpDesk);
    wrapper.unmount();
  });

  // Golden rules 1 and 2: the words and the material both say it stays inside, and nothing about it reads as a warning.
  it('draws the question waiting for the help desk on the note material, saying it is internal and does not reach the customer', () => {
    const waiting = card(escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] }), helpDesk);
    const pending = waiting.get('[data-part="pending-question"]');
    expect(pending.classes()).toContain('note');
    expect(pending.classes()).not.toContain('message');
    expect(pending.classes()).not.toContain('message--pending');
    expect(pending.find('.notice').exists()).toBe(false);
    expect(pending.text()).toContain('interna, no sale al cliente');
    expect(pending.text()).toContain(es.escalations.card.pendingQuestion.replace('{agent}', 'Tomás Técnico'));
    waiting.unmount();
  });

  // The question waiting for the help desk sits in its place in the thread, marked in words; there is no separate callout above.
  it('marks the question waiting for the help desk in the thread, and says an older one was never answered', () => {
    const older = { ...question, id: 'q0', question: '¿Qué navegador?', askedAt: '2026-10-13T10:30:00.000Z' };
    const waiting = card(escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [older, question] }), helpDesk);
    const pending = waiting.get('[data-part="pending-question"]');
    expect(pending.element.closest('.activity__thread')).not.toBeNull();
    expect(pending.text()).toContain(es.escalations.card.awaitingAnswer);
    expect(pending.text()).toContain('¿Qué versión usa?');
    expect(pending.text()).not.toContain(es.escalations.card.unanswered);
    expect(waiting.findAll('[data-part="pending-question"]')).toHaveLength(1);
    expect(waiting.get('[data-part="questions"]').text()).toContain(es.escalations.card.unanswered); // the older one
    expect(waiting.find('[data-part="answer"]').exists()).toBe(false);
    const answered = card(escalation({ state: 'IN_PROGRESS', takerId: 'tomas', informationRequests: [{ ...question, answer: 'La 4.2', answeredAt: '2026-10-13T11:30:00.000Z', answeredBy: 'ada' }] }));
    expect(answered.find('[data-part="pending-question"]').exists()).toBe(false);
    waiting.unmount();
    answered.unmount();
  });

  it('shows no activity before anyone wrote to whoever cannot write in it', () => {
    const closed = card(escalation({ state: 'RETURNED' }));
    expect(closed.text()).not.toContain(es.escalations.card.activity);
    const fresh = card(escalation());
    expect(fresh.find('.activity__thread').exists()).toBe(false);
    expect(fresh.find('[data-part="composer"]').exists()).toBe(true); // the foot of the activity, to write the first entry
    closed.unmount();
    fresh.unmount();
  });
});

describe('the actions it offers (ADR-0055 §1)', () => {
  it('offers the target team to take a pending one, redirect it and return it, and to write a note', async () => {
    const wrapper = card(escalation());
    expect(actionsOf(wrapper)).toEqual(['take', 'redirect', 'return']);
    expect(modesOf(wrapper)).toEqual(['note']);
    await wrapper.get('[data-part="take"]').trigger('click');
    await wrapper.get('[data-part="return"]').trigger('click');
    expect(wrapper.emitted('take')).toHaveLength(1);
    expect(wrapper.emitted('act')).toEqual([['return']]);
    wrapper.unmount();
  });

  it('offers to resolve only to whoever took it, or to a supervisor of the team, and a question for the help desk while it is worked', () => {
    const taken = escalation({ state: 'IN_PROGRESS', takerId: 'tomas' });
    expect(actionsOf(card(taken))).toEqual(['resolve', 'redirect', 'return']);
    expect(modesOf(card(taken))).toEqual(['note', 'request-information']);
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

  it('keeps the thread in its own scrolling area, reachable by keyboard, opened on the latest message', async () => {
    const notes = Array.from({ length: 3 }, (_, index) => ({ id: `n${String(index)}`, authorId: 'tomas', body: `Nota ${String(index)}`, createdAt: `2026-10-13T11:1${String(index)}:00.000Z` }));
    const wrapper = card(escalation({ state: 'IN_PROGRESS', takerId: 'tomas', notes }));
    await flushPromises();
    const thread = wrapper.get('[data-part="activity-thread"]');
    expect(thread.attributes('tabindex')).toBe('0'); // a scrolling area the keyboard can reach
    expect(thread.attributes('role')).toBe('region');
    expect(thread.attributes('aria-label')).toBe(es.escalations.card.activity);
    expect(thread.findAll('li').map((item) => item.text()).at(-1)).toContain('Nota 2'); // oldest first: the latest sits right above the composer
    wrapper.unmount();
  });

  it('lets the help desk answer the waiting question from the composer, by default, without quoting it again', async () => {
    const send = vi.fn<(action: EscalationAction) => Promise<boolean>>(() => Promise.resolve(true));
    const wrapper = card(escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] }), helpDesk, send);
    expect(wrapper.find('[role="group"]').exists()).toBe(false); // nothing of the toolbar is the help desk's
    expect(modesOf(wrapper)).toEqual(['provide-information', 'note']); // ADR-0056 §1: the help desk adds notes too
    expect(wrapper.find('[data-part="composer-question"]').exists()).toBe(false); // the question is right there in the thread
    expect(wrapper.get('[data-part="composer-send"]').text()).toBe(es.escalations.actions.provideInformation);
    await wrapper.get('[data-part="composer-text"] textarea').setValue('La 4.2');
    await wrapper.get('[data-part="composer"]').trigger('submit');
    await flushPromises();
    expect(send).toHaveBeenCalledWith({ kind: 'provide-information', text: 'La 4.2' });
    wrapper.unmount();
  });

  it('still lets the help desk answer when the waiting question is not there to show', () => {
    const wrapper = card(escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [] }), helpDesk);
    expect(modesOf(wrapper)).toEqual(['provide-information', 'note']);
    expect(wrapper.find('[data-part="composer-question"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('lets the team it is at only write notes while the help desk owes it an answer', () => {
    const wrapper = card(escalation({ state: 'AWAITING_INFORMATION', takerId: 'tomas', informationRequests: [question] }));
    expect(modesOf(wrapper)).toEqual(['note']);
    wrapper.unmount();
  });

  it('offers the help desk none of the target team\'s work, only a note while it is open (ADR-0056 §1)', () => {
    const wrapper = card(escalation(), helpDesk);
    expect(wrapper.find('[role="group"]').exists()).toBe(false);
    expect(modesOf(wrapper)).toEqual(['note']);
    expect(modesOf(card(escalation({ state: 'RESOLVED' }), helpDesk))).toEqual([]);
    wrapper.unmount();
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
      props: { escalation: escalation({ originTicketId: 'tk1', relatedLinkSkips: [{ ticketId: 'tk2', reason: 'CLOSED' }] }), me: helpDesk, lookup, now: NOW, send: sent },
      attachTo: document.body,
      global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' } } },
    });
    expect(skipped.find('[data-part="related-skips"]').exists()).toBe(true);
    skipped.unmount();
  });
});

