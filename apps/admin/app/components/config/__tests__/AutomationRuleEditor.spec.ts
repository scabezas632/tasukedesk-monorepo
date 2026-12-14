// @vitest-environment happy-dom
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import type { AutomationRuleActions } from '../../../composables/useAutomationRules';
import type { RuleDraft } from '../../../utils/automation-rule-draft';
import { emptyRuleDraft } from '../../../utils/automation-rule-draft';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleActionEditor from '../AutomationRuleActionEditor.vue';
import AutomationRuleConditionsEditor from '../AutomationRuleConditionsEditor.vue';
import AutomationRuleEditor from '../AutomationRuleEditor.vue';

const STATUS_ID = '00000000-0000-7000-8000-0000000000dd';
const lookup = createLookup({
  ...EMPTY_DIRECTORY,
  statuses: [{ id: STATUS_ID, name: 'Open custom', category: 'OPEN', archived: false, syncRole: null }],
});

const attached: VueWrapper[] = [];
beforeEach(() => {
  vi.stubGlobal('useApi', () => vi.fn(() => Promise.resolve({ items: [] })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  while (attached.length) attached.pop()?.unmount();
});

function actions(create = vi.fn(() => Promise.resolve({ ok: true }))): AutomationRuleActions {
  return {
    enable: vi.fn(),
    disable: vi.fn(),
    create,
    update: vi.fn(() => Promise.resolve({ ok: true })),
    remove: vi.fn(),
    reorder: vi.fn(),
    checkStatus: vi.fn(() => Promise.resolve(undefined)),
  };
}

function mountEditor(draft: RuleDraft, ruleId?: string, version = 1) {
  const create = vi.fn(() => Promise.resolve({ ok: true }));
  const update = vi.fn(() => Promise.resolve({ ok: true }));
  const wrapper = mount(AutomationRuleEditor, {
    props: { draft, productId: 'p', lookup, actions: { ...actions(create), update }, editing: ruleId === undefined ? undefined : { ruleId, version } },
    attachTo: document.body,
  });
  attached.push(wrapper);
  return { wrapper, create, update };
}

/** The error said at one part of the form. */
const errorAt = (wrapper: VueWrapper, part: string): string => wrapper.get(`[data-part="${part}"] [data-part="error"]`).text();
const timeScopeSelect = (wrapper: VueWrapper) => wrapper.get('[data-part="automation-time-scope"] select');
const timeStatusSelect = (wrapper: VueWrapper) => wrapper.get('[data-part="automation-time-status"] select');
const timeScopeValues = (wrapper: VueWrapper) => {
  const select = timeScopeSelect(wrapper).element as HTMLSelectElement;
  return [...select.options].map((option) => option.value);
};

describe('the logged-in agent in the rule (ADR-0134 §3)', () => {
  it('hands the logged-in agent to the conditions and to every action, who goes first in their agent choices', () => {
    const create = vi.fn(() => Promise.resolve({ ok: true }));
    const wrapper = mount(AutomationRuleEditor, { props: { draft: { ...emptyRuleDraft(), name: 'Nueva' }, productId: 'p', lookup, actions: actions(create), meId: 'me1' }, attachTo: document.body });
    attached.push(wrapper);
    expect(wrapper.getComponent(AutomationRuleConditionsEditor).props('meId')).toBe('me1');
    expect(wrapper.findAllComponents({ name: 'AutomationRuleActionEditor' }).map((editor) => editor.props('meId') as unknown)).toEqual(['me1']);
  });
});

describe('the trigger of an automation rule', () => {
  // ADR-0118 §13 (Q6): «Campos modificados» runs a rule when the ticket's custom field values change.
  it('offers «Campos modificados» among the events', () => {
    const { wrapper } = mountEditor({ ...emptyRuleDraft(), name: 'Nueva' });
    const select = wrapper.get('[data-part="automation-event"] select').element as HTMLSelectElement;
    const option = [...select.options].find((candidate) => candidate.value === 'CUSTOM_FIELDS_CHANGED');
    expect(option?.text.trim()).toBe('Cuando se modifican los campos');
  });
});

describe('the time unit of an automation rule', () => {
  it('offers plain units', () => {
    const { wrapper } = mountEditor({
      ...emptyRuleDraft(),
      name: 'Nueva',
      trigger: { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'any', statusId: null },
    });
    const select = wrapper.get('[data-part="automation-time-unit"] select').element as HTMLSelectElement;
    expect([...select.options].map((option) => option.text.trim())).toEqual(['Minutos', 'Horas', 'Días']);
    expect(select.value).toBe('DAYS');
  });
});

describe('the time amount of an automation rule', () => {
  it.each(['0', '', 'abc', '1.5', '1e2', '0x10', '-3', ' 2 3'])('refuses to save the amount %j instead of turning it into 1', async (typed) => {
    const { wrapper, create } = mountEditor({
      ...emptyRuleDraft(),
      name: 'Nueva',
      trigger: { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'any', statusId: null },
    });
    await wrapper.get('[data-part="automation-time-amount"] input').setValue(typed);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).not.toHaveBeenCalled();
    expect(errorAt(wrapper, 'automation-time-amount')).toBe(es.config.automations.editor.validation.timeAmount);
  });

  it('saves an amount typed as whole digits', async () => {
    const { wrapper, create } = mountEditor({
      ...emptyRuleDraft(),
      name: 'Nueva',
      trigger: { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'any', statusId: null },
    });
    await wrapper.get('[data-part="automation-time-amount"] input').setValue(' 12 ');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ trigger: expect.objectContaining({ kind: 'TIME', amount: 12 }) }));
  });

  it('keeps an emptied amount empty while the admin types', async () => {
    const { wrapper } = mountEditor({
      ...emptyRuleDraft(),
      name: 'Nueva',
      trigger: { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'any', statusId: null },
    });
    const input = wrapper.get('[data-part="automation-time-amount"] input');
    await input.setValue('');
    expect((input.element as HTMLInputElement).value).toBe('');
  });
});

