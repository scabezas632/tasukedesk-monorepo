// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import type { AutomationRule } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { AutomationRuleActions } from '../../../composables/useAutomationRules';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleEditor from '../AutomationRuleEditor.vue';
import AutomationsPanel from '../AutomationsPanel.vue';
import { NEW_RULE } from '../../../utils/automation-address';
import { emptyRuleDraft } from '../../../utils/automation-rule-draft';
import type { SuggestedRule } from '../../../utils/missing-fields-suggestion';
import { toasts } from '../../../utils/toasts';

const lookup = createLookup(EMPTY_DIRECTORY);

const rule: AutomationRule = {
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
};

beforeEach(() => {
  vi.stubGlobal('useApi', () => vi.fn(() => Promise.resolve({ items: [], nextCursor: null })));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function make(
  remove: AutomationRuleActions['remove'] = vi.fn(() => Promise.resolve({ ok: true })),
  options: { rules?: AutomationRule[]; meId?: string } & Partial<Pick<AutomationRuleActions, 'reorder' | 'checkStatus' | 'enable' | 'disable' | 'create'>> = {},
) {
  const actions: AutomationRuleActions = {
    enable: options.enable ?? vi.fn(),
    disable: options.disable ?? vi.fn(),
    create: options.create ?? vi.fn(),
    update: vi.fn(),
    remove,
    reorder: options.reorder ?? vi.fn(),
    checkStatus: options.checkStatus ?? vi.fn(() => Promise.resolve(undefined)),
  };
  const rules = options.rules ?? [rule];
  const wrapper = mount(AutomationsPanel, { props: { productId: rule.productId, lookup, rules, actions, meId: options.meId }, attachTo: document.body, global: { stubs: { NuxtLink: RouterLinkStub } } });
  return { wrapper, remove, actions };
}

const second: AutomationRule = { ...rule, id: '00000000-0000-7000-8000-0000000000ac', name: 'Bienvenida', position: 1 };

type Mounted = ReturnType<typeof make>['wrapper'];

/** Opens the «⋯» menu of the rule's row and presses one of its items. */
const pressInMenu = async (wrapper: Mounted, part: string) => {
  await wrapper.get('[data-part="automation-menu"]').trigger('click');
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
    { enabled: false, word: es.config.automations.disabled, mark: 'ring', action: es.config.automations.turnOn },
    { enabled: true, word: es.config.automations.enabled, mark: 'dot', action: es.config.automations.turnOff },
  ])('says the state of a rule with enabled=$enabled in a word and a mark, beside its one action', ({ enabled, word, mark, action }) => {
    const { wrapper } = make(undefined, { rules: [{ ...rule, enabled }] });
    const state = wrapper.get('[data-part="automation-state"]');
    expect(state.text()).toBe(word);
    expect(state.get('[data-part="automation-state-mark"]').attributes('data-mark')).toBe(mark);
    const toggle = wrapper.get(enabled ? '[data-part="automation-disable"]' : '[data-part="automation-enable"]');
    expect(toggle.text()).toBe(action);
    expect(toggle.classes()).toContain('btn--secondary');
    wrapper.unmount();
  });

  it('keeps the summary of the rule under its title, without repeating the state', () => {
    const { wrapper } = make();
    const meta = wrapper.get('.automations__meta').text();
    expect(meta).toContain(es.config.automations.trigger.event.TICKET_CREATED);
    expect(meta).toContain('1 acción');
    expect(meta).not.toContain(es.config.automations.enabled);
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

describe('the run history dialog', () => {
  it('opens from the list and names the rule', async () => {
    const { wrapper } = make();
    await pressInMenu(wrapper, 'automation-runs');
    expect(document.body.textContent).toContain(`Historial de ejecuciones — ${rule.name}`);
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

describe('reordering automation rules', () => {
  it('moves a rule down by sending the whole order with the two rules swapped', async () => {
    const reorder = vi.fn(() => Promise.resolve({ ok: true as const }));
    const { wrapper } = make(undefined, { rules: [rule, second], reorder });
    const [firstRow] = wrapper.findAll('[data-part="automation-rule"]');
    await firstRow!.get('[data-part="automation-move-down"]').trigger('click');
    await flushPromises();
    expect(reorder).toHaveBeenCalledWith([second.id, rule.id]);
    expect(wrapper.find('[role="status"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('moves a rule up and shows the refusal when the order changed meanwhile', async () => {
    const reorder = vi.fn(() => Promise.resolve({ ok: false as const, code: 'CONCURRENT_MODIFICATION' }));
    const { wrapper } = make(undefined, { rules: [rule, second], reorder });
    const rows = wrapper.findAll('[data-part="automation-rule"]');
    await rows[1]!.get('[data-part="automation-move-up"]').trigger('click');
    await flushPromises();
    expect(reorder).toHaveBeenCalledWith([second.id, rule.id]);
    expect(wrapper.get('[role="status"]').text()).toBe(es.errors.CONCURRENT_MODIFICATION);
    wrapper.unmount();
  });

  it('keeps the focus on the control that moved the rule, or on the other one at the end of the list', async () => {
    const mounted: { wrapper?: Mounted } = {};
    const reorder = vi.fn(async () => {
      await mounted.wrapper?.setProps({ rules: [second, rule] });
      return { ok: true as const };
    });
    const { wrapper } = make(undefined, { rules: [rule, second], reorder });
    mounted.wrapper = wrapper;
    const [firstRow] = wrapper.findAll('[data-part="automation-rule"]');
    await firstRow!.get('[data-part="automation-move-down"]').trigger('click');
    await flushPromises();
    expect(document.activeElement).toBe(firstRow!.get('[data-part="automation-move-up"]').element);
    wrapper.unmount();
  });

  it('offers no move beyond the ends of the list', () => {
    const { wrapper } = make(undefined, { rules: [rule, second] });
    const rows = wrapper.findAll('[data-part="automation-rule"]');
    expect(rows[0]!.get('[data-part="automation-move-up"]').attributes('disabled')).toBeDefined();
    expect(rows[1]!.get('[data-part="automation-move-down"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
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
    const full: AutomationRule = { ...rule, stopProcessing: true, conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }], any: [] } };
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
    expect(row.get('[data-part="automation-state"]').text()).toBe(es.config.automations.disabled);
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
  const off: AutomationRule = { ...rule, enabled: false, actions: [{ type: 'SET_STATUS_CATEGORY', category: 'OPEN' }] };
  type Doubt = Awaited<ReturnType<AutomationRuleActions['checkStatus']>>;
  function makeWith(listed: AutomationRule, doubt?: Doubt) {
    const enable = vi.fn(() => Promise.resolve({ ok: true as const }));
    const disable = vi.fn(() => Promise.resolve({ ok: true as const }));
    const checkStatus = vi.fn<AutomationRuleActions['checkStatus']>(() => Promise.resolve(doubt));
    return { ...make(undefined, { rules: [listed], enable, disable, checkStatus }), enable, disable, checkStatus };
  }
  const warning = (wrapper: Mounted) => wrapper.get('[data-part="status-warning"]').element.closest('dialog') as HTMLDialogElement;
  const turn = async (wrapper: Mounted, part: string) => {
    await wrapper.get(`[data-part="${part}"]`).trigger('click');
    await flushPromises();
  };

  it('turns it on at once when there is nothing to warn about', async () => {
    const { wrapper, enable, checkStatus } = makeWith(off);
    await turn(wrapper, 'automation-enable');
    expect(checkStatus).toHaveBeenCalledWith(off);
    expect(enable).toHaveBeenCalledWith(off.id);
    wrapper.unmount();
  });

  it('says why and turns it on anyway when asked, or leaves it off', async () => {
    const { wrapper, enable } = makeWith(off, 'SEVERAL_TRANSITIONS');
    await turn(wrapper, 'automation-enable');
    expect(warning(wrapper).open).toBe(true);
    expect(warning(wrapper).textContent).toContain(es.config.automations.statusWarning.suggestion.SEVERAL_TRANSITIONS);
    expect(warning(wrapper).textContent).toContain(es.config.automations.statusWarning.turnOnAnyway);
    warning(wrapper).querySelector<HTMLElement>('[data-part="cancel"]')?.click();
    await flushPromises();
    expect(warning(wrapper).open).toBe(false);
    expect(enable).not.toHaveBeenCalled();

    await turn(wrapper, 'automation-enable');
    warning(wrapper).querySelector('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
    await flushPromises();
    expect(warning(wrapper).open).toBe(false);
    expect(enable).toHaveBeenCalledWith(off.id);
    wrapper.unmount();
  });

  it('turns a rule off without asking', async () => {
    const { wrapper, disable, checkStatus } = makeWith({ ...off, enabled: true });
    await turn(wrapper, 'automation-disable');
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
    const actions: AutomationRuleActions = { enable, disable: vi.fn(), create, update, remove: vi.fn(), reorder: vi.fn(), checkStatus: vi.fn(() => Promise.resolve(undefined)) };
    const props = { productId: rule.productId, lookup, rules: [rule], actions, opening, opened: opening.ruleId ?? NEW_RULE, 'onUpdate:opened': (opened?: string) => void wrapper.setProps({ opened, opening: undefined }) };
    const wrapper: Mounted = mount(AutomationsPanel, { props, attachTo: document.body, global: { stubs: { NuxtLink: RouterLinkStub } } });
    return { wrapper, create, update, enable };
  };
  const suggested = { ...emptyRuleDraft(), name: 'Pedir los datos que faltan', actions: [{ type: 'SEND_CUSTOMER_NOTICE' as const, template: 'Hola {{ticket.missingFields}}' }] };

  it('opens the editor on the new rule, says it is not saved and creates it only when the admin saves', async () => {
    const { wrapper, create, enable } = openWith({ kind: 'CREATE', draft: suggested });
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
    const { wrapper, update } = openWith({ kind: 'TEXT', ruleId: rule.id, draft: { ...suggested, name: rule.name } });
    expect(wrapper.get('[data-part="automation-suggested"]').text()).toBe(es.config.automations.suggested.TEXT);
    await wrapper.get('[data-part="automation-rule-editor"]').trigger('submit');
    await flushPromises();
    expect(update).toHaveBeenCalledWith(rule.id, { ...suggested, name: rule.name }, rule.version);
    wrapper.unmount();
  });

  it('drops the suggestion when the admin cancels: editing the rule later starts from what is saved', async () => {
    const { wrapper } = openWith({ kind: 'TOPIC', ruleId: rule.id, draft: { ...suggested, name: 'Otra' } });
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    await flushPromises();
    await pressInMenu(wrapper, 'automation-edit');
    expect((wrapper.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value).toBe(rule.name);
    expect(wrapper.find('[data-part="automation-suggested"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('belongs to its own rule: another one open shows what is saved, and no suggestion', async () => {
    const { wrapper } = openWith({ kind: 'CREATE', draft: suggested });
    await wrapper.setProps({ opened: rule.id });
    expect((wrapper.get('[data-part="automation-rule-name"] input').element as HTMLInputElement).value).toBe(rule.name);
    expect(wrapper.find('[data-part="automation-suggested"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the list when the rule it named is gone', () => {
    const { wrapper } = openWith({ kind: 'OFF', ruleId: second.id, draft: suggested });
    expect(wrapper.find('[data-part="automation-rule-editor"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="automation-suggested"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="automation-rule"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
