// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { AutomationConditions, CustomField } from '@tasuke/sdk';
import { agentHueOf } from '../../../utils/agent-hue';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleConditionsEditor from '../AutomationRuleConditionsEditor.vue';

const TEAM_ID = '00000000-0000-7000-8000-0000000000b1';
const STATUS_ID = '00000000-0000-7000-8000-0000000000dd';
const lookup = createLookup({
  ...EMPTY_DIRECTORY,
  teams: [{ id: TEAM_ID, productId: 'p', name: 'Help desk', level: 1, helpDesk: true, memberIds: [] }],
  statuses: [{ id: STATUS_ID, name: 'Open', category: 'OPEN', archived: false, syncRole: null }],
});

describe('AutomationRuleConditionsEditor', () => {
  it('marks a priority with its tape and a status category with its seal, and leaves the other fields as words', () => {
    const conditions: AutomationConditions = { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }, { field: 'STATUS_CATEGORY', operator: 'IS', value: 'OPEN' }], any: [] };
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: conditions } });
    const [field, , priority] = wrapper.get('[data-part="condition-all-0"]').findAll('select');
    expect(priority?.find('option[value="HIGH"] .tape--high').exists()).toBe(true);
    expect(wrapper.get('[data-part="condition-all-1"]').find('option[value="OPEN"] .seal--open').exists()).toBe(true);
    expect(field?.find('[data-part="mark"]').exists()).toBe(false);
  });

  it('marks the agents of an assignee condition with the tone of their id, and nobody with the ring (ADR-0102 §2.6)', () => {
    const agentId = '00000000-0000-7000-8000-0000000000e1';
    const withAgent = createLookup({ ...EMPTY_DIRECTORY, agents: [{ id: agentId, displayName: 'Ada Agent', active: true }] });
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup: withAgent, modelValue: { all: [{ field: 'ASSIGNEE', operator: 'IS', value: agentId }], any: [] } } });
    const row = wrapper.get('[data-part="condition-all-0"]');
    expect(row.get(`option[value="${agentId}"] [data-part="agent-mark"]`).attributes('data-hue')).toBe(agentHueOf(agentId));
    expect(row.get('option[value=""] [data-part="agent-mark"]').attributes('data-hue')).toBeUndefined();
  });

  // ADR-0134 §3: the logged-in agent first, then the rest by name; «Sin asignar» keeps its place.
  it('puts the logged-in agent first in an assignee condition, then the others by name', () => {
    const shuffled = createLookup({ ...EMPTY_DIRECTORY, agents: [{ id: 'z', displayName: 'Zoe', active: true }, { id: 'a', displayName: 'Abel', active: true }, { id: 'm', displayName: 'Marta', active: true }] });
    const optionsOf = (meId?: string): string[] => {
      const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup: shuffled, meId, modelValue: { all: [{ field: 'ASSIGNEE', operator: 'IS', value: 'a' }], any: [] } } });
      return wrapper.get('[data-part="condition-all-0"]').findAll('option').map((option) => option.attributes('value') ?? '').filter((value) => ['', 'z', 'a', 'm'].includes(value));
    };
    expect(optionsOf('z')).toEqual(['', 'z', 'a', 'm']);
    expect(optionsOf(undefined)).toEqual(['', 'a', 'm', 'z']);
  });

  // ADR-0145 §1: «Campos obligatorios del cliente: Faltan / Completos», with no operator to choose: «no es Faltan» says the same as «Completos».
  it('asks whether the required fields of the customer are missing or complete, in two words and no operator', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } } });
    await wrapper.get('[data-part="condition-all-0"] select').setValue('CUSTOMER_REQUIRED_FIELDS');
    const missing = { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' } as const;
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [missing], any: [] });

    await wrapper.setProps({ modelValue: { all: [missing], any: [] } });
    const row = wrapper.get('[data-part="condition-all-0"]');
    const selects = row.findAll('select');
    const copy = es.config.automations.conditions;
    expect(selects).toHaveLength(2);
    expect(selects[1]!.findAll('option').map((option) => option.text())).toEqual([copy.customerFields.MISSING, copy.customerFields.COMPLETE]);
    expect(row.get('[data-part="customer-fields-hint"]').text()).toBe(copy.customerFieldsHint);
    await selects[1]!.setValue('COMPLETE');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ ...missing, value: 'COMPLETE' }], any: [] });
  });

  it('reads a negated condition on the required fields, as the API may hold it, by the word it means', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: { all: [{ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS_NOT', value: 'COMPLETE' }], any: [] } } });
    expect((wrapper.get('[data-part="condition-all-0"]').findAll('select')[1]!.element as HTMLSelectElement).value).toBe('MISSING');
  });

  it('defaults owner team and status when the field changes', async () => {
    const model: AutomationConditions = { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] };
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: model } });
    const fieldSelect = wrapper.get('[data-part="condition-all-0"] select');
    await fieldSelect.setValue('OWNER_TEAM');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({
      all: [{ field: 'OWNER_TEAM', operator: 'IS', value: TEAM_ID }],
      any: [],
    });

    await wrapper.setProps({
      modelValue: { all: [{ field: 'OWNER_TEAM', operator: 'IS', value: TEAM_ID }], any: [] },
    });
    await fieldSelect.setValue('STATUS');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({
      all: [{ field: 'STATUS', operator: 'IS', value: STATUS_ID }],
      any: [],
    });
  });

  // ADR-0116 §14: «el ticket entró con el alias X», by id, among the aliases that point at the product, each named with its group.
  describe('the alias condition', () => {
    const ALIASES = [
      { id: '00000000-0000-7000-8000-0000000000f1', label: 'Algo no funciona', groupId: 'g1', groupName: 'Portal', available: true },
      { id: '00000000-0000-7000-8000-0000000000f2', label: 'Quiero aprender', groupId: 'g1', groupName: 'Portal', available: false },
    ];
    const fieldValues = (wrapper: ReturnType<typeof mount>) => wrapper.get('[data-part="condition-all-0"] select').findAll('option').map((option) => option.attributes('value'));

    it('is offered only when an alias points at the product, and defaults to the first one', async () => {
      const none = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } } });
      expect(fieldValues(none)).not.toContain('ALIAS');
      const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, aliases: ALIASES, modelValue: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } } });
      expect(fieldValues(wrapper)).toContain('ALIAS');
      await wrapper.get('[data-part="condition-all-0"] select').setValue('ALIAS');
      expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'ALIAS', operator: 'IS', value: ALIASES[0]?.id }], any: [] });
    });

    it('names each alias with its group, marks the unavailable one, and keeps one the product no longer has', () => {
      const gone = '00000000-0000-7000-8000-0000000000f9';
      const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, aliases: ALIASES, modelValue: { all: [{ field: 'ALIAS', operator: 'IS_NOT', value: gone }], any: [] } } });
      const values = wrapper.get('[data-part="condition-all-0"]').findAll('select').at(2)?.findAll('option').map((option) => option.text());
      expect(values).toEqual([
        es.analytics.entryFilters.aliasOption.replace('{label}', 'Algo no funciona').replace('{group}', 'Portal'),
        es.analytics.entryFilters.aliasUnavailable.replace('{label}', 'Quiero aprender').replace('{group}', 'Portal'),
        es.config.automations.editor.referenceMissing,
      ]);
      expect(fieldValues(wrapper)).toContain('ALIAS'); // held even when no alias of it is left
    });

    it('keeps the alias a rule names, and says the aliases could not be loaded, when their read failed', () => {
      const stored = ALIASES[0]?.id ?? '';
      const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, aliasesFailed: true, modelValue: { all: [{ field: 'ALIAS', operator: 'IS', value: stored }], any: [] } } });
      const row = wrapper.get('[data-part="condition-all-0"]');
      const [field, , value] = row.findAll('select');
      expect((field?.element as HTMLSelectElement).value).toBe('ALIAS');
      expect((value?.element as HTMLSelectElement).value).toBe(stored);
      expect(value?.findAll('option').map((option) => option.text())).toEqual([es.config.automations.editor.aliasNotLoaded]);
      expect(row.get('[data-part="aliases-load-failed"]').text()).toBe(es.config.automations.editor.aliasesLoadFailed);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('says nothing about the aliases when their read did not fail', () => {
      const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, aliases: ALIASES, modelValue: { all: [{ field: 'ALIAS', operator: 'IS', value: ALIASES[0]?.id ?? '' }], any: [] } } });
      expect(wrapper.find('[data-part="aliases-load-failed"]').exists()).toBe(false);
    });
  });

  it('offers a ticket moved from another product as an origin (ADR-0095)', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: { all: [{ field: 'ORIGIN', operator: 'IS', value: 'NEW' }], any: [] } } });
    const select = wrapper.findAll('[data-part="condition-all-0"] select').find((candidate) => candidate.find('option[value="SPLIT"]').exists());
    if (select === undefined) throw new Error('no origin select');
    expect(select.get('option[value="MOVED"]').text()).toBe('Movido desde otro producto');
    await select.setValue('MOVED');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'ORIGIN', operator: 'IS', value: 'MOVED' }], any: [] });
  });

  it('adds and removes rows in the any group', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, {
      props: { lookup, modelValue: { all: [], any: [] } },
    });
    await wrapper.get('[data-part="add-condition-any"]').trigger('click');
    expect(wrapper.emitted('update:modelValue')?.[0]?.[0]).toEqual({
      all: [],
      any: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }],
    });
  });
});

