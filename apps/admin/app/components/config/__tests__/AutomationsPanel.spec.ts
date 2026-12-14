// @vitest-environment happy-dom
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils';
import type { AutomationRule } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import es from '../../../../i18n/locales/es.json';
import type { AutomationRuleActions } from '../../../composables/useAutomationRules';
import { setLocale } from '../../../test-support/setup';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleEditor from '../AutomationRuleEditor.vue';
import AutomationsPanel from '../AutomationsPanel.vue';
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
  setLocale('es');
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
    expect(said()).toBe('Cuando se crea un ticket, si el canal es correo, entonces cambia la prioridad a Urgente.');
    setLocale('en');
    await nextTick();
    expect(said()).toBe('When a ticket is created, if the channel is email, then set the priority to Urgent.');
    wrapper.unmount();
  });

  it('marks what the customer sees, and only that', () => {
    const notice: AutomationRule = { ...second, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Texto del aviso' }] };
    const { wrapper } = make(undefined, { rules: [rule, notice] });
    const [internal, seen] = wrapper.findAll('[data-part="automation-sentence"]').map((sentence) => sentence.text());
    expect(seen).toBe(`Cuando se crea un ticket, envía un aviso al cliente. ${es.config.automations.sentence.customerSees}`);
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
    expect(said()).toContain('si cumple una condición sobre el alias y «Puestos» es mayor que 10,');
    answer();
    await flushPromises();
    expect(said()).toContain('si el alias es Web · Grupo y «Puestos» es mayor que 10,');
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
  const off: AutomationRule = { ...rule, enabled: false, actions: [{ type: 'SET_STATUS_CATEGORY', category: 'OPEN' }] };
  type Doubt = Awaited<ReturnType<AutomationRuleActions['checkStatus']>>;
  function makeWith(listed: AutomationRule, doubt?: Doubt) {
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
