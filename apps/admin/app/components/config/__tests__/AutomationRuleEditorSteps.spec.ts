// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import type { AutomationAction, AutomationRule } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { AutomationRuleActions } from '../../../composables/useAutomationRules';
import { AUTOMATION_EVENT_GROUPS, emptyRuleDraft, type RuleDraft } from '../../../utils/automation-rule-draft';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleEditor from '../AutomationRuleEditor.vue';

const copy = es.config.automations;
const attached: VueWrapper[] = [];
beforeEach(() => {
  vi.stubGlobal('useApi', () => vi.fn(() => Promise.resolve({ items: [] })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  while (attached.length) attached.pop()?.unmount();
});

const note = (text: string): AutomationAction => ({ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text } });
const notice = (template: string): AutomationAction => ({ type: 'SEND_CUSTOMER_NOTICE', template });
const priority = (value: 'LOW' | 'HIGH' | 'URGENT'): AutomationAction => ({ type: 'SET_PRIORITY', priority: value });
const ruleOf = (id: string, name: string, more: Partial<AutomationRule> = {}): AutomationRule =>
  ({ id, name, enabled: true, stopProcessing: false, trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [priority('HIGH')], version: 1, ...more }) as AutomationRule;

function edit(draft: Partial<RuleDraft>, more: { ruleId?: string; rules?: AutomationRule[] } = {}) {
  const create = vi.fn<AutomationRuleActions['create']>(() => Promise.resolve({ ok: true }));
  const tryRule = vi.fn<AutomationRuleActions['tryRule']>(() => Promise.resolve({ ok: false, code: 'AUTOMATION_TRIAL_TICKET_NOT_FOUND' }));
  const actions = { create, tryRule, update: vi.fn(() => Promise.resolve({ ok: true })), checkStatus: vi.fn(() => Promise.resolve(undefined)) } as unknown as AutomationRuleActions;
  const wrapper = mount(AutomationRuleEditor, {
    props: { draft: { ...emptyRuleDraft(), name: 'Urgentes', ...draft }, productId: 'p', lookup: createLookup(EMPTY_DIRECTORY), actions, rules: more.rules, editing: more.ruleId === undefined ? undefined : { ruleId: more.ruleId, version: 1 } },
    attachTo: document.body,
  });
  attached.push(wrapper);
  return { wrapper, create, tryRule };
}

/** The text of an element, its pieces one space apart. */
const wordsOf = (element: Element): string => {
  const pieces: string[] = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) pieces.push((walker.currentNode.textContent ?? '').trim());
  return pieces.filter((piece) => piece !== '').join(' ');
};
const steps = (wrapper: VueWrapper) => wrapper.findAll('[data-part="rule-step"]');
const texts = (wrapper: VueWrapper): string[] => steps(wrapper).map((step) => wordsOf(step.element));
const chosen = (wrapper: VueWrapper): string[] => steps(wrapper).filter((step) => step.attributes('aria-current') === 'step').map((step) => step.get('[data-part="step-title"]').text());
/** The steps whose detail is on the screen. */
const open = (wrapper: VueWrapper): string[] =>
  wrapper.findAll<HTMLElement>('[data-step]').filter((detail) => detail.element.style.display !== 'none').map((detail) => detail.get('h2').text());
const save = async (wrapper: VueWrapper): Promise<void> => {
  await wrapper.get('form').trigger('submit');
  await flushPromises();
};

