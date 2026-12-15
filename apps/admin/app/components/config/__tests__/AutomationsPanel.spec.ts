// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import type { AutomationRuleListItem } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import type { AutomationRuleActions } from '../../../composables/useAutomationRules';
import { setLocale } from '../../../test-support/setup';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleEditor from '../AutomationRuleEditor.vue';
import AutomationsPanel from '../AutomationsPanel.vue';
import { NEW_RULE } from '../../../utils/automation-address';
import { emptyRuleDraft } from '../../../utils/automation-rule-draft';
import type { SuggestedRule } from '../../../utils/missing-fields-suggestion';
import { toasts } from '../../../utils/toasts';

const lookup = createLookup(EMPTY_DIRECTORY);

const rule: AutomationRuleListItem = {
  id: '00000000-0000-7000-8000-0000000000aa',
  productId: '00000000-0000-7000-8000-0000000000ab',
  name: 'Urgentes',
  enabled: true,
  position: 0,
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
  stopProcessing: false,
  version: 1,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
  lastRanAt: null,
};

beforeEach(() => {
  vi.stubGlobal('useApi', () => vi.fn(() => Promise.resolve({ items: [], nextCursor: null })));
});
afterEach(() => {
  setLocale('es');
  vi.unstubAllGlobals();
});

function make(
  remove: AutomationRuleActions['remove'] = vi.fn(() => Promise.resolve({ ok: true })),
  options: { rules?: AutomationRuleListItem[]; meId?: string } & Partial<Pick<AutomationRuleActions, 'reorder' | 'checkStatus' | 'enable' | 'disable' | 'create'>> = {},
) {
  const actions: AutomationRuleActions = {
    enable: options.enable ?? vi.fn(),
    disable: options.disable ?? vi.fn(),
    create: options.create ?? vi.fn(),
    update: vi.fn(),
    remove,
    reorder: options.reorder ?? vi.fn(),
    checkStatus: options.checkStatus ?? vi.fn(() => Promise.resolve(undefined)),
    tryRule: vi.fn(),
  };
  const rules = options.rules ?? [rule];
  const wrapper = mount(AutomationsPanel, { props: { productId: rule.productId, lookup, rules, actions, meId: options.meId }, attachTo: document.body, global: { stubs: { NuxtLink: RouterLinkStub } } });
  return { wrapper, remove, actions };
}

const second: AutomationRuleListItem = { ...rule, id: '00000000-0000-7000-8000-0000000000ac', name: 'Bienvenida', position: 1 };

type Mounted = ReturnType<typeof make>['wrapper'];

const rowOf = (wrapper: Mounted, name: string) => wrapper.findAll('[data-part="automation-rule"]').find((row) => row.get('[data-part="automation-name"]').text() === name)!;
const menuOf = (wrapper: Mounted, name: string) => rowOf(wrapper, name).get('[data-part="automation-menu"]');
/** Opens the «⋯» menu of the rule's row and presses one of its items. */
const pressInMenu = async (wrapper: Mounted, part: string, name = wrapper.get('[data-part="automation-name"]').text()) => {
  await menuOf(wrapper, name).trigger('click');
  await flushPromises();
  await wrapper.get(`[data-part="${part}"]`).trigger('click');
  await flushPromises();
};

const submitDelete = async () => {
  document.querySelector<HTMLFormElement>('[data-part="automation-delete-dialog"]')?.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
};