describe('the time scope of an automation rule', () => {
  it('lists CLOSED only for a legacy rule that already has it, not for a new time rule', () => {
    const legacy: RuleDraft = {
      ...emptyRuleDraft(),
      name: 'Legacy',
      trigger: { kind: 'TIME', amount: 1, unit: 'HOURS', statusScope: 'CLOSED', statusId: STATUS_ID },
    };
    const { wrapper: legacyWrapper } = mountEditor(legacy, 'rule-1');
    expect(timeScopeValues(legacyWrapper)).toContain('CLOSED');

    const { wrapper: newWrapper } = mountEditor({
      ...emptyRuleDraft(),
      name: 'Nueva',
      trigger: { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'any', statusId: null },
    });
    expect(timeScopeValues(newWrapper)).not.toContain('CLOSED');
  });

  it('refuses to save a legacy CLOSED scope and clears statusId when the scope changes', async () => {
    const draft: RuleDraft = {
      ...emptyRuleDraft(),
      name: 'Legacy',
      trigger: { kind: 'TIME', amount: 1, unit: 'HOURS', statusScope: 'CLOSED', statusId: STATUS_ID },
    };
    const { wrapper, update } = mountEditor(draft, 'rule-1');
    await wrapper.get('form').trigger('submit');
    expect(update).not.toHaveBeenCalled();
    expect(errorAt(wrapper, 'automation-time-scope')).toBe(es.config.automations.editor.validation.timeScopeClosed);

    await timeScopeSelect(wrapper).setValue('OPEN');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith(
      'rule-1',
      expect.objectContaining({
        trigger: expect.objectContaining({ statusScope: 'OPEN', statusId: null }),
      }),
      1,
    );
  });

  it('refuses to save when a condition has an empty status id', async () => {
    const draft: RuleDraft = {
      ...emptyRuleDraft(),
      name: 'Bad',
      conditions: { all: [{ field: 'STATUS', operator: 'IS', value: '' }], any: [] },
    };
    const { wrapper, update } = mountEditor(draft, 'rule-1');
    await wrapper.get('form').trigger('submit');
    expect(update).not.toHaveBeenCalled();
    expect(errorAt(wrapper, 'condition-all-0')).toBe(es.config.automations.editor.validation.condition);
  });

  it('refuses to save when a notify-agents action has no recipients chosen', async () => {
    const draft: RuleDraft = {
      ...emptyRuleDraft(),
      name: 'Bad',
      actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: 'Ping' }],
    };
    const { wrapper, update } = mountEditor(draft, 'rule-1');
    await wrapper.get('form').trigger('submit');
    expect(update).not.toHaveBeenCalled();
    expect(errorAt(wrapper, 'automation-action-0')).toBe(es.config.automations.editor.validation.notifyAgents);
  });

  it('adds and removes actions, keeping at least one', async () => {
    const { wrapper } = mountEditor({ ...emptyRuleDraft(), name: 'Multi' });
    expect(wrapper.findAll('fieldset.action')).toHaveLength(1);
    expect(wrapper.find('[data-part="remove-action"]').exists()).toBe(false);
    await wrapper.get('[data-part="add-action"]').trigger('click');
    expect(wrapper.findAll('fieldset.action')).toHaveLength(2);
    expect(wrapper.findAll('[data-part="remove-action"]')).toHaveLength(2);
    await wrapper.get('[data-part="remove-action"]').trigger('click');
    expect(wrapper.findAll('fieldset.action')).toHaveLength(1);
    expect(wrapper.find('[data-part="remove-action"]').exists()).toBe(false);
  });

  it('names the position of the action each remove button takes away', () => {
    const { wrapper } = mountEditor({
      ...emptyRuleDraft(),
      name: 'Multi',
      actions: [
        { type: 'SET_PRIORITY', priority: 'HIGH' },
        { type: 'SET_PRIORITY', priority: 'LOW' },
      ],
    });
    const labels = wrapper.findAll('[data-part="remove-action"]').map((button) => button.attributes('aria-label'));
    expect(labels).toEqual([
      es.config.automations.editor.removeActionLabel.replace('{n}', '1'),
      es.config.automations.editor.removeActionLabel.replace('{n}', '2'),
    ]);
  });

  it('removes the middle of three actions and keeps the values of the other two', async () => {
    const { wrapper, update } = mountEditor(
      {
        ...emptyRuleDraft(),
        name: 'Multi',
        actions: [
          { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'first' } },
          { type: 'SET_PRIORITY', priority: 'HIGH' },
          { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'third' },
        ],
      },
      'rule-1',
    );
    const before = wrapper.findAll('fieldset.action').map((fieldset) => fieldset.element);
    await wrapper.findAll('[data-part="remove-action"]')[1]!.trigger('click');

    const fieldsets = wrapper.findAll('fieldset.action');
    expect(fieldsets).toHaveLength(2);
    // keyed by action, not by position: the third action keeps its own editor instead of taking over the removed one's
    expect(fieldsets.map((fieldset) => fieldset.element)).toEqual([before[0], before[2]]);
    expect(fieldsets[1]!.element).toBe(before[2]);
    expect((fieldsets[0]!.get('textarea').element as HTMLTextAreaElement).value).toBe('first');
    expect((fieldsets[0]!.get('select').element as HTMLSelectElement).value).toBe('ADD_INTERNAL_NOTE');
    expect((fieldsets[1]!.get('select').element as HTMLSelectElement).value).toBe('NOTIFY_AGENTS');
    expect((fieldsets[1]!.get('textarea').element as HTMLTextAreaElement).value).toBe('third');

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith(
      'rule-1',
      expect.objectContaining({
        actions: [
          { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'first' } },
          { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'third' },
        ],
      }),
      1,
    );
  });

  it('keys every action uniquely after its list is replaced wholesale, and still removes a middle one in place', async () => {
    const { wrapper, update } = mountEditor({ ...emptyRuleDraft(), name: 'Multi' }, 'rule-1');
    // No path of the component replaces the list today (a reset or a reload would): the test does it on the form state directly.
    const state = wrapper.vm as unknown as { form: RuleDraft };
    state.form.actions = [
      { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'first' } },
      { type: 'SET_PRIORITY', priority: 'HIGH' },
      { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'third' },
    ];
    await nextTick();

    const keys = wrapper.findAllComponents(AutomationRuleActionEditor).map((editor) => (editor.vm as { $: { vnode: { key: unknown } } }).$.vnode.key);
    expect(keys).toHaveLength(3);
    expect(keys.every((key) => key !== undefined && key !== null)).toBe(true);
    expect(new Set(keys).size).toBe(3);

    const before = wrapper.findAll('fieldset.action').map((fieldset) => fieldset.element);
    await wrapper.findAll('[data-part="remove-action"]')[1]!.trigger('click');
    expect(wrapper.findAll('fieldset.action').map((fieldset) => fieldset.element)).toEqual([before[0], before[2]]);

    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith(
      'rule-1',
      expect.objectContaining({
        actions: [
          { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'first' } },
          { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'third' },
        ],
      }),
      1,
    );
  });

  it('clears statusId when the time status is any in the category', async () => {
    const draft: RuleDraft = {
      ...emptyRuleDraft(),
      name: 'Scoped',
      trigger: { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'OPEN', statusId: STATUS_ID },
    };
    const { wrapper, update } = mountEditor(draft, 'rule-1');
    await timeStatusSelect(wrapper).setValue('');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith(
      'rule-1',
      expect.objectContaining({
        trigger: expect.objectContaining({ statusScope: 'OPEN', statusId: null }),
      }),
      1,
    );
  });

  it('stores a concrete status from the time status select', async () => {
    const draft: RuleDraft = {
      ...emptyRuleDraft(),
      name: 'Scoped',
      trigger: { kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'OPEN', statusId: null },
    };
    const { wrapper, update } = mountEditor(draft, 'rule-1');
    await timeStatusSelect(wrapper).setValue(STATUS_ID);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith(
      'rule-1',
      expect.objectContaining({
        trigger: expect.objectContaining({ statusScope: 'OPEN', statusId: STATUS_ID }),
      }),
      1,
    );
  });

  it('keeps statusId when the time scope is set to its current value', async () => {
    const draft: RuleDraft = {
      ...emptyRuleDraft(),
      name: 'Scoped',
      trigger: { kind: 'TIME', amount: 1, unit: 'HOURS', statusScope: 'OPEN', statusId: STATUS_ID },
    };
    const { wrapper, update } = mountEditor(draft, 'rule-1');
    await timeScopeSelect(wrapper).setValue('OPEN');
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith(
      'rule-1',
      expect.objectContaining({
        trigger: expect.objectContaining({ statusScope: 'OPEN', statusId: STATUS_ID }),
      }),
      1,
    );
  });
});