describe('the steps of a rule', () => {
  it('say what each one holds, in the words of its sentence', () => {
    const { wrapper } = edit({
      conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }], any: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }] },
      actions: [priority('URGENT'), notice('Hola')],
      stopProcessing: true,
    });
    const { steps: words } = copy;
    expect(texts(wrapper)).toEqual([
      `${words.when} ${copy.eventName.TICKET_CREATED}`,
      `${words.if} El canal es correo ${words.anyAfterAll} La prioridad es Alta La prioridad es Urgente`,
      `${words.then} Cambia la prioridad a Urgente`,
      `${words.andThen} Envía un aviso al cliente ${copy.sentence.customerSees}`,
      `${words.after} ${copy.after.stops}`,
    ]);
  });

  it('say that a rule without conditions reaches every ticket, and what comes after one that goes on', () => {
    const { wrapper } = edit({});
    expect(texts(wrapper)[1]).toBe(`${copy.steps.if} ${copy.steps.everyTicket}`);
    expect(texts(wrapper).at(-1)).toBe(`${copy.steps.after} ${copy.after.goesOn}`);
  });

  it('show the detail of the chosen one only, starting with the trigger', async () => {
    const { wrapper } = edit({});
    expect([chosen(wrapper), open(wrapper)]).toEqual([[copy.steps.when], [copy.steps.whenTitle]]);
    await steps(wrapper)[1]!.trigger('click');
    expect([chosen(wrapper), open(wrapper)]).toEqual([[copy.steps.if], [copy.steps.ifTitle]]);
    await steps(wrapper).at(-1)!.trigger('click');
    expect([chosen(wrapper), open(wrapper)]).toEqual([[copy.steps.after], [copy.steps.afterTitle]]);
  });

  it('put the whole rule in one sentence, which follows what is typed', async () => {
    const { wrapper } = edit({ trigger: { kind: 'TIME', amount: 2, unit: 'DAYS', statusScope: 'SOLVED', statusId: null }, actions: [priority('HIGH')] });
    const sentence = () => wrapper.get('[data-part="rule-sentence"]').text();
    expect(sentence()).toBe('Tras 2 días en Resuelto, cambia la prioridad a Alta.');
    await wrapper.get('[data-part="automation-time-amount"] input').setValue('');
    expect(sentence()).toBe('Tras … días en Resuelto, cambia la prioridad a Alta.');
    await wrapper.get('[data-part="after-stops"]').setValue(true);
    expect(sentence()).toBe(`Tras … días en Resuelto, cambia la prioridad a Alta. ${copy.stops.title}`);
  });
});

describe('an error of the form in its step', () => {
  it('opens the step of the first one, marks every step that has one and gives its field the focus', async () => {
    const { wrapper, create } = edit({ conditions: { all: [{ field: 'STATUS', operator: 'IS', value: '' }], any: [] }, actions: [priority('HIGH'), note('')] });
    expect(wrapper.findAll('[data-part="step-error"]')).toHaveLength(0);
    await save(wrapper);
    expect(create).not.toHaveBeenCalled();
    expect(open(wrapper)).toEqual([copy.steps.ifTitle]);
    expect(wrapper.get('[data-part="condition-all-0"]').element.contains(document.activeElement)).toBe(true);
    expect(steps(wrapper).map((step) => step.find('[data-part="step-error"]').exists())).toEqual([false, true, false, true, false]);
    expect(steps(wrapper)[3]!.get('[data-part="step-error"]').text()).toBe(copy.editor.validation.noteText);
    await steps(wrapper)[3]!.trigger('click');
    await wrapper.get('[data-part="automation-action-1"] textarea').setValue('Lista');
    expect(steps(wrapper)[3]!.find('[data-part="step-error"]').exists()).toBe(false);
  });
});