describe('a row of the list', () => {
  it.each([
    { enabled: false, word: es.config.automations.disabled },
    { enabled: true, word: es.config.automations.enabled },
  ])('says the state of a rule with enabled=$enabled in its switch, named by the rule, with the word beside it', ({ enabled, word }) => {
    const { wrapper } = make(undefined, { rules: [{ ...rule, enabled }] });
    const toggle = wrapper.get('[role="switch"]');
    expect(toggle.attributes('aria-checked')).toBe(String(enabled));
    expect(toggle.attributes('aria-label')).toBe(rule.name);
    expect(toggle.text()).toBe(word);
    expect(wrapper.find('[data-part="automation-state"]').exists()).toBe(false);
    expect(wrapper.findAll('.automations__row .btn--secondary')).toHaveLength(0);
    wrapper.unmount();
  });

  it.each([
    { enabled: false, called: 'enable' as const, other: 'disable' as const },
    { enabled: true, called: 'disable' as const, other: 'enable' as const },
  ])('asks the API to $called a rule with enabled=$enabled, and its switch moves only with the answer', async ({ enabled, called, other }) => {
    let answer: (outcome: { ok: true }) => void = () => undefined;
    const call = vi.fn(() => new Promise<{ ok: true }>((resolve) => (answer = resolve)));
    const untouched = vi.fn();
    const { wrapper } = make(undefined, { rules: [{ ...rule, enabled }, second], [called]: call, [other]: untouched });
    const toggle = wrapper.get('[role="switch"]');
    (toggle.element as HTMLElement).focus();
    await toggle.trigger('click');
    expect(call).toHaveBeenCalledExactlyOnceWith(rule.id);
    expect(untouched).not.toHaveBeenCalled();
    expect(toggle.attributes('aria-busy')).toBe('true');
    expect(toggle.attributes('aria-checked')).toBe(String(enabled));
    expect(wrapper.findAll('[role="switch"]')[1]!.attributes('aria-busy')).toBeUndefined();
    await wrapper.setProps({ rules: [{ ...rule, enabled: !enabled }, second] });
    answer({ ok: true });
    await flushPromises();
    expect(toggle.attributes('aria-checked')).toBe(String(!enabled));
    expect(toggle.attributes('aria-busy')).toBeUndefined();
    expect(document.activeElement).toBe(toggle.element);
    wrapper.unmount();
  });

  it('leaves the switch where it was when the API refuses, and says why', async () => {
    const { wrapper } = make(undefined, { rules: [{ ...rule, enabled: false }], enable: vi.fn(() => Promise.resolve({ ok: false as const, code: 'CONCURRENT_MODIFICATION' })) });
    const toggle = wrapper.get('[role="switch"]');
    await toggle.trigger('click');
    await flushPromises();
    expect(toggle.attributes('aria-checked')).toBe('false');
    expect(wrapper.get('[role="status"]').text()).toBe(es.errors.CONCURRENT_MODIFICATION);
    wrapper.unmount();
  });

  it('says the whole rule under its name, in the language of the panel, without repeating the state', async () => {
    const { wrapper } = make(undefined, { rules: [{ ...rule, conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }], any: [] } }] });
    const said = () => wrapper.get('[data-part="automation-sentence"]').text();
    expect(said()).toBe('Si el canal es correo: cambia la prioridad a Urgente.');
    setLocale('en');
    await nextTick();
    expect(said()).toBe('If the channel is email: set the priority to Urgent.');
    wrapper.unmount();
  });

  it('marks what the customer sees, and only that', () => {
    const notice: AutomationRuleListItem = { ...second, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Texto del aviso' }] };
    const { wrapper } = make(undefined, { rules: [rule, notice] });
    const [internal, seen] = wrapper.findAll('[data-part="automation-sentence"]').map((sentence) => sentence.text());
    expect(seen).toBe(`A todos los tickets: envía un aviso al cliente. ${es.config.automations.sentence.customerSees}`);
    expect(internal).not.toContain(es.config.automations.sentence.customerSees);
    wrapper.unmount();
  });

  it('reads the aliases and the form fields only when a rule names one, and says their names once read', async () => {
    const aliasId = '00000000-0000-7000-8000-0000000000f1';
    const fieldId = '00000000-0000-7000-8000-0000000000f2';
    let answer: () => void = () => undefined;
    const api = vi.fn((url: string) =>
      url.endsWith('/aliases')
        ? new Promise((resolve) => (answer = () => resolve({ items: [{ id: aliasId, label: 'Web', groupId: 'g', groupName: 'Grupo', available: true }] })))
        : Promise.resolve({ fields: [{ id: fieldId, label: 'Puestos', type: 'NUMBER', options: [], archived: false }] }),
    );
    vi.stubGlobal('useApi', () => api);
    const { wrapper } = make();
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    await wrapper.setProps({
      rules: [
        { ...rule, conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: aliasId }], any: [{ field: 'CUSTOM_FIELD', fieldId, operator: 'GT', value: 10 }] } },
      ],
    });
    await flushPromises();
    expect(api.mock.calls.map(([url]) => url).sort()).toEqual([`/api/products/${rule.productId}/aliases`, `/api/products/${rule.productId}/custom-fields`]);
    const said = () => wrapper.get('[data-part="automation-sentence"]').text();
    expect(said()).toContain('Si cumple una condición sobre el alias y «Puestos» es mayor que 10:');
    answer();
    await flushPromises();
    expect(said()).toContain('Si el alias es Web · Grupo y «Puestos» es mayor que 10:');
    wrapper.unmount();
  });

  it('warns on a rule left without actions, which does nothing even when turned on (ADR-0115)', () => {
    const { wrapper } = make(undefined, { rules: [{ ...rule, enabled: false, actions: [] }, second] });
    const [empty, full] = wrapper.findAll('[data-part="automation-rule"]');
    expect(empty!.get('[data-part="automation-no-actions"]').text()).toBe(es.config.automations.noActions);
    expect(full!.find('[data-part="automation-no-actions"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('holds the rare actions in a menu named for the rule, closed until it is asked for', async () => {
    const { wrapper } = make();
    expect(wrapper.find('[data-part="automation-runs"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="automation-edit"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="automation-delete"]').exists()).toBe(false);
    const trigger = wrapper.get('[data-part="automation-menu"]');
    expect(trigger.attributes('aria-label')).toBe(es.config.moreActionsOf.replace('{name}', rule.name));
    expect(trigger.attributes('aria-haspopup')).toBe('menu');
    await trigger.trigger('click');
    await flushPromises();
    const items = wrapper.findAll('[role="menuitem"]');
    expect(items.map((item) => item.text())).toEqual([es.config.automations.runs.open, es.config.automations.edit, es.config.automations.duplicate, es.config.automations.delete]);
    wrapper.unmount();
  });

  it('sets «Eliminar» apart from the other items with a rule', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="automation-menu"]').trigger('click');
    await flushPromises();
    const separator = wrapper.get('[data-part="menu-panel"] [role="separator"]');
    expect(separator.element.nextElementSibling?.getAttribute('data-part')).toBe('automation-delete');
    wrapper.unmount();
  });

  it('opens the editor from the menu', async () => {
    const { wrapper } = make();
    await pressInMenu(wrapper, 'automation-edit');
    expect(wrapper.find('[data-part="automation-rule-editor"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="automation-rule"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('hands the logged-in agent to the rule editor (ADR-0134 §3)', async () => {
    const { wrapper } = make(undefined, { meId: 'me1' });
    await pressInMenu(wrapper, 'automation-edit');
    expect(wrapper.getComponent(AutomationRuleEditor).props('meId')).toBe('me1');
    wrapper.unmount();
  });

  it('asks before deleting: choosing the item only opens the confirmation', async () => {
    const remove = vi.fn(() => Promise.resolve({ ok: true }));
    const { wrapper } = make(remove);
    await pressInMenu(wrapper, 'automation-delete');
    expect(remove).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="automation-delete-dialog"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('gives the focus back to the menu button when an item is chosen', async () => {
    const { wrapper } = make();
    await pressInMenu(wrapper, 'automation-delete');
    expect(document.activeElement).toBe(wrapper.get('[data-part="automation-menu"]').element);
    wrapper.unmount();
  });
});

describe('the history of a rule', () => {
  it('takes the place of the list, on an address of its own, and gives the focus back to the menu it came from', async () => {
    const { wrapper } = make(undefined, { rules: [rule, second] });
    await pressInMenu(wrapper, 'automation-runs', second.name);
    expect(wrapper.emitted('update:opened')).toEqual([[`history-${second.id}`]]);
    expect(wrapper.find('[data-part="automation-rule"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="automation-run-history"]').exists()).toBe(true);
    expect(document.activeElement).toBe(wrapper.get('[data-part="automation-cancel"]').element);
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="automation-run-history"]').exists()).toBe(false);
    expect(document.activeElement).toBe(menuOf(wrapper, second.name).element);
    wrapper.unmount();
  });

  it('is summed up in the list by the last time the rule applied', () => {
    const { wrapper } = make(undefined, { rules: [{ ...rule, lastRanAt: new Date().toISOString() }, { ...second, createdAt: new Date().toISOString() }] });
    const [applied, never] = wrapper.findAll('[data-part="automation-last"]').map((last) => last.text());
    expect(applied).toMatch(/^Última vez: hoy, \d\d:\d\d$/);
    expect(never).toBe('Nunca se aplicó');
    wrapper.unmount();
  });
});

describe('deleting an automation rule', () => {
  it('keeps the dialog open with the refusal when remove fails', async () => {
    const remove = vi.fn(() => Promise.resolve({ ok: false, code: 'CONCURRENT_MODIFICATION' }));
    const { wrapper } = make(remove);
    await pressInMenu(wrapper, 'automation-delete');
    await submitDelete();
    expect(remove).toHaveBeenCalledWith(rule.id);
    expect(wrapper.find('[data-part="automation-delete-dialog"]').exists()).toBe(true);
    // ConfigDialog translates the problem code passed as :error.
    expect(document.body.querySelector('[data-part="error"]')?.textContent).toBe(es.errors.CONCURRENT_MODIFICATION);
    wrapper.unmount();
  });

  it('clears a stale delete error when the dialog opens again', async () => {
    const remove = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, code: 'CONCURRENT_MODIFICATION' })
      .mockResolvedValueOnce({ ok: true });
    const { wrapper } = make(remove);
    await pressInMenu(wrapper, 'automation-delete');
    await submitDelete();
    // ConfigDialog translates the problem code passed as :error.
    expect(document.body.querySelector('[data-part="error"]')?.textContent).toBe(es.errors.CONCURRENT_MODIFICATION);
    await pressInMenu(wrapper, 'automation-delete');
    expect(document.body.querySelector('[data-part="error"]')).toBeNull();
    await submitDelete();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-part="automation-delete-dialog"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe('the groups of the list', () => {
  const slaRule: AutomationRuleListItem = { ...rule, id: '00000000-0000-7000-8000-0000000000b1', name: 'SLA', trigger: { type: 'EVENT', event: 'SLA_BREACHED' } };
  const timeRule: AutomationRuleListItem = { ...rule, id: '00000000-0000-7000-8000-0000000000b2', name: 'Cerrar', trigger: { type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } } };

  it('are titled by the trigger, with the number of a rule only where there is an order to follow', () => {
    const { wrapper } = make(undefined, { rules: [rule, timeRule, slaRule, second] });
    const groups = wrapper.findAll('[data-part="automation-group"]').map((group) => ({
      title: group.get('h2').text(),
      rules: group.findAll('[data-part="automation-name"]').map((name) => name.text()),
      numbers: group.findAll('[data-part="automation-position"]').map((position) => position.text()),
      named: wrapper.get(`#${group.attributes('aria-labelledby')}`).text(),
    }));
    const { event } = es.config.automations.trigger;
    expect(groups).toEqual([
      { title: event.TICKET_CREATED, rules: ['Urgentes', 'Bienvenida'], numbers: ['1', '2'], named: event.TICKET_CREATED },
      { title: es.config.automations.groupTime, rules: ['Cerrar'], numbers: [], named: es.config.automations.groupTime },
      { title: event.SLA_BREACHED, rules: ['SLA'], numbers: [], named: event.SLA_BREACHED },
    ]);
    wrapper.unmount();
  });

  it('say how often the rules by time are checked, and each one its own time', () => {
    const { wrapper } = make(undefined, { rules: [rule, timeRule] });
    const notes = wrapper.findAll('[data-part="automation-group-note"]');
    expect(notes.map((note) => note.text())).toEqual([es.config.automations.groupTimeNote]);
    expect(rowOf(wrapper, 'Cerrar').get('[data-part="automation-sentence"]').text()).toBe('Tras 4 días en Resuelto: cambia la prioridad a Urgente.');
    wrapper.unmount();
  });

  it('names the rules a rule that stops leaves out, each way its kind works', async () => {
    const stop: AutomationRuleListItem = { ...rule, stopProcessing: true };
    const third: AutomationRuleListItem = { ...second, id: '00000000-0000-7000-8000-0000000000b3', name: 'Tercera' };
    const fourth: AutomationRuleListItem = { ...second, id: '00000000-0000-7000-8000-0000000000b4', name: 'Cuarta' };
    const { wrapper } = make(undefined, { rules: [stop, second, third, fourth, slaRule] });
    const stops = () => wrapper.findAll('[data-part="automation-stops"]').map((line) => line.text());
    expect(stops()).toEqual(['Se detiene aquí. Los tickets que cumplen esta regla no pasan por «Bienvenida», «Tercera» ni «Cuarta».']);
    await wrapper.setProps({ rules: [stop, { ...second, enabled: false }, slaRule] });
    expect(stops()).toEqual([]);
    await wrapper.setProps({ rules: [{ ...timeRule, stopProcessing: true }, { ...timeRule, id: third.id, name: 'Recordar' }] });
    expect(stops()).toEqual(['Se detiene aquí. Los tickets que cumplen esta regla no pasan por «Recordar» hasta la revisión siguiente.']);
    wrapper.unmount();
  });
});

describe('reordering automation rules', () => {
  const other: AutomationRuleListItem = { ...rule, id: '00000000-0000-7000-8000-0000000000c1', name: 'SLA', trigger: { type: 'EVENT', event: 'SLA_BREACHED' } };
  const ok = () => vi.fn(() => Promise.resolve({ ok: true as const }));

  it('moves a rule past the next one of its group, sending the whole order with the two swapped', async () => {
    const reorder = ok();
    const { wrapper } = make(undefined, { rules: [rule, other, second], reorder });
    await pressInMenu(wrapper, 'automation-move-down', rule.name);
    expect(reorder).toHaveBeenLastCalledWith([second.id, other.id, rule.id]);
    await pressInMenu(wrapper, 'automation-move-up', second.name);
    expect(reorder).toHaveBeenCalledTimes(2);
    expect(reorder).toHaveBeenLastCalledWith([second.id, other.id, rule.id]);
    wrapper.unmount();
  });

  it('offers only the moves there are: none for the only rule of its trigger', async () => {
    const { wrapper } = make(undefined, { rules: [rule, other, second] });
    const offered: Record<string, string[]> = {};
    for (const { name } of [rule, second, other]) {
      await menuOf(wrapper, name).trigger('click');
      offered[name] = rowOf(wrapper, name).findAll('[data-part^="automation-move"]').map((item) => item.text());
      await menuOf(wrapper, name).trigger('click');
    }
    const { moveUp, moveDown } = es.config.automations;
    expect(offered).toEqual({ [rule.name]: [moveDown], [second.name]: [moveUp], [other.name]: [] });
    wrapper.unmount();
  });

  it('says where the rule went, or why it did not', async () => {
    const reorder = ok();
    const { wrapper } = make(undefined, { rules: [rule, other, second], reorder });
    const moved = () => wrapper.get('[data-part="automation-moved"]').text();
    expect(moved()).toBe('');
    await pressInMenu(wrapper, 'automation-move-down', rule.name);
    expect(moved()).toBe('«Urgentes» pasó al lugar 2 de 2.');
    reorder.mockResolvedValueOnce({ ok: false, code: 'CONCURRENT_MODIFICATION' } as never);
    await pressInMenu(wrapper, 'automation-move-down', rule.name);
    expect(moved()).toBe('');
    expect(wrapper.get('.automations__notice').text()).toBe(es.errors.CONCURRENT_MODIFICATION);
    wrapper.unmount();
  });

  it('keeps the focus where it was when the new order takes it away: on the menu of the rule, or where the user went meanwhile', async () => {
    for (const goes of [undefined, second.name]) {
      let save: () => void = () => undefined;
      const { wrapper } = make(undefined, { rules: [rule, second], reorder: vi.fn(() => new Promise<{ ok: true }>((resolve) => (save = () => resolve({ ok: true })))) });
      await pressInMenu(wrapper, 'automation-move-down', rule.name);
      const held = menuOf(wrapper, goes ?? rule.name).element as HTMLElement;
      if (goes !== undefined) held.focus();
      expect(document.activeElement).toBe(held);
      // A browser drops the focus of what moves in the document, which happy-dom does not.
      const list = held.closest('ol')!;
      const insertBefore = list.insertBefore.bind(list);
      list.insertBefore = ((node: Node, before: Node | null) => {
        held.blur();
        return insertBefore(node, before);
      }) as typeof list.insertBefore;
      await wrapper.setProps({ rules: [second, rule] });
      save();
      await flushPromises();
      expect(wrapper.findAll('[data-part="automation-name"]').map((name) => name.text())).toEqual([second.name, rule.name]);
      expect(document.activeElement).toBe(held);
      wrapper.unmount();
    }
  });
});

describe('the name of a rule in the list', () => {
  it('is a link to the rule, on the address that opens it', () => {
    const { wrapper } = make(undefined, { rules: [rule, second] });
    const links = wrapper.findAllComponents(RouterLinkStub);
    expect(links.map((link) => link.text())).toEqual([rule.name, second.name]);
    expect(links.map((link) => link.props('to') as unknown)).toEqual([{ query: { rule: rule.id } }, { query: { rule: second.id } }]);
    wrapper.unmount();
  });
});

describe('duplicating an automation rule', () => {
  const COPY = '00000000-0000-7000-8000-0000000000ad';
  const copyName = es.config.automations.copyName.replace('{name}', rule.name);
  afterEach(() => {
    toasts.value = [];
  });

  it('creates a copy with everything of the rule but turned off, and leaves the focus on it', async () => {
    const full: AutomationRuleListItem = { ...rule, stopProcessing: true, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }], any: [] } };
    const mounted: { wrapper?: Mounted } = {};
    const create = vi.fn(async () => {
      await mounted.wrapper?.setProps({ rules: [full, second, { ...full, id: COPY, name: copyName, enabled: false, position: 2 }] });
      return { ok: true as const, id: COPY };
    });
    const { wrapper } = make(undefined, { rules: [full, second], create });
    mounted.wrapper = wrapper;
    await pressInMenu(wrapper, 'automation-duplicate');
    expect(create).toHaveBeenCalledWith({
      name: copyName,
      enabled: false,
      stopProcessing: true,
      trigger: { kind: 'EVENT', event: 'TICKET_CREATED' },
      conditions: full.conditions,
      actions: full.actions,
    });
    const row = wrapper.findAll('[data-part="automation-rule"]')[2]!;
    expect(row.get('[role="switch"]').attributes('aria-checked')).toBe('false');
    expect(document.activeElement).toBe(row.get('[data-part="automation-menu"]').element);
    expect(toasts.value.map((toast) => toast.message)).toEqual([es.config.automations.duplicated.replace('{name}', copyName)]);
    wrapper.unmount();
  });

  it('says the refusal of the API and adds nothing', async () => {
    const { wrapper } = make(undefined, { create: vi.fn(() => Promise.resolve({ ok: false as const, code: 'CONCURRENT_MODIFICATION' })) });
    await pressInMenu(wrapper, 'automation-duplicate');
    expect(wrapper.get('[role="status"]').text()).toBe(es.errors.CONCURRENT_MODIFICATION);
    expect(toasts.value).toEqual([]);
    wrapper.unmount();
  });

  it('asks the API for nothing when the rule cannot be saved as it is, and says what it needs', async () => {
    const create = vi.fn();
    const { wrapper } = make(undefined, { rules: [{ ...rule, actions: [] }], create });
    await pressInMenu(wrapper, 'automation-duplicate');
    expect(create).not.toHaveBeenCalled();
    expect(wrapper.get('.automations__notice').text()).toBe(es.config.automations.editor.validation.actions);
  });
});