describe('the placeholders a customer notice may hold (ADR-0085 §3)', () => {
  const noticeDraft = (trigger: RuleDraft['trigger']): RuleDraft => ({
    ...emptyRuleDraft(),
    name: 'Aviso',
    trigger,
    actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola' }],
  });
  const listed = (wrapper: VueWrapper) => wrapper.findAll('[data-part="notice-placeholders"] code').map((item) => item.text());

  it('lists the subject next to the template only when the rule runs on a new ticket', async () => {
    const { wrapper } = mountEditor(noticeDraft({ kind: 'EVENT', event: 'TICKET_CREATED' }));
    expect(wrapper.get('[data-part="notice-placeholders"]').text()).toContain(es.config.automations.editor.noticePlaceholders);
    expect(listed(wrapper)).toEqual(['{{ticket.number}}', '{{product.name}}', '{{contact.firstName}}', '{{ticket.missingFields}}', '{{ticket.missingFieldsLink}}', '{{ticket.subject}}']);

    await wrapper.get('[data-part="automation-event"] select').setValue('CUSTOMER_REPLIED');
    expect(listed(wrapper)).toEqual(['{{ticket.number}}', '{{product.name}}', '{{contact.firstName}}', '{{ticket.missingFields}}', '{{ticket.missingFieldsLink}}']);
  });

  it('leaves the subject out of a time rule', () => {
    const { wrapper } = mountEditor(noticeDraft({ kind: 'TIME', amount: 4, unit: 'DAYS', statusScope: 'any', statusId: null }));
    expect(listed(wrapper)).toEqual(['{{ticket.number}}', '{{product.name}}', '{{contact.firstName}}', '{{ticket.missingFields}}', '{{ticket.missingFieldsLink}}']);
  });

  it('shows no list for an action that is not a customer notice', () => {
    const { wrapper } = mountEditor({ ...emptyRuleDraft(), name: 'Prioridad' });
    expect(wrapper.find('[data-part="notice-placeholders"]').exists()).toBe(false);
  });
});