describe('the actions of a rule', () => {
  const add = async (wrapper: VueWrapper, type: string): Promise<void> => {
    await wrapper.get('[data-part="add-action"]').trigger('click');
    await wrapper.get(`[data-part="pick-${type}"]`).trigger('click');
  };

  it('are added by choosing what to do, which opens the new one', async () => {
    const { wrapper, create } = edit({});
    await wrapper.get('[data-part="add-action"]').trigger('click');
    expect([chosen(wrapper), open(wrapper)]).toEqual([[], [copy.steps.addTitle]]);
    expect(steps(wrapper)).toHaveLength(4);
    expect(wrapper.findAll('[data-part^="pick-"]').map((pick) => pick.text())).toEqual(expect.arrayContaining(Object.values(copy.runs.action)));
    await wrapper.get('[data-part="pick-ADD_INTERNAL_NOTE"]').trigger('click');
    expect(steps(wrapper)).toHaveLength(5);
    expect(chosen(wrapper)).toEqual([copy.steps.andThen]);
    expect(open(wrapper)).toEqual([copy.editor.actionNumber.replace('{n}', '2')]);
    await wrapper.get('[data-part="automation-action-1"] textarea').setValue('Hola');
    await save(wrapper);
    expect(create.mock.calls[0]![0].actions).toEqual([...emptyRuleDraft().actions, note('Hola')]);
  });

  it('change places from their detail, which stays open with what it holds', async () => {
    const { wrapper, create } = edit({ actions: [priority('LOW'), note('uno'), priority('URGENT')] });
    await steps(wrapper)[3]!.trigger('click');
    const buttons = (index: number) => wrapper.get(`[data-part="automation-action-${index}"]`).findAll('[data-part^="action-move"]').map((button) => button.text());
    expect([buttons(0), buttons(1), buttons(2)]).toEqual([[copy.moveDown], [copy.moveUp, copy.moveDown], [copy.moveUp]]);
    await wrapper.get('[data-part="automation-action-1"] [data-part="action-move-up"]').trigger('click');
    await flushPromises();
    expect(texts(wrapper).slice(2, 5)).toEqual([`${copy.steps.then} Deja una nota interna`, `${copy.steps.andThen} Cambia la prioridad a Baja`, `${copy.steps.andThen} Cambia la prioridad a Urgente`]);
    expect(chosen(wrapper)).toEqual([copy.steps.then]);
    expect((wrapper.get('[data-part="automation-action-0"] textarea').element as HTMLTextAreaElement).value).toBe('uno');
    expect(wrapper.get('[data-part="automation-action-0"]').element.contains(document.activeElement)).toBe(true);
    await save(wrapper);
    expect(create.mock.calls[0]![0].actions).toEqual([note('uno'), priority('LOW'), priority('URGENT')]);
  });

  it('leave the one that takes their place open when removed, or the one before at the end', async () => {
    const { wrapper } = edit({ actions: [priority('LOW'), note('uno'), priority('URGENT')] });
    await steps(wrapper)[3]!.trigger('click');
    await wrapper.get('[data-part="automation-action-1"] [data-part="remove-action"]').trigger('click');
    expect(texts(wrapper).slice(2, 4)).toEqual([`${copy.steps.then} Cambia la prioridad a Baja`, `${copy.steps.andThen} Cambia la prioridad a Urgente`]);
    expect(chosen(wrapper)).toEqual([copy.steps.andThen]);
    await wrapper.get('[data-part="automation-action-1"] [data-part="remove-action"]').trigger('click');
    expect(chosen(wrapper)).toEqual([copy.steps.then]);
    await add(wrapper, 'SET_TOPIC');
    expect(chosen(wrapper)).toEqual([copy.steps.andThen]);
  });
});

describe('what comes after a rule', () => {
  const rules = [ruleOf('a', 'Primera'), ruleOf('b', 'Segunda'), ruleOf('c', 'Apagada', { enabled: false }), ruleOf('d', 'SLA', { trigger: { type: 'EVENT', event: 'SLA_BREACHED' } }), ruleOf('e', 'Tercera')];
  const after = (wrapper: VueWrapper): string => wordsOf(wrapper.get('[data-part="after-rules"]').element);

  it('names the rules below it, and says they are left out when it stops', async () => {
    const { wrapper, create } = edit({}, { ruleId: 'a', rules });
    expect(after(wrapper)).toBe(`${copy.after.next} «Segunda», «Tercera»`);
    await wrapper.get('[data-part="after-stops"]').setValue(true);
    expect(after(wrapper)).toBe(`${copy.after.leftOut} «Segunda», «Tercera»`);
    expect(create).not.toHaveBeenCalled();
  });

  it('follows the trigger as it is chosen', async () => {
    const { wrapper } = edit({}, { ruleId: 'a', rules });
    await wrapper.get('[data-part="automation-event"] input[value="SLA_BREACHED"]').setValue(true);
    expect(after(wrapper)).toBe(`${copy.after.next} «SLA»`);
  });

  it('says there is none below the last one, or a new one, which goes last', () => {
    expect(after(edit({}, { ruleId: 'e', rules }).wrapper)).toBe(`${copy.after.next} ${copy.after.none}`);
    expect(after(edit({}, { rules }).wrapper)).toBe(`${copy.after.next} ${copy.after.none}`);
  });

  it('saves whether it stops', async () => {
    const { wrapper, create } = edit({});
    await wrapper.get('[data-part="after-stops"]').setValue(true);
    await save(wrapper);
    expect(create.mock.calls[0]![0].stopProcessing).toBe(true);
  });
});

