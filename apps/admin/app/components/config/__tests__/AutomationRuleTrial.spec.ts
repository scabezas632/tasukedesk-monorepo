// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { AutomationRuleTrial as Trial } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { AutomationTrialOutcome } from '../../../composables/useAutomationRules';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleTrial from '../AutomationRuleTrial.vue';

const copy = es.config.automations.trial;
const rule = { trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] } as const;
const applies: Trial = {
  ticket: { id: 't1', number: 'IBU-1042', subject: 'No puedo pagar' },
  applies: true,
  time: null,
  conditions: { all: [{ holds: true, actual: 'NORMAL' }], any: [] },
  actions: [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }],
};
const not: Trial = { ...applies, applies: false, conditions: { all: [{ holds: false, actual: 'LOW' }], any: [] }, actions: [] };

const attached: VueWrapper[] = [];
afterEach(() => {
  while (attached.length) attached.pop()?.unmount();
});
const TEAM_ID = '00000000-0000-7000-8000-0000000000b1';
const OTHER_TEAM_ID = '00000000-0000-7000-8000-0000000000b2';
const teams = createLookup({
  ...EMPTY_DIRECTORY,
  teams: [
    { id: TEAM_ID, productId: 'p', name: 'Help desk', level: 1, helpDesk: true, memberIds: [] },
    { id: OTHER_TEAM_ID, productId: 'p', name: 'Technology', level: 2, helpDesk: false, memberIds: [] },
  ],
});
function open(answer: AutomationTrialOutcome | Promise<AutomationTrialOutcome>, tried: object = rule, lookup = createLookup(EMPTY_DIRECTORY), products?: { id: string; name: string }[]) {
  const attempt = vi.fn<(ticketNumber: string, escalationTeamId?: string, internalRequestProductId?: string) => Promise<AutomationTrialOutcome>>(() => Promise.resolve(answer));
  const submitted = vi.fn((event: Event) => event.preventDefault());
  const form = document.createElement('form'); // it lives in the form of the rule
  form.addEventListener('submit', submitted);
  document.body.append(form);
  const wrapper = mount(AutomationRuleTrial, { props: { rule: tried as never, names: { lookup, aliases: [], customFields: [], products }, attempt }, attachTo: form });
  attached.push(wrapper);
  const run = async (number: string): Promise<void> => {
    await wrapper.get('input').setValue(number);
    await wrapper.get('[data-part="trial-run"]').trigger('click');
    await flushPromises();
  };
  return { wrapper, attempt, submitted, run };
}
/** The text of each line, its two columns one space apart. */
const lines = (wrapper: VueWrapper, part: string): string[] =>
  wrapper.findAll(`[data-part="${part}"]`).map((line) => [...line.element.children].map((column) => (column.textContent ?? '').trim().replace(/\s+/g, ' ')).join(' '));