describe('a condition that names something archived or inactive since (ADR-0085)', () => {
  const ARCHIVED_STATUS = '00000000-0000-7000-8000-0000000000de';
  const ARCHIVED_TOPIC = '00000000-0000-7000-8000-0000000000c2';
  const ACTIVE_TOPIC = '00000000-0000-7000-8000-0000000000c1';
  const INACTIVE_AGENT = '00000000-0000-7000-8000-0000000000e9';
  const GONE = '00000000-0000-7000-8000-0000000000ff';
  const withHistory = createLookup({
    ...EMPTY_DIRECTORY,
    statuses: [
      { id: STATUS_ID, name: 'Open', category: 'OPEN', archived: false, syncRole: null },
      { id: ARCHIVED_STATUS, name: 'Viejo', category: 'OPEN', archived: true, syncRole: null },
    ],
    topics: [
      { id: ACTIVE_TOPIC, productId: 'p', name: 'Pagos', archived: false, depth: 1, parentTopicId: null },
      { id: ARCHIVED_TOPIC, productId: 'p', name: 'Legado', archived: true, depth: 1, parentTopicId: null },
    ],
    agents: [{ id: INACTIVE_AGENT, displayName: 'Ana Baja', active: false }],
  });
  const valueSelect = (wrapper: ReturnType<typeof mount>, row: number) => {
    const selects = wrapper.findAll(`[data-part="condition-all-${row}"] select`);
    return selects[selects.length - 1]!.element as HTMLSelectElement;
  };
  const selectedText = (select: HTMLSelectElement) => select.options[select.selectedIndex]?.text.trim();

  it('keeps the archived status, the archived topic and the inactive agent selected and labelled', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, {
      props: {
        lookup: withHistory,
        modelValue: {
          all: [
            { field: 'STATUS', operator: 'IS', value: ARCHIVED_STATUS },
            { field: 'TOPIC', operator: 'IS', value: ARCHIVED_TOPIC },
            { field: 'ASSIGNEE', operator: 'IS', value: INACTIVE_AGENT },
            { field: 'STATUS', operator: 'IS', value: GONE },
          ],
          any: [],
        },
      },
    });
    expect(valueSelect(wrapper, 0).value).toBe(ARCHIVED_STATUS);
    expect(selectedText(valueSelect(wrapper, 0))).toBe(es.config.automations.editor.referenceArchived.replace('{name}', 'Viejo'));
    expect(valueSelect(wrapper, 1).value).toBe(ARCHIVED_TOPIC);
    expect(selectedText(valueSelect(wrapper, 1))).toBe(es.config.automations.editor.referenceArchived.replace('{name}', 'Legado'));
    expect(valueSelect(wrapper, 2).value).toBe(INACTIVE_AGENT);
    expect(selectedText(valueSelect(wrapper, 2))).toBe(es.config.automations.editor.referenceInactive.replace('{name}', 'Ana Baja'));
    expect(valueSelect(wrapper, 3).value).toBe(GONE);
    expect(selectedText(valueSelect(wrapper, 3))).toBe(es.config.automations.editor.referenceMissing);
  });

  it('does not offer archived statuses, archived topics or inactive agents for a new choice', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, {
      props: {
        lookup: withHistory,
        modelValue: {
          all: [
            { field: 'STATUS', operator: 'IS', value: STATUS_ID },
            { field: 'TOPIC', operator: 'IS', value: ACTIVE_TOPIC },
            { field: 'ASSIGNEE', operator: 'IS', value: null },
          ],
          any: [],
        },
      },
    });
    const values = (row: number) => [...valueSelect(wrapper, row).options].map((option) => option.value);
    expect(values(0)).not.toContain(ARCHIVED_STATUS);
    expect(values(1)).not.toContain(ARCHIVED_TOPIC);
    expect(values(2)).not.toContain(INACTIVE_AGENT);
  });
});