describe('the bar of the editor', () => {
  it('says when there are changes to save, and only then', async () => {
    const { wrapper } = edit({});
    const name = wrapper.get('[data-part="automation-rule-name"] input');
    expect(wrapper.find('[data-part="rule-unsaved"]').exists()).toBe(false);
    await name.setValue('Otra');
    expect(wrapper.get('[data-part="rule-unsaved"]').text()).toBe(copy.unsaved);
    await name.setValue('Urgentes');
    expect(wrapper.find('[data-part="rule-unsaved"]').exists()).toBe(false);
  });

  it('goes back to every rule', async () => {
    const { wrapper } = edit({});
    const back = wrapper.get('[data-part="automation-cancel"]');
    expect(back.text()).toBe(copy.backToAll);
    await back.trigger('click');
    expect(wrapper.emitted('cancel')).toHaveLength(1);
  });
});

describe('the steps on a phone', () => {
  const original = window.matchMedia.bind(window);
  beforeEach(() => {
    window.matchMedia = ((query: string) => ({ matches: query === '(max-width: 47.99rem)', media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia;
  });
  afterEach(() => {
    window.matchMedia = original;
  });
  const onPhone = async (draft: Partial<RuleDraft> = {}) => {
    const { wrapper } = edit(draft);
    await flushPromises();
    return wrapper;
  };
  const visible = (wrapper: VueWrapper, selector: string): boolean => wrapper.get<HTMLElement>(selector).element.closest<HTMLElement>('[style*="display: none"]') === null;
  /** What is on the screen: the steps, or the detail of one. */
  const screen = (wrapper: VueWrapper): string[] => [...(visible(wrapper, '[data-part="automation-actions"]') ? ['steps'] : []), ...(visible(wrapper, '[data-part="step-detail"]') ? ['detail'] : [])];
  const step = (wrapper: VueWrapper, index: number) => steps(wrapper)[index]!;

  it('are one screen, and the detail of the chosen one another, with the focus on its title', async () => {
    const wrapper = await onPhone();
    expect(screen(wrapper)).toEqual(['steps']);
    await step(wrapper, 1).trigger('click');
    await flushPromises();
    expect(screen(wrapper)).toEqual(['detail']);
    expect(open(wrapper)).toEqual([copy.steps.ifTitle]);
    expect(document.activeElement?.textContent?.trim()).toBe(copy.steps.ifTitle);
    expect(visible(wrapper, '[data-part="automation-rule-name"]')).toBe(false);
    expect(visible(wrapper, '[data-part="automation-cancel"]')).toBe(false);
  });

  it('come back with «Listo», with the focus on the one that was open', async () => {
    const wrapper = await onPhone();
    await step(wrapper, 1).trigger('click');
    const done = wrapper.get('[data-part="step-done"]');
    expect(done.text()).toBe(copy.steps.done);
    await done.trigger('click');
    await flushPromises();
    expect(screen(wrapper)).toEqual(['steps']);
    expect(document.activeElement).toBe(step(wrapper, 1).element);
    expect(wrapper.emitted('cancel')).toBeUndefined();
  });

  it('come back once an action is taken out, since its detail is gone', async () => {
    const wrapper = await onPhone({ actions: [priority('HIGH'), note('Hola')] });
    await step(wrapper, 2).trigger('click');
    await wrapper.get('[data-part="automation-action-0"] [data-part="remove-action"]').trigger('click');
    await flushPromises();
    expect(screen(wrapper)).toEqual(['steps']);
    expect(document.activeElement).toBe(step(wrapper, 2).element);
  });

  it('give way to the detail that asks for what is missing when saving', async () => {
    const wrapper = await onPhone({ actions: [note('')] });
    await save(wrapper);
    expect(screen(wrapper)).toEqual(['detail']);
    expect(document.activeElement?.tagName).toBe('TEXTAREA');
  });

  it('are beside the detail anywhere else', async () => {
    window.matchMedia = original;
    const wrapper = await onPhone();
    expect(visible(wrapper, '[data-part="automation-actions"]')).toBe(true);
    expect(open(wrapper)).toEqual([copy.steps.whenTitle]);
    expect(wrapper.find('[data-part="step-done"]').exists()).toBe(false);
  });
});

describe('trying the rule on a ticket', () => {
  const openTrial = async (wrapper: VueWrapper): Promise<void> => {
    await wrapper.get('[data-part="rule-try"]').trigger('click');
    await flushPromises();
  };
  const run = async (wrapper: VueWrapper): Promise<void> => {
    await wrapper.get('[data-part="rule-trial"] input').setValue('IBU-1');
    await wrapper.get('[data-part="trial-run"]').trigger('click');
    await flushPromises();
  };

  it('opens beside the steps, with the focus on the number, and tries the rule as it is in the form', async () => {
    const { wrapper, create, tryRule } = edit({ name: '', actions: [priority('LOW')] });
    await openTrial(wrapper);
    expect([chosen(wrapper), open(wrapper)]).toEqual([[], [copy.trial.open]]);
    expect(document.activeElement).toBe(wrapper.get('[data-part="rule-trial"] input').element);
    await run(wrapper);
    expect(tryRule).toHaveBeenCalledExactlyOnceWith('IBU-1', { trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [priority('LOW')] }, undefined, undefined, undefined); // its name decides nothing; no escalation team, request product or origin state for a rule by another trigger
    expect(create).not.toHaveBeenCalled();
  });

  it('asks the API for nothing while the rule lacks something, and marks the steps that do, but not the name', async () => {
    const { wrapper, tryRule } = edit({ name: '', actions: [note('')] });
    await openTrial(wrapper);
    await run(wrapper);
    expect(tryRule).not.toHaveBeenCalled();
    expect(wrapper.get('[data-part="trial-error"]').text()).toBe(copy.trial.incomplete);
    expect(open(wrapper)).toEqual([copy.trial.open]);
    expect(steps(wrapper).map((step) => step.find('[data-part="step-error"]').exists())).toEqual([false, false, true, false]);
    expect(wrapper.get('[data-part="automation-rule-name"]').find('[aria-invalid="true"]').exists()).toBe(false);
    await save(wrapper);
    expect(wrapper.get('[data-part="automation-rule-name"]').find('[aria-invalid="true"]').exists()).toBe(true);
  });
});

describe('the events of the trigger step', () => {
  it('describe each one under its name, and the radio points to that description', () => {
    const { wrapper } = edit({});
    const radios = wrapper.findAll<HTMLInputElement>('input[type="radio"][name$="-event"]');
    const events = AUTOMATION_EVENT_GROUPS.flatMap(({ events: group }) => group);
    expect(radios.map((radio) => radio.element.value)).toEqual(events);
    for (const radio of radios) {
      const description = document.getElementById(radio.attributes('aria-describedby') ?? '');
      expect(description?.textContent?.trim(), radio.element.value).toBe(copy.eventDescription[radio.element.value as keyof typeof copy.eventDescription]);
    }
    const ids = radios.map((radio) => radio.attributes('aria-describedby'));
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// ADR-0151 §2: the products the condition offers are the targets of an internal request, minus the product of the rule.
describe('the products of the condition on the request', () => {
  const OWN = 'p'; // the product of the form in these specs
  const OTHER = '00000000-0000-7000-8000-0000000000c1';
  it('are read from the targets of an internal request and leave out the product of the rule', async () => {
    vi.stubGlobal('useApi', () => vi.fn(() => Promise.resolve({ items: [{ id: OWN, name: 'Own', topics: [] }, { id: OTHER, name: 'Technology', topics: [] }] })));
    const { wrapper } = edit({ trigger: { kind: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: OTHER }], any: [] } }, { ruleId: undefined });
    await flushPromises();
    await steps(wrapper)[1]!.trigger('click');
    const values = wrapper.get('[data-part="condition-all-0"]').findAll('select')[2]!.findAll('option').map((option) => option.attributes('value'));
    expect(values).toEqual([OTHER]);
  });
});