describe('a time rule that names a status archived since (ADR-0085)', () => {
  it('keeps the archived status selected and labelled', () => {
    const ARCHIVED = '00000000-0000-7000-8000-0000000000de';
    const withArchived = createLookup({
      ...EMPTY_DIRECTORY,
      statuses: [
        { id: STATUS_ID, name: 'Open custom', category: 'OPEN', archived: false, syncRole: null },
        { id: ARCHIVED, name: 'Viejo', category: 'OPEN', archived: true, syncRole: null },
      ],
    });
    const wrapper = mount(AutomationRuleEditor, {
      props: {
        draft: { ...emptyRuleDraft(), name: 'Vieja', trigger: { kind: 'TIME', amount: 1, unit: 'DAYS', statusScope: 'OPEN', statusId: ARCHIVED } },
        productId: 'p',
        lookup: withArchived,
        actions: actions(),
        editing: { ruleId: 'rule-1', version: 1 },
      },
      attachTo: document.body,
    });
    attached.push(wrapper);
    const select = timeStatusSelect(wrapper).element as HTMLSelectElement;
    expect(select.value).toBe(ARCHIVED);
    expect(select.options[select.selectedIndex]?.text.trim()).toBe(es.config.automations.editor.referenceArchived.replace('{name}', 'Viejo'));
  });
});