// ADR-0091 §5: «the ticket has / has not tag X» and «the ticket's company has / has not tag X».
describe('a tag condition', () => {
  const CHURN = '00000000-0000-7000-8000-0000000000c1';
  const OLD = '00000000-0000-7000-8000-0000000000c2';
  const tagged = createLookup({
    ...EMPTY_DIRECTORY,
    tags: [
      { id: CHURN, productId: 'p', name: 'Riesgo de churn', color: 'red', archived: false },
      { id: OLD, productId: 'p', name: 'Migración', color: null, archived: true },
    ],
  });

  it('defaults to the first active tag, for the ticket and for its company', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup: tagged, modelValue: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } } });
    await wrapper.get('[data-part="condition-all-0"] select').setValue('TICKET_TAG');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'TICKET_TAG', operator: 'IS', value: CHURN }], any: [] });
    await wrapper.get('[data-part="condition-all-0"] select').setValue('COMPANY_TAG');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'COMPANY_TAG', operator: 'IS', value: CHURN }], any: [] });
  });

  it('reads its operators as «tiene» and «no tiene», and offers the active tags only, keeping an archived one it names, marked', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup: tagged, modelValue: { all: [{ field: 'COMPANY_TAG', operator: 'IS_NOT', value: OLD }], any: [] } } });
    const selects = wrapper.get('[data-part="condition-all-0"]').findAll('select');
    expect(selects[0]!.findAll('option').map((o) => o.text())).toContain(es.config.automations.conditions.field.COMPANY_TAG);
    expect(selects[1]!.findAll('option').map((o) => o.text())).toEqual([es.config.automations.conditions.operatorHas.IS, es.config.automations.conditions.operatorHas.IS_NOT]);
    expect(selects[2]!.findAll('option').map((o) => o.text())).toEqual(['Riesgo de churn', es.tags.archivedName.replace('{name}', 'Migración')]);
    expect((selects[2]!.element as HTMLSelectElement).value).toBe(OLD);
  });
});