describe('trying a rule on a ticket', () => {
  it('says that it would apply, what it would do and what each condition found', async () => {
    const { wrapper, attempt, run } = open({ ok: true, trial: applies });
    await run(' ibu-1042 ');
    expect(attempt).toHaveBeenCalledExactlyOnceWith('ibu-1042', undefined, undefined, undefined);
    expect(wrapper.get('[role="status"]').text()).toBe(copy.applies);
    expect(wrapper.get('[data-part="trial-ticket"]').text()).toBe('IBU-1042 · No puedo pagar');
    expect(lines(wrapper, 'trial-action')).toEqual([`${copy.outcome.DONE} Prioridad: Normal →${es.config.automations.runs.became} Alta`]);
    expect(lines(wrapper, 'trial-check')).toEqual([`${copy.holds} La prioridad es Normal En el ticket: Normal`]);
    expect(wrapper.get('[data-part="trial-scope"]').text().replace(/\s+/g, ' ')).toBe(
      'Es solo una prueba: no cambia el ticket ni avisa a nadie. Mira el ticket como está ahora y solo esta regla, sin las demás. Se prueba como si acabara de ocurrir esto: «Se crea un ticket».',
    );
  });

  it('says that it would not apply and which condition fails, with nothing it would do', async () => {
    const { wrapper, run } = open({ ok: true, trial: not });
    await run('IBU-1042');
    expect(wrapper.get('[role="status"]').text()).toBe('La regla no se aplicaría a este ticket.');
    expect(lines(wrapper, 'trial-check')).toEqual([`${copy.fails} La prioridad es Normal En el ticket: Baja`]);
    expect(lines(wrapper, 'trial-action')).toEqual([]);
  });

  it('runs with Enter too, without sending the form it lives in', async () => {
    const { wrapper, attempt, submitted } = open({ ok: true, trial: applies });
    await wrapper.get('input').setValue('IBU-1042');
    await wrapper.get('input').trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(attempt).toHaveBeenCalledTimes(1);
    expect(submitted).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="trial-run"]').attributes('type')).toBe('button');
  });

  it('asks for a number, and says at the field when no ticket has it', async () => {
    const { wrapper, attempt, run } = open({ ok: false, code: 'AUTOMATION_TRIAL_TICKET_NOT_FOUND' });
    await run('  ');
    expect(attempt).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain(copy.numberMissing);
    await run('IBU-9');
    expect(wrapper.text()).toContain(es.errors.AUTOMATION_TRIAL_TICKET_NOT_FOUND);
    expect(wrapper.get('input').attributes('aria-invalid')).toBe('true');
    await wrapper.get('input').setValue('IBU-10');
    expect(wrapper.get('input').attributes('aria-invalid')).toBeUndefined();
  });

  it.each([
    ['INCOMPLETE_RULE', copy.incomplete],
    ['AUTOMATION_RULE_TAG_UNAVAILABLE', es.errors.AUTOMATION_RULE_TAG_UNAVAILABLE],
    ['SOMETHING_ELSE', es.errors.UNKNOWN],
  ])('says why it could not try the rule: %s', async (code, said) => {
    const { wrapper, run } = open({ ok: false, code });
    await run('IBU-1042');
    expect(wrapper.get('[data-part="trial-error"]').text()).toBe(said);
    expect(wrapper.get('input').attributes('aria-invalid')).toBeUndefined();
  });

  it('drops what it found once the rule changes, keeps the number and says to try again', async () => {
    const { wrapper, run } = open({ ok: true, trial: applies });
    await run('IBU-1042');
    await wrapper.setProps({ rule: { ...rule, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] } as never });
    expect(wrapper.find('[data-part="trial-check"]').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe(copy.changed);
    expect(wrapper.get('input').element.value).toBe('IBU-1042');
  });

  it('never shows the answer for a rule that changed while it was asked', async () => {
    let answer: (outcome: AutomationTrialOutcome) => void = () => undefined;
    const { wrapper, run } = open(new Promise<AutomationTrialOutcome>((resolve) => (answer = resolve)));
    await run('IBU-1042');
    expect(wrapper.get('[data-part="trial-run"]').attributes('aria-busy')).toBe('true');
    await wrapper.setProps({ rule: { ...rule, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }] } as never });
    answer({ ok: true, trial: applies });
    await flushPromises();
    expect(wrapper.find('[data-part="trial-check"]').exists()).toBe(false);
    expect(wrapper.get('[role="status"]').text()).toBe(copy.changed);
    expect(wrapper.get('[data-part="trial-run"]').attributes('aria-busy')).toBeUndefined();
  });
});