// ADR-0116 §14: a failed read of the product's aliases never drops the alias condition a rule already has.
describe('the alias condition of an automation rule when the aliases fail to load', () => {
  it('keeps the condition on save and says the aliases could not be loaded', async () => {
    const alias = '00000000-0000-7000-8000-0000000000f1';
    vi.stubGlobal('useApi', () => vi.fn((path: string) => (path.endsWith('/aliases') ? Promise.reject(new Error('down')) : Promise.resolve({ items: [] }))));
    const { wrapper, update } = mountEditor({ ...emptyRuleDraft(), name: 'Alias', conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: alias }], any: [] } }, 'rule-1');
    await flushPromises();
    expect(wrapper.get('[data-part="aliases-load-failed"]').text()).toBe(es.config.automations.editor.aliasesLoadFailed);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith('rule-1', expect.objectContaining({ conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: alias }], any: [] } }), 1);
  });
});

// ADR-0135 §4: the rule editor reads the product's SLA to warn about a first-response condition; saving is never blocked by it.
describe('the first-response SLA condition when the product SLA does not measure it', () => {
  const draft = (clock: 'FIRST_RESPONSE' | 'RESOLUTION'): RuleDraft => ({
    ...emptyRuleDraft(),
    name: 'Nueva',
    conditions: { all: [{ field: 'SLA', operator: 'IS', clock, value: 'BREACHED' }], any: [] },
  });
  const stubSla = (measureFirstResponse: boolean | 'down') =>
    vi.stubGlobal('useApi', () => vi.fn((path: string) => (path.endsWith('/sla') ? (measureFirstResponse === 'down' ? Promise.reject(new Error('down')) : Promise.resolve({ measureFirstResponse })) : Promise.resolve({ items: [] }))));

  it('warns once the product SLA is read, and still saves the rule', async () => {
    stubSla(false);
    const { wrapper, create } = mountEditor(draft('FIRST_RESPONSE'));
    await flushPromises();
    expect(wrapper.get('[data-part="first-response-not-measured"]').text()).toBe(es.config.automations.editor.firstResponseNotMeasured);
    await wrapper.get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('says nothing when the product measures it, when the read fails, or for the resolution clock', async () => {
    stubSla(true);
    const measured = mountEditor(draft('FIRST_RESPONSE'));
    await flushPromises();
    expect(measured.wrapper.find('[data-part="first-response-not-measured"]').exists()).toBe(false);
    stubSla('down');
    const failed = mountEditor(draft('FIRST_RESPONSE'));
    await flushPromises();
    expect(failed.wrapper.find('[data-part="first-response-not-measured"]').exists()).toBe(false);
    stubSla(false);
    const resolution = mountEditor(draft('RESOLUTION'));
    await flushPromises();
    expect(resolution.wrapper.find('[data-part="first-response-not-measured"]').exists()).toBe(false);
  });
});

describe('the errors of the form', () => {
  const save = async (wrapper: VueWrapper): Promise<void> => {
    await wrapper.get('form').trigger('submit');
    await flushPromises();
  };
  const note = (text: string) => ({ type: 'ADD_INTERNAL_NOTE' as const, note: { source: 'TEXT' as const, text } });

  it('says nothing before the first try to save', () => {
    const { wrapper } = mountEditor(emptyRuleDraft());
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
  });

  it('says what the name needs at the name, marks it and gives it the focus', async () => {
    const { wrapper, create } = mountEditor(emptyRuleDraft());
    await save(wrapper);
    expect(create).not.toHaveBeenCalled();
    const name = wrapper.get('[data-part="automation-rule-name"] input');
    expect(errorAt(wrapper, 'automation-rule-name')).toBe(es.config.automations.editor.validation.name);
    expect(name.attributes('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(name.element);
    expect(wrapper.find('.rule-editor__notice').exists()).toBe(false);
  });

  it('says every error at once, each at its field, with the focus on the first one of the form', async () => {
    const { wrapper } = mountEditor({ ...emptyRuleDraft(), name: 'Nueva', conditions: { all: [{ field: 'STATUS', operator: 'IS', value: '' }], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }, note('')] });
    await save(wrapper);
    expect(wrapper.findAll('[data-part="error"]')).toHaveLength(2);
    expect(errorAt(wrapper, 'condition-all-0')).toBe(es.config.automations.editor.validation.condition);
    expect(errorAt(wrapper, 'automation-action-1')).toBe(es.config.automations.editor.validation.noteText);
    expect(wrapper.get('[data-part="condition-all-0"]').element.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true');
  });

  it('takes an error away as soon as its field is right, and keeps the others', async () => {
    const { wrapper } = mountEditor({ ...emptyRuleDraft(), actions: [note('')] });
    await save(wrapper);
    expect(wrapper.findAll('[data-part="error"]')).toHaveLength(2);
    await wrapper.get('[data-part="automation-rule-name"] input').setValue('Nueva');
    expect(wrapper.find('[data-part="automation-rule-name"] [data-part="error"]').exists()).toBe(false);
    expect(errorAt(wrapper, 'automation-action-0')).toBe(es.config.automations.editor.validation.noteText);
    await wrapper.get('[data-part="automation-action-0"] textarea').setValue('Lista');
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
  });

  it('waits for the next try once everything was right again', async () => {
    const { wrapper } = mountEditor(emptyRuleDraft());
    await save(wrapper);
    const name = wrapper.get('[data-part="automation-rule-name"] input');
    await name.setValue('Nueva');
    await name.setValue('');
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
  });

  it.each([
    ['a status that is missing', [{ type: 'SET_STATUS' as const, statusId: '' }], 'status' as const],
    ['a tag that is missing', [{ type: 'ADD_TICKET_TAG' as const, tagId: '' }], 'tag' as const],
    ['a topic that is missing', [{ type: 'SET_TOPIC' as const, topicId: '' }], 'topic' as const],
    ['a customer notice without text', [{ type: 'SEND_CUSTOMER_NOTICE' as const, template: '' }], 'noticeText' as const],
    ['a quick reply that is missing', [{ type: 'ADD_INTERNAL_NOTE' as const, note: { source: 'QUICK_REPLY' as const, quickReplyId: '' } }], 'quickReply' as const],
    ['a team that is missing', [{ type: 'NOTIFY_AGENTS' as const, recipients: { kind: 'TEAM' as const, teamId: '' }, text: 'Ping' }], 'notifyTeam' as const],
    ['a notice to agents without text', [{ type: 'NOTIFY_AGENTS' as const, recipients: { kind: 'ASSIGNEE' as const }, text: '' }], 'agentNoticeText' as const],
  ])('puts %s at a control of its action', async (_case, list, issue) => {
    const { wrapper } = mountEditor({ ...emptyRuleDraft(), name: 'Nueva', actions: list });
    await save(wrapper);
    expect(errorAt(wrapper, 'automation-action-0')).toBe(es.config.automations.editor.validation[issue]);
    const invalid = wrapper.get('[data-part="automation-action-0"] [aria-invalid="true"]');
    expect(document.activeElement).toBe(invalid.element);
    expect(invalid.attributes('aria-describedby')).toBe(wrapper.get('[data-part="automation-action-0"] [data-part="error"]').attributes('id'));
  });

  it.each([
    ['one status', { type: 'SET_STATUS' as const, statusId: STATUS_ID }],
    ['a category', { type: 'SET_STATUS_CATEGORY' as const, category: 'SOLVED' as const }],
  ])('says at the second action on the status, %s, that a rule holds one (ADR-0144 §1)', async (_case, second) => {
    const { wrapper, create } = mountEditor({ ...emptyRuleDraft(), name: 'Nueva', actions: [{ type: 'SET_STATUS_CATEGORY', category: 'OPEN' }, second] });
    await save(wrapper);
    expect(create).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="automation-action-0"] [data-part="error"]').exists()).toBe(false);
    expect(errorAt(wrapper, 'automation-action-1')).toBe(es.config.automations.editor.validation.statusRepeated);
    expect(document.activeElement).toBe(wrapper.get('[data-part="automation-action-1"] [aria-invalid="true"]').element);
  });

  it('says that no agent is ticked at the group of agents, and focuses its first box', async () => {
    const AGENT = { id: '00000000-0000-7000-8000-0000000000e1', displayName: 'Grace Hopper', active: true };
    const wrapper = mount(AutomationRuleEditor, {
      props: { draft: { ...emptyRuleDraft(), name: 'Nueva', actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: 'Ping' }] }, productId: 'p', lookup: createLookup({ ...EMPTY_DIRECTORY, agents: [AGENT] as never }), actions: actions() },
      attachTo: document.body,
    });
    attached.push(wrapper);
    await save(wrapper);
    const group = wrapper.get('[data-part="automation-action-0"] [role="group"]');
    expect(group.attributes('aria-describedby')).toBe(wrapper.get('[data-part="automation-action-0"] [data-part="error"]').attributes('id'));
    expect(document.activeElement).toBe(group.get('input').element);
  });

  it('says that a rule left without actions needs one, at the button that adds it', async () => {
    const { wrapper, update } = mountEditor({ ...emptyRuleDraft(), name: 'Vacía', actions: [] }, 'rule-1');
    await save(wrapper);
    expect(update).not.toHaveBeenCalled();
    expect(errorAt(wrapper, 'automation-actions')).toBe(es.config.automations.editor.validation.actions);
    expect(document.activeElement).toBe(wrapper.get('[data-part="add-action"]').element);
    await wrapper.get('[data-part="add-action"]').trigger('click');
    expect(wrapper.find('[data-part="error"]').exists()).toBe(false);
  });

  it('says a refusal of the API in an error notice beside the buttons', async () => {
    const wrapper = mount(AutomationRuleEditor, {
      props: { draft: { ...emptyRuleDraft(), name: 'Nueva' }, productId: 'p', lookup, actions: actions(vi.fn(() => Promise.resolve({ ok: false, code: 'CONCURRENT_MODIFICATION' })) as never) },
      attachTo: document.body,
    });
    attached.push(wrapper);
    await save(wrapper);
    const refusal = wrapper.get('.rule-editor__notice');
    expect(refusal.classes()).toContain('notice--error');
    expect(refusal.attributes('role')).toBe('alert');
    expect(refusal.text()).toBe(es.errors.CONCURRENT_MODIFICATION);
  });
});

// ADR-0144 §4: saving warns when the status action works from no status; it never blocks.
describe('the warning about the status action when saving', () => {
  type Doubt = Awaited<ReturnType<AutomationRuleActions['checkStatus']>>;
  const draft: RuleDraft = { ...emptyRuleDraft(), name: 'Al responder', actions: [{ type: 'SET_STATUS', statusId: STATUS_ID }] };
  function make(doubt: Doubt, rule: RuleDraft = draft, directory = lookup) {
    const create = vi.fn(() => Promise.resolve({ ok: true }));
    const checkStatus = vi.fn(() => Promise.resolve(doubt));
    const wrapper = mount(AutomationRuleEditor, { props: { draft: rule, productId: 'p', lookup: directory, actions: { ...actions(create), checkStatus } }, attachTo: document.body });
    attached.push(wrapper);
    return { wrapper, create, checkStatus };
  }
  const save = async (wrapper: VueWrapper) => {
    await wrapper.get('[data-part="automation-rule-editor"]').trigger('submit');
    await flushPromises();
  };
  const dialog = (wrapper: VueWrapper) => wrapper.get('dialog');
  const isOpen = (wrapper: VueWrapper) => (dialog(wrapper).element as HTMLDialogElement).open;

  it('saves at once when there is nothing to warn about', async () => {
    const { wrapper, create, checkStatus } = make(undefined);
    await save(wrapper);
    expect(checkStatus).toHaveBeenCalledWith({ trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: draft.conditions, actions: draft.actions });
    expect(create).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('done')).toHaveLength(1);
  });

  it.each(['NO_TRANSITION', 'SEVERAL_TRANSITIONS', 'TRANSITION_HAS_CONDITIONS'] as const)('says why it would not change the status and what to do (%s), and saves anyway when asked', async (reason) => {
    const { wrapper, create } = make(reason);
    await save(wrapper);
    expect(isOpen(wrapper)).toBe(true);
    expect(create).not.toHaveBeenCalled();
    const words = es.config.automations.statusWarning;
    expect(dialog(wrapper).text()).toContain(words.title);
    expect(dialog(wrapper).text()).toContain(words.reason[reason]);
    expect(dialog(wrapper).text()).toContain(words.suggestion[reason]);
    expect(dialog(wrapper).get('[data-part="submit"]').text()).toBe(words.saveAnyway);
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenCalledTimes(1);
    expect(wrapper.emitted('done')).toHaveLength(1);
  });

  it('goes back to the rule, as it was typed, without saving it', async () => {
    const { wrapper, create } = make('NO_TRANSITION');
    await save(wrapper);
    await dialog(wrapper).get('[data-part="cancel"]').trigger('click');
    expect(isOpen(wrapper)).toBe(false);
    expect(create).not.toHaveBeenCalled();
    expect((wrapper.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value).toBe('Al responder');
    await save(wrapper);
    expect(isOpen(wrapper)).toBe(true); // asked again: the rule may have changed
  });

  it('says that it could not check, and still saves when asked', async () => {
    const { wrapper, create } = make('CHECK_FAILED');
    await save(wrapper);
    expect(dialog(wrapper).text()).toContain(es.config.automations.statusWarning.failedTitle);
    await dialog(wrapper).get('form').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('asks nothing about a status archived since: saving it is refused with its own words', async () => {
    const archived = createLookup({ ...EMPTY_DIRECTORY, statuses: [{ id: STATUS_ID, name: 'Viejo', category: 'OPEN', archived: true, syncRole: null }] });
    const { wrapper, create, checkStatus } = make('NO_TRANSITION', draft, archived);
    await save(wrapper);
    expect(checkStatus).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('checks again a rule edited while the check was on its way: what is saved is what was checked', async () => {
    const create = vi.fn<AutomationRuleActions['create']>(() => Promise.resolve({ ok: true }));
    let answer: (doubt: Doubt) => void = () => undefined;
    const checkStatus = vi.fn<AutomationRuleActions['checkStatus']>().mockImplementationOnce(() => new Promise((resolve) => (answer = resolve))).mockResolvedValue(undefined);
    const wrapper = mount(AutomationRuleEditor, { props: { draft, productId: 'p', lookup, actions: { ...actions(), create, checkStatus } }, attachTo: document.body });
    attached.push(wrapper);
    await wrapper.get('[data-part="automation-rule-editor"]').trigger('submit');
    const name = wrapper.get('[data-part="automation-rule-name"] input');
    await name.setValue('');
    answer('NO_TRANSITION');
    await flushPromises();
    expect(create).not.toHaveBeenCalled(); // without a name it is not a rule to save: said, as when pressing «Guardar»
    expect(isOpen(wrapper)).toBe(false);
    expect(wrapper.text()).toContain(es.config.automations.editor.validation.name);

    checkStatus.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await name.setValue('Al responder');
    await wrapper.get('[data-part="automation-rule-editor"]').trigger('submit');
    await name.setValue('Al responder el cliente');
    answer('NO_TRANSITION');
    await flushPromises();
    expect(checkStatus).toHaveBeenCalledTimes(3);
    expect(create.mock.calls.map(([saved]) => saved.name)).toEqual(['Al responder el cliente']);
  });

  it('saves nothing when the editor is gone before the check answers', async () => {
    const create = vi.fn(() => Promise.resolve({ ok: true }));
    let answer: (doubt: Doubt) => void = () => undefined;
    const checkStatus = () => new Promise<Doubt>((resolve) => (answer = resolve));
    const wrapper = mount(AutomationRuleEditor, { props: { draft, productId: 'p', lookup, actions: { ...actions(create), checkStatus } }, attachTo: document.body });
    await wrapper.get('[data-part="automation-rule-editor"]').trigger('submit');
    wrapper.unmount();
    answer(undefined);
    await flushPromises();
    expect(create).not.toHaveBeenCalled();
  });
});