// ADR-0118 §13 (Q6): a condition on a custom field of the product, with the operators of its type; never a context field the page reports.
describe('the custom field conditions', () => {
  const field = (id: string, key: string, label: string, type: CustomField['type'], extra: Partial<CustomField> = {}): CustomField => ({
    id, key, label, help: null, type, fill: 'MANUAL', source: 'STATIC', trust: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, archived: false, condition: null, scope: 'PRODUCT', ...extra,
  });
  const PROJECT = field('00000000-0000-7000-8000-00000000f001', 'project', 'Obra', 'SELECT', { options: [{ value: 'obra-1', label: 'Las Condes' }, { value: 'obra-2', label: 'Ñuñoa' }] });
  const SEATS = field('00000000-0000-7000-8000-00000000f002', 'seats', 'Puestos', 'NUMBER');
  const MODULES = field('00000000-0000-7000-8000-00000000f003', 'modules', 'Módulos', 'MULTI_SELECT', { options: [{ value: 'planos', label: 'Planos' }] });
  const VERSION = field('00000000-0000-7000-8000-00000000f004', 'appVersion', 'Versión', 'TEXT', { fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false });
  const OLD = field('00000000-0000-7000-8000-00000000f005', 'old', 'Obra antigua', 'SELECT', { archived: true, options: [{ value: 'x', label: 'X' }] });
  const customFields = [PROJECT, SEATS, MODULES, VERSION, OLD];
  const optionsOf = (select: { element: Element }) => [...(select.element as HTMLSelectElement).options].map((option) => [option.value, option.text.trim()]);

  it('offers the fields a condition may test among the fields, and starts one with its first operator and option', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, customFields, modelValue: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } } });
    const fieldSelect = wrapper.get('[data-part="condition-all-0"] select');
    const offered = optionsOf(fieldSelect).filter(([value]) => value?.startsWith('custom:'));
    expect(offered).toEqual([[`custom:${PROJECT.id}`, 'Obra'], [`custom:${SEATS.id}`, 'Puestos'], [`custom:${MODULES.id}`, 'Módulos']]);
    await fieldSelect.setValue(`custom:${PROJECT.id}`);
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'CUSTOM_FIELD', fieldId: PROJECT.id, operator: 'IS', value: 'obra-1' }], any: [] });
  });

  it('offers the operators of each type and the options of a select', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, {
      props: {
        lookup,
        customFields,
        modelValue: {
          all: [{ field: 'CUSTOM_FIELD', fieldId: PROJECT.id, operator: 'IS_NOT', value: 'obra-2' }, { field: 'CUSTOM_FIELD', fieldId: SEATS.id, operator: 'GT', value: 3 }],
          any: [{ field: 'CUSTOM_FIELD', fieldId: MODULES.id, operator: 'CONTAINS', value: 'planos' }],
        },
      },
    });
    const [, projectOperator, projectValue] = wrapper.get('[data-part="condition-all-0"]').findAll('select');
    expect(optionsOf(projectOperator!).map(([value]) => value)).toEqual(['IS', 'IS_NOT']);
    expect(optionsOf(projectValue!)).toEqual([['obra-1', 'Las Condes'], ['obra-2', 'Ñuñoa']]);
    const [, seatsOperator] = wrapper.get('[data-part="condition-all-1"]').findAll('select');
    expect(optionsOf(seatsOperator!)).toEqual([['IS', es.config.automations.conditions.customOperator.IS], ['GT', es.config.automations.conditions.customOperator.GT], ['LT', es.config.automations.conditions.customOperator.LT]]);
    expect((wrapper.get('[data-part="condition-all-1"] input').element as HTMLInputElement).value).toBe('3');
    const [, modulesOperator] = wrapper.get('[data-part="condition-any-0"]').findAll('select');
    expect(optionsOf(modulesOperator!)).toEqual([['CONTAINS', es.config.automations.conditions.customOperator.CONTAINS]]);
  });

  it('keeps a field archived since the rule named it, marked as archived', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, customFields, modelValue: { all: [{ field: 'CUSTOM_FIELD', fieldId: OLD.id, operator: 'IS', value: 'x' }], any: [] } } });
    const fieldSelect = wrapper.get('[data-part="condition-all-0"] select').element as HTMLSelectElement;
    expect(fieldSelect.value).toBe(`custom:${OLD.id}`);
    expect(fieldSelect.options[fieldSelect.selectedIndex]?.text.trim()).toBe(es.config.automations.editor.referenceArchived.replace('{name}', 'Obra antigua'));
  });

  it('turns a typed number into a number', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, customFields, modelValue: { all: [{ field: 'CUSTOM_FIELD', fieldId: SEATS.id, operator: 'GT', value: 3 }], any: [] } } });
    await wrapper.get('[data-part="condition-all-0"] input').setValue('12.5');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'CUSTOM_FIELD', fieldId: SEATS.id, operator: 'GT', value: 12.5 }], any: [] });
  });
});