// ADR-0149 §4: a rule by «Se deriva a un equipo» is tried as if the escalation had reached a team.
describe('trying a rule that runs when a ticket is escalated to a team', () => {
  const escalated = (conditions: object) => ({ trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, conditions, actions: [{ type: 'ADD_TICKET_TAG', tagId: 't' }] });
  const on = (operator: 'IS' | 'IS_NOT', value: string) => ({ field: 'ESCALATION_TEAM', operator, value });
  const copyEscalated = es.config.automations.trial.escalatedTo;

  it('shows no team choice for any other trigger, and sends none', async () => {
    const { wrapper, attempt, run } = open({ ok: true, trial: applies }, rule, teams);
    expect(wrapper.find('[data-part="trial-escalation-team"]').exists()).toBe(false);
    await run('IBU-1042');
    expect(attempt).toHaveBeenCalledExactlyOnceWith('IBU-1042', undefined, undefined, undefined);
  });

  it('asks «Derivado a», preselected with the team of the first condition that says «es», and sends it', async () => {
    const tried = escalated({ all: [on('IS_NOT', OTHER_TEAM_ID), on('IS', TEAM_ID)], any: [] });
    const { wrapper, attempt, run } = open({ ok: true, trial: applies }, tried, teams);
    const select = wrapper.get('[data-part="trial-escalation-team"] select');
    expect(wrapper.get('[data-part="trial-escalation-team"]').text()).toContain(copyEscalated);
    expect((select.element as HTMLSelectElement).value).toBe(TEAM_ID);
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', TEAM_ID, undefined, undefined);
    await select.setValue(OTHER_TEAM_ID);
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', OTHER_TEAM_ID, undefined, undefined);
  });

  // Review R3-002: the answer was for the team that was asked; another team drops it, shown or on its way.
  it('drops what it found for a team once another team is chosen', async () => {
    const { wrapper, run } = open({ ok: true, trial: applies }, escalated({ all: [on('IS', TEAM_ID)], any: [] }), teams);
    await run('IBU-1042');
    expect(wrapper.find('[data-part="trial-check"]').exists()).toBe(true);
    await wrapper.get('[data-part="trial-escalation-team"] select').setValue(OTHER_TEAM_ID);
    expect(wrapper.find('[data-part="trial-check"]').exists()).toBe(false);
    expect(wrapper.get('input').element.value).toBe('IBU-1042');
  });

  it('never shows the answer for a team that was changed while it was asked', async () => {
    let answer: (outcome: AutomationTrialOutcome) => void = () => undefined;
    const { wrapper, run } = open(new Promise<AutomationTrialOutcome>((resolve) => (answer = resolve)), escalated({ all: [on('IS', TEAM_ID)], any: [] }), teams);
    await run('IBU-1042');
    await wrapper.get('[data-part="trial-escalation-team"] select').setValue(OTHER_TEAM_ID);
    answer({ ok: true, trial: applies });
    await flushPromises();
    expect(wrapper.find('[data-part="trial-check"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="trial-run"]').attributes('aria-busy')).toBeUndefined();
  });

  it('starts empty without such a condition, and then sends no team', async () => {
    const { wrapper, attempt, run } = open({ ok: true, trial: applies }, escalated({ all: [on('IS_NOT', TEAM_ID)], any: [] }), teams);
    expect((wrapper.get('[data-part="trial-escalation-team"] select').element as HTMLSelectElement).value).toBe('');
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', undefined, undefined, undefined);
  });
});

// ADR-0151 §4: a rule by «Se abre una solicitud interna» is tried as if a request to a product had just been opened.
describe('trying a rule that runs when an internal request is opened', () => {
  const PRODUCT_ID = '00000000-0000-7000-8000-0000000000c1';
  const OTHER_PRODUCT_ID = '00000000-0000-7000-8000-0000000000c2';
  const products = [{ id: PRODUCT_ID, name: 'Technology' }, { id: OTHER_PRODUCT_ID, name: 'Onboarding' }];
  const opened = (conditions: object) => ({ trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions, actions: [{ type: 'ADD_TICKET_TAG', tagId: 't' }] });
  const on = (operator: 'IS' | 'IS_NOT', value: string) => ({ field: 'INTERNAL_REQUEST_PRODUCT', operator, value });
  const part = '[data-part="trial-internal-request-product"]';

  it('shows no product choice for any other trigger, and sends none', async () => {
    const { wrapper, attempt, run } = open({ ok: true, trial: applies }, rule, undefined, products);
    expect(wrapper.find(part).exists()).toBe(false);
    await run('IBU-1042');
    expect(attempt).toHaveBeenCalledExactlyOnceWith('IBU-1042', undefined, undefined, undefined);
  });

  it('asks «Solicitud a», preselected with the product of the first condition that says «es», and sends it', async () => {
    const { wrapper, attempt, run } = open({ ok: true, trial: applies }, opened({ all: [on('IS_NOT', OTHER_PRODUCT_ID), on('IS', PRODUCT_ID)], any: [] }), undefined, products);
    const select = wrapper.get(`${part} select`);
    expect(wrapper.get(part).text()).toContain(es.config.automations.trial.requestTo);
    expect((select.element as HTMLSelectElement).value).toBe(PRODUCT_ID);
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', undefined, PRODUCT_ID, undefined);
    await select.setValue(OTHER_PRODUCT_ID);
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', undefined, OTHER_PRODUCT_ID, undefined);
  });

  it('starts empty without such a condition, and then sends no product', async () => {
    const { wrapper, attempt, run } = open({ ok: true, trial: applies }, opened({ all: [on('IS_NOT', PRODUCT_ID)], any: [] }), undefined, products);
    expect((wrapper.get(`${part} select`).element as HTMLSelectElement).value).toBe('');
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', undefined, undefined, undefined);
  });
});