// ADR-0144 §4: turning a rule on warns as saving it does; turning it off asks nothing.
describe('the warning about the status action when turning a rule on', () => {
  const off: AutomationRuleListItem = { ...rule, enabled: false, actions: [{ type: 'SET_STATUS_CATEGORY', category: 'OPEN' }] };
  type Doubt = Awaited<ReturnType<AutomationRuleActions['checkStatus']>>;
  function makeWith(listed: AutomationRuleListItem, doubt?: Doubt) {
    const enable = vi.fn(() => Promise.resolve({ ok: true as const }));
    const disable = vi.fn(() => Promise.resolve({ ok: true as const }));
    const checkStatus = vi.fn<AutomationRuleActions['checkStatus']>(() => Promise.resolve(doubt));
    return { ...make(undefined, { rules: [listed], enable, disable, checkStatus }), enable, disable, checkStatus };
  }
  const warning = (wrapper: Mounted) => wrapper.get('[data-part="status-warning"]').element.closest('dialog') as HTMLDialogElement;
  const turn = async (wrapper: Mounted) => {
    await wrapper.get('[role="switch"]').trigger('click');
    await flushPromises();
  };

  it('turns it on at once when there is nothing to warn about', async () => {
    const { wrapper, enable, checkStatus } = makeWith(off);
    await turn(wrapper);
    expect(checkStatus).toHaveBeenCalledWith(off);
    expect(enable).toHaveBeenCalledWith(off.id);
    wrapper.unmount();
  });

  it('says why and turns it on anyway when asked, or leaves it off', async () => {
    const { wrapper, enable } = makeWith(off, 'SEVERAL_TRANSITIONS');
    await turn(wrapper);
    expect(warning(wrapper).open).toBe(true);
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false');
    expect(wrapper.get('[role="switch"]').attributes('aria-busy')).toBeUndefined();
    expect(warning(wrapper).textContent).toContain(es.config.automations.statusWarning.suggestion.SEVERAL_TRANSITIONS);
    expect(warning(wrapper).textContent).toContain(es.config.automations.statusWarning.turnOnAnyway);
    warning(wrapper).querySelector<HTMLElement>('[data-part="cancel"]')?.click();
    await flushPromises();
    expect(warning(wrapper).open).toBe(false);
    expect(enable).not.toHaveBeenCalled();
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false');

    await turn(wrapper);
    warning(wrapper).querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(warning(wrapper).open).toBe(false);
    expect(enable).toHaveBeenCalledWith(off.id);
    wrapper.unmount();
  });

  it('turns a rule off without asking', async () => {
    const { wrapper, disable, checkStatus } = makeWith({ ...off, enabled: true });
    await turn(wrapper);
    expect(checkStatus).not.toHaveBeenCalled();
    expect(disable).toHaveBeenCalledWith(off.id);
    wrapper.unmount();
  });
});