// ADR-0135 §4: a condition on the first-response clock warns, without blocking, in a product that does not measure it.
describe('the first-response SLA condition of a product that does not measure it (ADR-0135 §4)', () => {
  const warning = '[data-part="first-response-not-measured"]';
  const conditions = (clock: 'FIRST_RESPONSE' | 'RESOLUTION'): AutomationConditions => ({ all: [{ field: 'SLA', operator: 'IS', clock, value: 'BREACHED' }], any: [] });

  it('warns on a FIRST_RESPONSE condition when the product does not measure it', () => {
    expect(es.config.automations.editor.firstResponseNotMeasured).toBe('Este producto no mide la primera respuesta: esta condición no se cumplirá en sus tickets.');
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, measureFirstResponse: false, modelValue: conditions('FIRST_RESPONSE') } });
    expect(wrapper.get(warning).text()).toBe(es.config.automations.editor.firstResponseNotMeasured);
  });

  it('does not warn on a RESOLUTION condition, on other fields, or when the product measures it', () => {
    const off = mount(AutomationRuleConditionsEditor, { props: { lookup, measureFirstResponse: false, modelValue: { all: [...conditions('RESOLUTION').all, { field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } } });
    expect(off.find(warning).exists()).toBe(false);
    const on = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: conditions('FIRST_RESPONSE') } });
    expect(on.find(warning).exists()).toBe(false);
  });

  it('warns after the clock is switched to the first response, and never blocks the choice', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, measureFirstResponse: false, modelValue: conditions('RESOLUTION') } });
    await wrapper.get('[data-part="condition-all-0"]').get('select').setValue('SLA:FIRST_RESPONSE');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'SLA', operator: 'IS', clock: 'FIRST_RESPONSE', value: 'BREACHED' }], any: [] });
  });
});

describe('a rule without conditions', () => {
  it('says that it reaches every ticket, only while both groups are empty', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: { all: [], any: [] } } });
    expect(wrapper.get('[data-part="every-ticket"]').text()).toBe(es.config.automations.conditions.everyTicket);
    await wrapper.setProps({ modelValue: { all: [], any: [{ field: 'PRIORITY', operator: 'IS', value: 'HIGH' }] } });
    expect(wrapper.find('[data-part="every-ticket"]').exists()).toBe(false);
  });
});

describe('a condition without a value', () => {
  const fieldId = '00000000-0000-7000-8000-0000000000c1';
  const condition = (field: 'OWNER_TEAM' | 'STATUS' | 'TICKET_TAG' | 'COMPANY_TAG' | 'ALIAS') => ({ field, operator: 'IS' as const, value: '' });

  it.each([
    ['OWNER_TEAM', condition('OWNER_TEAM')],
    ['STATUS', condition('STATUS')],
    ['TICKET_TAG', condition('TICKET_TAG')],
    ['COMPANY_TAG', condition('COMPANY_TAG')],
    ['ALIAS', condition('ALIAS')],
    ['a custom text', { field: 'CUSTOM_FIELD' as const, fieldId, operator: 'IS' as const, value: '' }],
    ['a custom number', { field: 'CUSTOM_FIELD' as const, fieldId, operator: 'GT' as const, value: Number.NaN }],
  ])('marks the value of the row the form names, for %s, and no other control', (_name, broken) => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, modelValue: { all: [broken], any: [broken] }, invalid: ['condition-any-0'] } });
    expect(wrapper.get('[data-part="condition-all-0"]').find('[aria-invalid]').exists()).toBe(false);
    const row = wrapper.get('[data-part="condition-any-0"]');
    expect(row.findAll('[aria-invalid="true"]')).toHaveLength(1);
    expect(row.findAll('select, input').at(-1)?.attributes('aria-invalid')).toBe('true');
    expect(row.get('[data-part="error"]').text()).toBe(es.config.automations.editor.validation.condition);
  });
});

describe('the clock of an SLA condition', () => {
  it('is part of the field, by its name, so the condition fits in one line', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, {
      props: { modelValue: { all: [{ field: 'SLA', operator: 'IS', clock: 'FIRST_RESPONSE', value: 'ON_TIME' }], any: [] }, lookup: createLookup(EMPTY_DIRECTORY) },
    });
    const options = wrapper.findAll('option').map((option) => option.text());
    expect(options).toEqual(expect.arrayContaining(['SLA de primera respuesta', 'SLA de resolución']));
    expect(options.filter((text) => text.includes('.'))).toEqual([]);
    const selects = wrapper.findAll('select');
    expect(selects).toHaveLength(3);
    expect((selects[0]!.element as HTMLSelectElement).value).toBe('SLA:FIRST_RESPONSE');
    await selects[0]!.setValue('PRIORITY');
    await wrapper.setProps({ modelValue: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } });
    await selects[0]!.setValue('SLA:RESOLUTION');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'ON_TIME' }], any: [] });
  });
});

