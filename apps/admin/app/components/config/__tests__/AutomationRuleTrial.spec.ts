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
function open(answer: AutomationTrialOutcome | Promise<AutomationTrialOutcome>) {
  const attempt = vi.fn<(ticketNumber: string) => Promise<AutomationTrialOutcome>>(() => Promise.resolve(answer));
  const submitted = vi.fn((event: Event) => event.preventDefault());
  const form = document.createElement('form'); // it lives in the form of the rule
  form.addEventListener('submit', submitted);
  document.body.append(form);
  const wrapper = mount(AutomationRuleTrial, { props: { rule: rule as never, names: { lookup: createLookup(EMPTY_DIRECTORY), aliases: [], customFields: [] }, attempt }, attachTo: form });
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
    expect(attempt).toHaveBeenCalledExactlyOnceWith('ibu-1042');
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