// ADR-0145 §4: «Formulario» opens the editor with the suggested rule ready and unsaved; nothing is written until the admin saves it.
describe('a rule suggested by the form', () => {
  /** As the page mounts it: the address names the suggested rule, and the suggestion goes once that rule is closed. */
  const openWith = (opening: SuggestedRule) => {
    const saved = () => Promise.resolve({ ok: true as const });
    const [create, update, enable] = [vi.fn(saved), vi.fn(saved), vi.fn(saved)];
    const actions: AutomationRuleActions = { enable, disable: vi.fn(), create, update, remove: vi.fn(), reorder: vi.fn(), tryRule: vi.fn(), checkStatus: vi.fn(() => Promise.resolve(undefined)) };
    const props = { productId: rule.productId, lookup, rules: [rule], actions, opening, opened: opening.ruleId ?? NEW_RULE, 'onUpdate:opened': (opened?: string) => void wrapper.setProps({ opened, opening: undefined }) };
    const wrapper: Mounted = mount(AutomationsPanel, { props, attachTo: document.body, global: { stubs: { NuxtLink: RouterLinkStub } } });
    return { wrapper, create, update, enable };
  };
  const suggested = { ...emptyRuleDraft(), name: 'Pedir los datos que faltan', actions: [{ type: 'SEND_CUSTOMER_NOTICE' as const, template: 'Hola {{ticket.missingFields}}' }] };

  it('opens the editor on the new rule, says it is not saved and creates it only when the admin saves', async () => {
    const { wrapper, create, enable } = openWith({ kind: 'CREATE', step: 'when', draft: suggested });
    expect(wrapper.get('[data-part="automation-suggested"]').text()).toBe(es.config.automations.suggested.CREATE);
    expect((wrapper.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value).toBe('Pedir los datos que faltan');
    expect(create).not.toHaveBeenCalled();
    await wrapper.get('[data-part="automation-rule-editor"]').trigger('submit');
    await flushPromises();
    expect(create).toHaveBeenCalledWith(suggested);
    expect(enable).not.toHaveBeenCalled();
    expect(wrapper.find('[data-part="automation-suggested"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="automation-rule"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('opens the editor on an existing rule with the suggested changes, and saves them over the version it read', async () => {
    const { wrapper, update } = openWith({ kind: 'TEXT', step: 'action-0', ruleId: rule.id, draft: { ...suggested, name: rule.name } });
    expect(wrapper.get('[data-part="automation-suggested"]').text()).toBe(es.config.automations.suggested.TEXT);
    expect(wrapper.get('[aria-current="step"] [data-part="step-title"]').text()).toBe(es.config.automations.steps.then);
    expect((wrapper.get('[data-step="action-0"] textarea').element as HTMLTextAreaElement).value).toBe('Hola {{ticket.missingFields}}');
    await wrapper.get('[data-part="automation-rule-editor"]').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith(rule.id, { ...suggested, name: rule.name }, rule.version);
    wrapper.unmount();
  });

  it('goes straight to the suggested new rule: what a new one starts from is not asked', async () => {
    const { wrapper } = openWith({ kind: 'CREATE', step: 'when', draft: suggested });
    expect(wrapper.find('[data-part="rule-start"]').exists()).toBe(false);
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    await wrapper.get('[data-part="automation-add"]').trigger('click');
    expect(wrapper.find('[data-part="rule-start"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="automation-suggested"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('drops the suggestion when the admin cancels: editing the rule later starts from what is saved', async () => {
    const { wrapper } = openWith({ kind: 'TOPIC', step: 'if', ruleId: rule.id, draft: { ...suggested, name: 'Otra' } });
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    await flushPromises();
    await pressInMenu(wrapper, 'automation-edit');
    expect((wrapper.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value).toBe(rule.name);
    expect(wrapper.find('[data-part="automation-suggested"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('belongs to its own rule: another one open shows what is saved, and no suggestion', async () => {
    const { wrapper } = openWith({ kind: 'CREATE', step: 'when', draft: suggested });
    await wrapper.setProps({ opened: rule.id });
    expect((wrapper.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value).toBe(rule.name);
    expect(wrapper.find('[data-part="automation-suggested"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the list when the rule it named is gone', () => {
    const { wrapper } = openWith({ kind: 'OFF', step: 'when', ruleId: second.id, draft: suggested });
    expect(wrapper.find('[data-part="automation-rule-editor"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="automation-suggested"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="automation-rule"]').exists()).toBe(true);
    wrapper.unmount();
  });
});

describe('how a new rule starts', () => {
  const copy = es.config.automations.start;
  const opened = async (value: string) => {
    const { wrapper, actions } = make();
    await wrapper.setProps({ opened: value });
    return { wrapper, actions };
  };
  const part = (wrapper: Mounted, name: string) => wrapper.findAll(`[data-part="${name}"]`);

  it('offers the templates and, to start from nothing, every trigger by what it is about', async () => {
    const { wrapper } = await opened('new');
    expect(wrapper.find('[data-part="automation-rule-editor"]').exists()).toBe(false);
    expect(wrapper.findAll('[data-part="rule-start"] h2').map((title) => title.text())).toEqual([copy.templates, copy.blank]);
    expect(wrapper.text()).toContain(copy.templatesHint);
    expect(part(wrapper, 'rule-template').map((template) => template.get('strong').text())).toEqual(Object.values(copy.template).map(({ title }) => title));
    expect(wrapper.findAll('[data-part="rule-start"] h3').map((title) => title.text())).toEqual(Object.values(es.config.automations.eventGroup));
    expect(part(wrapper, 'rule-trigger').map((trigger) => trigger.get('.start__trigger-name').text())).toContain(copy.time);
    expect(part(wrapper, 'rule-trigger')).toHaveLength(Object.keys(es.config.automations.eventName).length + 1);
  });

  it('is an address each, so going back chooses again', async () => {
    const { wrapper } = await opened('new');
    const to = (name: string): unknown[] => wrapper.findAllComponents(RouterLinkStub).filter((link) => link.attributes('data-part') === name).map((link) => (link.props('to') as unknown as { query: { rule: string } }).query.rule);
    expect(to('rule-template')).toEqual(Object.keys(copy.template).map((template) => `new-${template}`));
    expect(to('rule-trigger')).toEqual(expect.arrayContaining(['new-TIME', 'new-CUSTOMER_REPLIED']));
  });

  it('opens the rule of the template, off, at what it asks for', async () => {
    const { wrapper } = await opened('new-topicAssignee');
    const editor = wrapper.getComponent(AutomationRuleEditor);
    expect((editor.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value).toBe(copy.template.topicAssignee.title);
    expect((editor.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false);
    expect(editor.get('[aria-current="step"] [data-part="step-title"]').text()).toBe(es.config.automations.steps.if);
    expect(editor.find('[data-part="rule-unsaved"]').exists()).toBe(false);
  });

  it('opens a rule with the trigger alone, and no action nobody chose', async () => {
    const { wrapper } = await opened('new-CUSTOMER_REPLIED');
    const editor = wrapper.getComponent(AutomationRuleEditor);
    expect(editor.get('[data-part="rule-step"]').text()).toContain(es.config.automations.eventName.CUSTOMER_REPLIED);
    expect(editor.findAll('[data-part^="automation-action-"]')).toHaveLength(0);
  });

  it('is chosen again when the address names no such start', async () => {
    const { wrapper } = await opened('new-nothing');
    expect(part(wrapper, 'rule-template')).not.toHaveLength(0);
  });

  it('keeps the place of the keyboard: what opened it is gone, so the way back has the focus', async () => {
    const { wrapper } = make();
    document.body.focus();
    await wrapper.setProps({ opened: 'new' });
    await flushPromises();
    expect(document.activeElement).toBe(wrapper.get('[data-part="automation-cancel"]').element);
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    expect(wrapper.emitted('update:opened')).toEqual([[undefined]]);
    wrapper.unmount();
  });
});