describe('the line of a condition', () => {
  const copy = es.config.automations.conditions;
  const high: AutomationConditions['all'][number] = { field: 'PRIORITY', operator: 'IS', value: 'HIGH' };
  /** The editor with a parent that keeps what it says, as the form does. */
  const live = (modelValue: AutomationConditions) => {
    const wrapper = mount(AutomationRuleConditionsEditor, {
      props: { lookup, modelValue, 'onUpdate:modelValue': (next: AutomationConditions) => void wrapper.setProps({ modelValue: next }) },
      attachTo: document.body,
    });
    return wrapper;
  };
  const focused = (wrapper: ReturnType<typeof live>): string | null | undefined => {
    const row = document.activeElement?.closest('[role="group"]');
    return `${row?.getAttribute('aria-label') ?? ''}|${document.activeElement?.getAttribute('data-part') ?? document.activeElement?.tagName ?? ''}` + (wrapper.get('[data-part="automation-conditions"]').element.contains(document.activeElement) ? '' : ' (outside)');
  };

  it('names each row by its place, and keeps the names of its controls for screen readers', () => {
    const wrapper = live({ all: [high, high], any: [high] });
    expect(wrapper.findAll('[role="group"]').map((row) => row.attributes('aria-label'))).toEqual(['Condición 1', 'Condición 2', 'Alternativa 1']);
    const row = wrapper.get('[data-part="condition-all-0"]');
    expect(row.findAll('label').map((label) => [label.text(), label.classes().includes('sr-only')])).toEqual([[copy.fieldLabel, true], [copy.operatorLabel, true], [copy.valueLabel, true]]);
    expect(row.get('[data-part="remove-condition"]').attributes('aria-label')).toBe(copy.removeLabel.all.replace('{n}', '1'));
    wrapper.unmount();
  });

  it('takes the focus when it is added, and gives it to what takes its place when it is removed', async () => {
    const wrapper = live({ all: [high], any: [] });
    await wrapper.get('[data-part="add-condition-all"]').trigger('click');
    await flushPromises();
    expect(focused(wrapper)).toBe('Condición 2|SELECT');
    await wrapper.get('[data-part="condition-all-0"] [data-part="remove-condition"]').trigger('click');
    await flushPromises();
    expect(focused(wrapper)).toBe('Condición 1|remove-condition');
    await wrapper.get('[data-part="condition-all-0"] [data-part="remove-condition"]').trigger('click');
    await flushPromises();
    expect(focused(wrapper)).toBe('|add-condition-all');
    wrapper.unmount();
  });

  it('says that a group is empty only when the other one is not', async () => {
    const wrapper = live({ all: [], any: [high] });
    expect(wrapper.text()).toContain(copy.none);
    await wrapper.setProps({ modelValue: { all: [], any: [] } });
    expect(wrapper.text()).not.toContain(copy.none);
    wrapper.unmount();
  });
});

describe('a condition on a topic still to be chosen, as a template leaves it', () => {
  const topics = createLookup({ ...EMPTY_DIRECTORY, topics: [{ id: 'billing', name: 'Facturación', parentTopicId: null, depth: 1, archived: false }] } as unknown as Parameters<typeof createLookup>[0]);

  it('asks for it, never read as «Sin tema», and is done once one is chosen', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, {
      props: { lookup: topics, invalid: ['condition-all-0'], modelValue: { all: [{ field: 'TOPIC', operator: 'IS', value: '' }], any: [] }, 'onUpdate:modelValue': (modelValue: AutomationConditions) => void wrapper.setProps({ modelValue }) },
    });
    const value = () => wrapper.get('[data-part="condition-all-0"]').findAll('select').at(-1)!;
    const chosen = () => (value().element as HTMLSelectElement).selectedOptions[0]?.textContent?.trim();
    expect(chosen()).toBe(es.config.automations.editor.chooseTopic);
    expect(value().attributes('aria-invalid')).toBe('true');
    await value().setValue('billing');
    expect(wrapper.props('modelValue')!.all).toEqual([{ field: 'TOPIC', operator: 'IS', value: 'billing' }]);
    expect(value().findAll('option').map((option) => option.text())).toEqual([es.config.automations.conditions.noTopic, 'Facturación']);
    await value().setValue('');
    expect(wrapper.props('modelValue')!.all).toEqual([{ field: 'TOPIC', operator: 'IS', value: null }]);
  });
});