// ADR-0154 §6: a rule by «Termina el ticket de origen» is tried as if the origin ticket had just ended in the state that is asked.
describe('trying a rule that runs when the origin ticket ends', () => {
  const ended = (conditions: object = { all: [], any: [] }) => ({ trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, conditions, actions: [{ type: 'ADD_TICKET_TAG', tagId: 't' }] });
  const part = '[data-part="trial-origin-state"]';

  it('shows no state choice for any other trigger, and sends none', async () => {
    const { wrapper, attempt, run } = open({ ok: true, trial: applies });
    expect(wrapper.find(part).exists()).toBe(false);
    await run('IBU-1042');
    expect(attempt).toHaveBeenCalledExactlyOnceWith('IBU-1042', undefined, undefined, undefined);
  });

  it('asks «Estado del ticket de origen», optional, with the three states, and sends the one chosen', async () => {
    const { wrapper, attempt, run } = open({ ok: true, trial: applies }, ended());
    const select = wrapper.get(`${part} select`);
    expect(wrapper.get(part).text()).toContain('Estado del ticket de origen');
    expect(select.findAll('option').map((option) => [option.attributes('value'), option.text()])).toEqual([['', es.config.automations.trial.originStateNone], ['SOLVED', 'Resuelto'], ['CLOSED', 'Cerrado'], ['DISCARDED', 'Descartado']]);
    expect((select.element as HTMLSelectElement).value).toBe('');
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', undefined, undefined, undefined);
    await select.setValue('CLOSED');
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', undefined, undefined, 'CLOSED');
  });

  it('starts on the state of the first condition that says «es»', async () => {
    const on = (operator: 'IS' | 'IS_NOT', value: string) => ({ field: 'ORIGIN_TICKET_STATE', operator, value });
    const { wrapper, attempt, run } = open({ ok: true, trial: applies }, ended({ all: [on('IS_NOT', 'SOLVED'), on('IS', 'DISCARDED')], any: [] }));
    expect((wrapper.get(`${part} select`).element as HTMLSelectElement).value).toBe('DISCARDED');
    await run('IBU-1042');
    expect(attempt).toHaveBeenLastCalledWith('IBU-1042', undefined, undefined, 'DISCARDED');
  });

  it('drops the answer when another state is asked', async () => {
    const { wrapper, run } = open({ ok: true, trial: applies }, ended());
    await run('IBU-1042');
    expect(wrapper.find('[data-part="trial-ticket"]').exists()).toBe(true);
    await wrapper.get(`${part} select`).setValue('SOLVED');
    expect(wrapper.find('[data-part="trial-ticket"]').exists()).toBe(false);
  });

  it('says the trigger never runs on a ticket that did not come from an internal request', async () => {
    const never: Trial = { ...applies, applies: false, reason: 'TRIGGER_NEVER_RUNS_ON_TICKET', conditions: { all: [], any: [] }, actions: [] };
    const { wrapper, run } = open({ ok: true, trial: never }, ended());
    await run('IBU-1042');
    expect(wrapper.get('[data-part="trial-never-runs"]').text()).toBe('Este ticket no nació de una solicitud interna: el disparador Termina el ticket de origen nunca corre sobre él.');
    expect(wrapper.get('[role="status"]').text()).toBe(copy.appliesNot);
    expect(wrapper.find('[data-part="trial-action"]').exists()).toBe(false);
  });

  it('says nothing of it when the trial has no such reason', async () => {
    const { wrapper, run } = open({ ok: true, trial: not }, ended());
    await run('IBU-1042');
    expect(wrapper.find('[data-part="trial-never-runs"]').exists()).toBe(false);
  });
});