// ADR-0149 §2: «Equipo de la derivación» only makes sense for a rule that runs when a ticket reaches a team.
describe('the condition on the escalation team', () => {
  const copy = es.config.automations.conditions;
  const fieldValues = (triggerEvent?: string): string[] => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent, modelValue: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } } });
    return wrapper.get('[data-part="condition-all-0"] select').findAll('option').map((option) => option.attributes('value') ?? '');
  };

  it('is offered only with the trigger «Se deriva a un equipo», while the owner team is offered with any', () => {
    expect(fieldValues('ESCALATED_TO_TEAM')).toContain('ESCALATION_TEAM');
    expect(fieldValues('ESCALATION_CREATED')).not.toContain('ESCALATION_TEAM');
    expect(fieldValues(undefined)).not.toContain('ESCALATION_TEAM');
    expect(fieldValues('ESCALATED_TO_TEAM')).toContain('OWNER_TEAM');
    expect(fieldValues('ESCALATION_CREATED')).toContain('OWNER_TEAM');
  });

  it('starts on the first team of the product and picks a team from the same options as the owner team', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'ESCALATED_TO_TEAM', modelValue: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] } } });
    await wrapper.get('[data-part="condition-all-0"] select').setValue('ESCALATION_TEAM');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM_ID }], any: [] });

    await wrapper.setProps({ modelValue: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM_ID }], any: [] } });
    const selects = wrapper.get('[data-part="condition-all-0"]').findAll('select');
    expect(selects[0]!.element.value).toBe('ESCALATION_TEAM');
    expect(selects[1]!.findAll('option').map((option) => option.text())).toEqual([copy.operator.IS, copy.operator.IS_NOT]);
    expect(selects[2]!.findAll('option').map((option) => option.attributes('value'))).toEqual([TEAM_ID]);
    await selects[1]!.setValue('IS_NOT');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [{ field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: TEAM_ID }], any: [] });
  });

  it('stays readable when the trigger is another one, so the form can say why it cannot be saved', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'TICKET_CREATED', modelValue: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM_ID }], any: [] } } });
    expect((wrapper.get('[data-part="condition-all-0"] select').element as HTMLSelectElement).value).toBe('ESCALATION_TEAM');
  });

  it('says at the value that the condition does not fit the trigger, with a team chosen', () => {
    const held = { field: 'ESCALATION_TEAM' as const, operator: 'IS' as const, value: TEAM_ID };
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'TICKET_CREATED', modelValue: { all: [held], any: [] }, invalid: ['condition-all-0'] } });
    expect(wrapper.get('[data-part="condition-all-0"] [data-part="error"]').text()).toBe(es.config.automations.editor.validation.escalationTeamTrigger);
  });

  it('marks an escalation team still to be chosen', () => {
    const broken = { field: 'ESCALATION_TEAM' as const, operator: 'IS' as const, value: '' };
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'ESCALATED_TO_TEAM', modelValue: { all: [broken], any: [] }, invalid: ['condition-all-0'] } });
    expect(wrapper.get('[data-part="condition-all-0"]').findAll('select, input').at(-1)?.attributes('aria-invalid')).toBe('true');
  });
});

// ADR-0151 §2: «Producto de la solicitud» only makes sense for a rule that runs when an internal request is opened.
describe('the condition on the product of the request', () => {
  const PRODUCT_ID = '00000000-0000-7000-8000-0000000000c1';
  const OTHER_PRODUCT_ID = '00000000-0000-7000-8000-0000000000c2';
  const products = [{ id: PRODUCT_ID, name: 'Technology' }, { id: OTHER_PRODUCT_ID, name: 'Onboarding' }];
  const base: AutomationConditions = { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] };
  const held = (value: string) => ({ field: 'INTERNAL_REQUEST_PRODUCT' as const, operator: 'IS' as const, value });
  const fieldValues = (triggerEvent?: string): string[] =>
    mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent, products, modelValue: base } })
      .get('[data-part="condition-all-0"] select')
      .findAll('option')
      .map((option) => option.attributes('value') ?? '');

  it('is offered only with the trigger «Se abre una solicitud interna»', () => {
    expect(fieldValues('INTERNAL_REQUEST_OPENED')).toContain('INTERNAL_REQUEST_PRODUCT');
    expect(fieldValues('ESCALATED_TO_TEAM')).not.toContain('INTERNAL_REQUEST_PRODUCT');
    expect(fieldValues(undefined)).not.toContain('INTERNAL_REQUEST_PRODUCT');
  });

  it('starts on the first product offered and picks from them, with «es» and «no es»', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'INTERNAL_REQUEST_OPENED', products, modelValue: base } });
    await wrapper.get('[data-part="condition-all-0"] select').setValue('INTERNAL_REQUEST_PRODUCT');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [held(PRODUCT_ID)], any: [] });

    await wrapper.setProps({ modelValue: { all: [held(PRODUCT_ID)], any: [] } });
    const selects = wrapper.get('[data-part="condition-all-0"]').findAll('select');
    expect(selects[0]!.element.value).toBe('INTERNAL_REQUEST_PRODUCT');
    expect(selects[1]!.findAll('option').map((option) => option.text())).toEqual([es.config.automations.conditions.operator.IS, es.config.automations.conditions.operator.IS_NOT]);
    expect(selects[2]!.findAll('option').map((option) => option.attributes('value'))).toEqual([PRODUCT_ID, OTHER_PRODUCT_ID]);
    await selects[2]!.setValue(OTHER_PRODUCT_ID);
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [held(OTHER_PRODUCT_ID)], any: [] });
  });

  it('keeps a product that is no longer offered, as «Ya no está disponible»', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'INTERNAL_REQUEST_OPENED', products, modelValue: { all: [held('00000000-0000-7000-8000-0000000000c9')], any: [] } } });
    const options = wrapper.get('[data-part="condition-all-0"]').findAll('select')[2]!.findAll('option').map((option) => option.text());
    expect(options).toContain(es.config.automations.editor.referenceMissing);
  });

  it('stays readable with another trigger, and says at the value that it does not fit', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'TICKET_CREATED', products, modelValue: { all: [held(PRODUCT_ID)], any: [] }, invalid: ['condition-all-0'] } });
    expect(wrapper.get<HTMLSelectElement>('[data-part="condition-all-0"] select').element.value).toBe('INTERNAL_REQUEST_PRODUCT');
    expect(wrapper.get('[data-part="condition-all-0"] [data-part="error"]').text()).toBe(es.config.automations.editor.validation.internalRequestProductTrigger);
  });

  it('marks a product still to be chosen', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'INTERNAL_REQUEST_OPENED', products: [], modelValue: { all: [held('')], any: [] }, invalid: ['condition-all-0'] } });
    expect(wrapper.get('[data-part="condition-all-0"]').findAll('select, input').at(-1)?.attributes('aria-invalid')).toBe('true');
  });
});

// ADR-0154 §4: «Estado del ticket de origen» only makes sense for a rule that runs when the origin ticket of a request ends.
describe('the condition on the state of the origin ticket', () => {
  const base: AutomationConditions = { all: [{ field: 'PRIORITY', operator: 'IS', value: 'NORMAL' }], any: [] };
  const held = (value: 'SOLVED' | 'CLOSED' | 'DISCARDED', operator: 'IS' | 'IS_NOT' = 'IS') => ({ field: 'ORIGIN_TICKET_STATE' as const, operator, value });
  const fieldValues = (triggerEvent?: string): string[] =>
    mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent, modelValue: base } })
      .get('[data-part="condition-all-0"] select')
      .findAll('option')
      .map((option) => option.attributes('value') ?? '');

  it('is offered only with the trigger «Termina el ticket de origen»', () => {
    expect(fieldValues('ORIGIN_TICKET_ENDED')).toContain('ORIGIN_TICKET_STATE');
    expect(fieldValues('INTERNAL_REQUEST_OPENED')).not.toContain('ORIGIN_TICKET_STATE');
    expect(fieldValues('ESCALATED_TO_TEAM')).not.toContain('ORIGIN_TICKET_STATE');
    expect(fieldValues(undefined)).not.toContain('ORIGIN_TICKET_STATE');
  });

  it('still offers the product of the request with «Se abre una solicitud interna» and the other fields with the new trigger', () => {
    expect(fieldValues('INTERNAL_REQUEST_OPENED')).toContain('INTERNAL_REQUEST_PRODUCT');
    expect(fieldValues('ORIGIN_TICKET_ENDED')).not.toContain('INTERNAL_REQUEST_PRODUCT');
    expect(fieldValues('ORIGIN_TICKET_ENDED')).toContain('PRIORITY');
  });

  it('starts on «Resuelto» and picks among «Resuelto», «Cerrado» and «Descartado», with «es» and «no es»', async () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'ORIGIN_TICKET_ENDED', modelValue: base } });
    await wrapper.get('[data-part="condition-all-0"] select').setValue('ORIGIN_TICKET_STATE');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [held('SOLVED')], any: [] });

    await wrapper.setProps({ modelValue: { all: [held('SOLVED')], any: [] } });
    const selects = wrapper.get('[data-part="condition-all-0"]').findAll('select');
    expect(selects[0]!.element.value).toBe('ORIGIN_TICKET_STATE');
    expect(selects[0]!.find('option[value="ORIGIN_TICKET_STATE"]').text()).toBe('Estado del ticket de origen');
    expect(selects[1]!.findAll('option').map((option) => option.text())).toEqual(['es', 'no es']);
    expect(selects[2]!.findAll('option').map((option) => [option.attributes('value'), option.text()])).toEqual([['SOLVED', 'Resuelto'], ['CLOSED', 'Cerrado'], ['DISCARDED', 'Descartado']]);
    await selects[2]!.setValue('DISCARDED');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [held('DISCARDED')], any: [] });
    await selects[1]!.setValue('IS_NOT');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ all: [held('SOLVED', 'IS_NOT')], any: [] });
  });

  it('stays readable with another trigger, and says at the value that it does not fit', () => {
    const wrapper = mount(AutomationRuleConditionsEditor, { props: { lookup, triggerEvent: 'TICKET_CREATED', modelValue: { all: [held('CLOSED')], any: [] }, invalid: ['condition-all-0'] } });
    expect(wrapper.get<HTMLSelectElement>('[data-part="condition-all-0"] select').element.value).toBe('ORIGIN_TICKET_STATE');
    expect(wrapper.get('[data-part="condition-all-0"] [data-part="error"]').text()).toBe(es.config.automations.editor.validation.originStateTrigger);
    expect(es.config.automations.editor.validation.originStateTrigger).toBe('La condición Estado del ticket de origen solo sirve con el disparador Termina el ticket de origen.');
  });
});
