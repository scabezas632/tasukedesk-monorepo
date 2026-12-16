// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { ref } from 'vue';
import type { AutomationAction, CustomField } from '@tasuke/sdk';
import { agentHueOf } from '../../../utils/agent-hue';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationRuleActionEditor from '../AutomationRuleActionEditor.vue';

const AGENT_A = '00000000-0000-7000-8000-0000000000e1';
const AGENT_B = '00000000-0000-7000-8000-0000000000e2';
const QUICK_ACTIVE = '00000000-0000-7000-8000-0000000000f1';
const QUICK_ARCHIVED = '00000000-0000-7000-8000-0000000000f2';
const QUICK_MISSING = '00000000-0000-7000-8000-0000000000f3';

const noteQuickReply = (quickReplyId: string) => ({
  type: 'ADD_INTERNAL_NOTE' as const,
  note: { source: 'QUICK_REPLY' as const, quickReplyId },
});
const lookup = createLookup({
  ...EMPTY_DIRECTORY,
  agents: [
    { id: AGENT_A, displayName: 'Ada Agent', active: true },
    { id: AGENT_B, displayName: 'Bruno Baja', active: true },
  ],
});

beforeEach(() => {
  vi.stubGlobal('useApi', () => vi.fn(() => Promise.resolve({ items: [] })));
});

// ADR-0102 §2.6: the agents a rule assigns wear the tone of their id; «Sin asignar» keeps the empty ring.
describe('the assignee of a rule', () => {
  it('marks each agent with the tone of their id, and nobody with the ring', () => {
    const wrapper = mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup, modelValue: { type: 'SET_ASSIGNEE', agentId: AGENT_A } } });
    const markOf = (value: string) => wrapper.get(`option[value="${value}"] [data-part="agent-mark"]`);
    expect([AGENT_A, AGENT_B].map((id) => markOf(id).attributes('data-hue'))).toEqual([agentHueOf(AGENT_A), agentHueOf(AGENT_B)]);
    expect(markOf('').classes()).toContain('agent-mark--nobody');
    expect(markOf('').attributes('data-hue')).toBeUndefined();
  });
});
// ADR-0134 §3: «Sin asignar» keeps its place, then the logged-in agent, then the others by name.
describe('the order of the assignee of a rule', () => {
  const shuffled = createLookup({
    ...EMPTY_DIRECTORY,
    agents: [
      { id: AGENT_B, displayName: 'Zoe', active: true },
      { id: AGENT_A, displayName: 'Ada Agent', active: true },
      { id: 'carla', displayName: 'Carla', active: true },
    ],
  });
  const values = (meId?: string): string[] => {
    const wrapper = mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup: shuffled, meId, modelValue: { type: 'SET_ASSIGNEE', agentId: AGENT_A } } });
    return wrapper.findAll('select option').map((option) => option.attributes('value') ?? '').filter((value) => ['', AGENT_A, AGENT_B, 'carla'].includes(value));
  };

  it('puts «Sin asignar» first, then the logged-in agent, then the rest by name', () => {
    expect(values(AGENT_B)).toEqual(['', AGENT_B, AGENT_A, 'carla']);
  });

  it('keeps the alphabetical order when no agent is known', () => {
    expect(values(undefined)).toEqual(['', AGENT_A, 'carla', AGENT_B]);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AutomationRuleActionEditor', () => {
  it('lets the administrator pick named agents for NOTIFY_AGENTS', async () => {
    const model = ref<AutomationAction>({ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: 'Ping' });
    const wrapper = mount(AutomationRuleActionEditor, {
      props: {
        index: 0,
        productId: 'p',
        lookup,
        modelValue: model.value,
        'onUpdate:modelValue': (value: AutomationAction): Promise<void> => {
          model.value = value;
          return wrapper.setProps({ modelValue: value });
        },
      },
    });
    const boxes = wrapper.findAll('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    for (const box of boxes) await box.setValue(true);
    expect(model.value).toMatchObject({ recipients: { kind: 'AGENTS', agentIds: [AGENT_A, AGENT_B] } });
  });

  it('shows a warning when quick replies fail to load', async () => {
    vi.stubGlobal('useApi', () => vi.fn(() => Promise.reject(new Error('down'))));
    const wrapper = mount(AutomationRuleActionEditor, {
      props: { index: 0, productId: 'p', lookup, modelValue: noteQuickReply('') },
    });
    await flushPromises();
    expect(wrapper.get('[role="status"]').text()).toBe(es.config.automations.editor.quickReplyLoadFailed);
  });

  it('omits archived quick replies and keeps a referenced id in the list', async () => {
    vi.stubGlobal(
      'useApi',
      () =>
        vi.fn(() =>
          Promise.resolve({
            items: [
              { id: QUICK_ACTIVE, title: 'Activa' },
              { id: QUICK_ARCHIVED, title: 'Vieja', archived: true },
            ],
          }),
        ),
    );
    const wrapper = mount(AutomationRuleActionEditor, {
      props: { index: 0, productId: 'p', lookup, modelValue: noteQuickReply(QUICK_MISSING) },
    });
    await flushPromises();
    const quickReplySelect = wrapper
      .findAll('select')
      .map((candidate) => candidate.element as HTMLSelectElement)
      .find((element) => [...element.options].some((option) => option.value === QUICK_ACTIVE));
    expect(quickReplySelect).toBeDefined();
    const select = quickReplySelect!;
    const values = [...select.options].map((option) => option.value);
    expect(values).toContain(QUICK_ACTIVE);
    expect(values).not.toContain(QUICK_ARCHIVED);
    expect(values).toContain(QUICK_MISSING);
    const missingOption = [...select.options].find((option) => option.value === QUICK_MISSING);
    expect(missingOption?.text).toBe(es.config.automations.editor.quickReplyMissing);
  });

  describe('an action that names something archived or inactive since (ADR-0085)', () => {
    const ARCHIVED_TOPIC = '00000000-0000-7000-8000-0000000000c2';
    const INACTIVE_AGENT = '00000000-0000-7000-8000-0000000000e9';
    const withHistory = createLookup({
      ...EMPTY_DIRECTORY,
      topics: [{ id: ARCHIVED_TOPIC, productId: 'p', name: 'Legado', archived: true, depth: 1, parentTopicId: null }],
      agents: [
        { id: AGENT_A, displayName: 'Ada Agent', active: true },
        { id: INACTIVE_AGENT, displayName: 'Ana Baja', active: false },
      ],
    });
    const lastSelect = (wrapper: ReturnType<typeof mount>) => {
      const selects = wrapper.findAll('select');
      return selects[selects.length - 1]!.element as HTMLSelectElement;
    };
    const selectedText = (select: HTMLSelectElement) => select.options[select.selectedIndex]?.text.trim();

    it('keeps an inactive assignee selected and labelled', () => {
      const wrapper = mount(AutomationRuleActionEditor, {
        props: { index: 0, productId: 'p', lookup: withHistory, modelValue: { type: 'SET_ASSIGNEE', agentId: INACTIVE_AGENT } },
      });
      const select = lastSelect(wrapper);
      expect(select.value).toBe(INACTIVE_AGENT);
      expect(selectedText(select)).toBe(es.config.automations.editor.referenceInactive.replace('{name}', 'Ana Baja'));
    });

    it('keeps an archived topic selected and labelled', () => {
      const wrapper = mount(AutomationRuleActionEditor, {
        props: { index: 0, productId: 'p', lookup: withHistory, modelValue: { type: 'SET_TOPIC', topicId: ARCHIVED_TOPIC } },
      });
      const select = lastSelect(wrapper);
      expect(select.value).toBe(ARCHIVED_TOPIC);
      expect(selectedText(select)).toBe(es.config.automations.editor.referenceArchived.replace('{name}', 'Legado'));
    });

    it('keeps an inactive agent named in the notify list checked and labelled, and offers no other inactive agent', () => {
      const wrapper = mount(AutomationRuleActionEditor, {
        props: {
          index: 0,
          productId: 'p',
          lookup: withHistory,
          modelValue: { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [INACTIVE_AGENT] }, text: 'Ping' },
        },
      });
      const labels = wrapper.findAll('[role="group"] label').map((label) => label.text().trim());
      expect(labels).toEqual(['Ada Agent', es.config.automations.editor.referenceInactive.replace('{name}', 'Ana Baja')]);
      const boxes = wrapper.findAll<HTMLInputElement>('[role="group"] input[type="checkbox"]');
      expect(boxes.map((box) => box.element.checked)).toEqual([false, true]);

      const fresh = mount(AutomationRuleActionEditor, {
        props: {
          index: 0,
          productId: 'p',
          lookup: withHistory,
          modelValue: { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: 'Ping' },
        },
      });
      expect(fresh.findAll('[role="group"] input[type="checkbox"]')).toHaveLength(1);
    });
  });
});

// ADR-0091 §5: a rule adds or removes a tag of the ticket; only active tags are chosen, and one the rule names that was archived since stays, marked.
describe('a tag action', () => {
  const CHURN = '00000000-0000-7000-8000-0000000000c1';
  const OLD = '00000000-0000-7000-8000-0000000000c2';
  const tagged = createLookup({
    ...EMPTY_DIRECTORY,
    tags: [
      { id: CHURN, productId: 'p', name: 'Riesgo de churn', color: 'red', archived: false },
      { id: OLD, productId: 'p', name: 'Migración', color: null, archived: true },
    ],
  });
  const make = (modelValue: AutomationAction) => mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup: tagged, modelValue } });

  it('is offered as «Agregar etiqueta al ticket» and «Quitar etiqueta del ticket», starting on the first active tag', async () => {
    const wrapper = make({ type: 'SET_PRIORITY', priority: 'NORMAL' });
    const type = wrapper.get('select');
    expect(type.findAll('option').map((o) => o.text())).toEqual(expect.arrayContaining([es.config.automations.runs.action.ADD_TICKET_TAG, es.config.automations.runs.action.REMOVE_TICKET_TAG]));
    await type.setValue('REMOVE_TICKET_TAG');
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ type: 'REMOVE_TICKET_TAG', tagId: CHURN });
  });

  it('chooses among the active tags and keeps an archived one it names, marked', async () => {
    const wrapper = make({ type: 'ADD_TICKET_TAG', tagId: OLD });
    const tag = wrapper.findAll('select')[1]!;
    expect(tag.findAll('option').map((o) => o.text())).toEqual(['Riesgo de churn', es.tags.archivedName.replace('{name}', 'Migración')]);
    await tag.setValue(CHURN);
    expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual({ type: 'ADD_TICKET_TAG', tagId: CHURN });
  });
});

// ADR-0118 §13, golden rule 1: the template helper lists the custom fields a notice or a note may name.
describe('the text an action writes', () => {
  const copy = es.config.automations.text;
  const field = (key: string, extra: Partial<CustomField> = {}): CustomField => ({
    id: `00000000-0000-7000-8000-0000000${String(key.length).padStart(5, '0')}`, key, label: key, help: null, type: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null, options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, archived: false, condition: null, scope: 'PRODUCT', ...extra,
  });
  const customFields = [
    field('project', { label: 'Obra', type: 'SELECT', options: [{ value: 'obra-1', label: 'Las Condes' }] }),
    field('internal', { label: 'Interno', visibleToCustomer: false }),
    field('version', { label: 'Versión', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false }),
    field('plan', { label: 'Plan' }),
  ];
  /** The editor with a parent that keeps what it says, as the rule does. */
  const live = (modelValue: AutomationAction, props: Record<string, unknown> = {}) => {
    const wrapper = mount(AutomationRuleActionEditor, {
      props: { index: 0, productId: 'p', productName: 'Portal', lookup, customFields, modelValue, 'onUpdate:modelValue': (next: AutomationAction) => void wrapper.setProps({ modelValue: next }), ...props },
      attachTo: document.body,
    });
    return wrapper;
  };
  const notice = (template: string): AutomationAction => ({ type: 'SEND_CUSTOMER_NOTICE', template });
  const note = (text: string): AutomationAction => ({ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text } });
  const offered = (wrapper: ReturnType<typeof live>) => wrapper.findAll('[data-part="text-fields"] button').map((button) => button.text());
  const preview = (wrapper: ReturnType<typeof live>) => wrapper.get('[data-part="text-preview"]').text();

  it('offers the data of the ticket by name: in a notice only the fields the customer sees, in a note every one but a context field the page reports', () => {
    const toCustomer = live(notice('Hola'));
    expect(offered(toCustomer)).toEqual([copy.field.ticketNumber, copy.field.productName, copy.field.contactFirstName, copy.field.ticketMissingFields, copy.field.ticketMissingFieldsLink, 'Obra', 'Plan']);
    const toAgents = live(note('x'));
    expect(offered(toAgents)).toEqual(['Obra', 'Interno', 'Plan']);
    toCustomer.unmount();
    toAgents.unmount();
  });

  it.each([
    ['TICKET_CREATED', [copy.field.ticketSubject]],
    ['TICKET_CREATED_BY_MOVE', [copy.field.ticketPreviousNumber]],
    ['CUSTOMER_REPLIED', []],
  ])('adds to a notice what only a rule on %s knows', (triggerEvent, extra) => {
    const wrapper = live(notice('Hola'), { triggerEvent, customFields: [] });
    expect(offered(wrapper)).toEqual([copy.field.ticketNumber, copy.field.productName, copy.field.contactFirstName, copy.field.ticketMissingFields, copy.field.ticketMissingFieldsLink, ...extra]);
    wrapper.unmount();
  });

  it('puts one where the cursor was, and the cursor after it; at the end before there is one', async () => {
    const wrapper = live(notice('Hola , gracias.'));
    const text = () => wrapper.get('textarea').element as HTMLTextAreaElement;
    const insert = async (label: string): Promise<void> => {
      await wrapper.findAll('[data-part="text-fields"] button').find((button) => button.text() === label)!.trigger('click');
      await flushPromises();
    };
    await insert('Plan');
    expect(text().value).toBe('Hola , gracias. {{ticket.fields.plan}}');
    text().focus();
    text().setSelectionRange(5, 5);
    text().blur();
    await insert(copy.field.contactFirstName);
    expect(text().value).toBe('Hola {{contact.firstName}}, gracias. {{ticket.fields.plan}}');
    expect(document.activeElement).toBe(text());
    expect(text().selectionStart).toBe('Hola {{contact.firstName}}'.length);
    wrapper.unmount();
  });

  it('shows a notice as the customer gets it, with the data of an example, and asks for a text while there is none', async () => {
    const wrapper = live(notice('Hola {{contact.firstName}}, tu ticket {{ticket.number}} de {{product.name}} sobre {{ticket.fields.project}} ({{ticket.fields.plan}}) sigue {{raro}}.'));
    expect(preview(wrapper)).toBe(`${copy.preview}Hola Laura, tu ticket ABC-1042 de Portal sobre Las Condes ([Plan]) sigue {{raro}}.`);
    await wrapper.get('textarea').setValue('  ');
    expect(preview(wrapper)).toBe(`${copy.preview}${copy.previewEmpty}`);
    wrapper.unmount();
  });

  // ADR-0145 §2, §5: the list as the API writes it, a line per field, and a link nobody can open.
  it('shows the missing fields as a list and the link to complete them, by example', () => {
    const wrapper = live(notice('Faltan:\n{{ticket.missingFields}}\n{{ticket.missingFieldsLink}}'));
    const { missingFields, missingFieldsLink } = copy.sample;
    expect(wrapper.get('[data-part="text-preview"] p').element.textContent).toBe(`Faltan:\n${missingFields}\n${missingFieldsLink}`);
    expect(missingFields).toMatch(/^- .+\n- .+$/);
    wrapper.unmount();
  });

  it('says who reads it: a notice goes to the customer, and is marked; a note and a notice to agents never do', () => {
    const toCustomer = live(notice('Hola'));
    expect(toCustomer.get('[data-part="customer-sees"]').text()).toBe(es.config.automations.sentence.customerSees);
    expect(toCustomer.text()).toContain(copy.noticeHint);
    const toAgents = [live(note('x')), live({ type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'x' })];
    for (const wrapper of toAgents) {
      expect(wrapper.find('[data-part="customer-sees"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="text-preview"]').exists()).toBe(false);
    }
    expect(toAgents.map((wrapper) => [copy.noteHint, copy.agentNoticeHint].filter((hint) => wrapper.text().includes(hint)))).toEqual([[copy.noteHint], [copy.agentNoticeHint]]);
    for (const wrapper of [toCustomer, ...toAgents]) wrapper.unmount();
  });
});

// ADR-0144 §4, §6: only active statuses, by category; one archived since stays, marked, and the API refuses to save it.
describe('the action that sets one status', () => {
  const statuses = createLookup({
    ...EMPTY_DIRECTORY,
    statuses: [
      { id: 'prog', name: 'En progreso', category: 'OPEN', archived: false, syncRole: 'REOPEN' },
      { id: 'new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null },
      { id: 'ana', name: 'En análisis', category: 'OPEN', archived: false, syncRole: null },
      { id: 'old', name: 'Viejo', category: 'OPEN', archived: true, syncRole: null },
    ],
  });
  const make = (modelValue: AutomationAction) => mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup: statuses, modelValue } });

  it('is «Cambiar estado», which starts with no status chosen', async () => {
    const wrapper = make({ type: 'SET_PRIORITY', priority: 'HIGH' });
    const option = wrapper.get('option[value="SET_STATUS"]');
    expect(option.text()).toBe('Cambiar estado');
    await wrapper.get('select').setValue('SET_STATUS');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ type: 'SET_STATUS', statusId: '' }]);
  });

  it('offers the active statuses of the product by category, in the order of the categories', async () => {
    const wrapper = make({ type: 'SET_STATUS', statusId: '' });
    const select = wrapper.get('[data-part="action-status"] select');
    expect(select.findAll('optgroup').map((group) => [group.attributes('label'), group.findAll('option').map((option) => option.attributes('value'))])).toEqual([
      [es.config.automations.statusCategory.NEW, ['new']],
      [es.config.automations.statusCategory.OPEN, ['ana', 'prog']],
    ]);
    expect(select.get('option[value=""]').text()).toBe(es.config.automations.editor.chooseStatus);
    await select.setValue('prog');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ type: 'SET_STATUS', statusId: 'prog' }]);
  });

  it('keeps showing a status archived since, marked', () => {
    const select = make({ type: 'SET_STATUS', statusId: 'old' }).get('[data-part="action-status"] select');
    expect((select.element as HTMLSelectElement).value).toBe('old');
    expect(select.get('option[value="old"]').text()).toBe('Viejo (archivado)');
  });
});

describe('an assignee still to be chosen, as a template leaves it', () => {
  it('asks for the agent, never read as «Sin asignar»', async () => {
    const wrapper = mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup, modelValue: { type: 'SET_ASSIGNEE', agentId: '' }, issues: ['assignee'] } });
    const agent = wrapper.findAll('select').at(-1)!;
    expect((agent.element as HTMLSelectElement).selectedOptions[0]?.textContent?.trim()).toBe(es.config.automations.editor.chooseAgent);
    expect(agent.attributes('aria-invalid')).toBe('true');
    expect(wrapper.text()).toContain(es.config.automations.editor.validation.assignee);
    await agent.setValue(AGENT_A);
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ type: 'SET_ASSIGNEE', agentId: AGENT_A }]);
    await agent.setValue('');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([{ type: 'SET_ASSIGNEE', agentId: null }]);
  });
});

// ADR-0149 §3: a customer notice cannot go with «Se deriva a un equipo»; one the rule already holds stays readable and says why it cannot be saved.
describe('a customer notice on a rule by «Se deriva a un equipo»', () => {
  const notice = { type: 'SEND_CUSTOMER_NOTICE' as const, template: 'Hola' };
  const typeValues = (triggerEvent: string, modelValue: AutomationAction): string[] =>
    mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup, modelValue, triggerEvent } })
      .findAll('select')[0]!
      .findAll('option')
      .map((option) => option.attributes('value') ?? '');

  it('is not offered to change an action into, but still offered with the escalation created', () => {
    expect(typeValues('ESCALATED_TO_TEAM', { type: 'SET_PRIORITY', priority: 'HIGH' })).not.toContain('SEND_CUSTOMER_NOTICE');
    expect(typeValues('ESCALATION_CREATED', { type: 'SET_PRIORITY', priority: 'HIGH' })).toContain('SEND_CUSTOMER_NOTICE');
  });

  it('stays among the choices of the action that is one, and says why the rule cannot be saved', () => {
    expect(typeValues('ESCALATED_TO_TEAM', notice)).toContain('SEND_CUSTOMER_NOTICE');
    const wrapper = mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup, modelValue: notice, triggerEvent: 'ESCALATED_TO_TEAM', issues: ['noticeWithEscalatedToTeam'] } });
    expect(wrapper.text()).toContain(es.config.automations.editor.validation.noticeWithEscalatedToTeam);
  });
});

// ADR-0151 §3: the same for «Se abre una solicitud interna».
describe('a customer notice on a rule by «Se abre una solicitud interna»', () => {
  const notice = { type: 'SEND_CUSTOMER_NOTICE' as const, template: 'Hola' };
  const typeValues = (triggerEvent: string, modelValue: AutomationAction): string[] =>
    mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup, modelValue, triggerEvent } })
      .findAll('select')[0]!
      .findAll('option')
      .map((option) => option.attributes('value') ?? '');

  it('is not offered to change an action into, but stays among the choices of the one that is a notice', () => {
    expect(typeValues('INTERNAL_REQUEST_OPENED', { type: 'SET_PRIORITY', priority: 'HIGH' })).not.toContain('SEND_CUSTOMER_NOTICE');
    expect(typeValues('INTERNAL_REQUEST_OPENED', notice)).toContain('SEND_CUSTOMER_NOTICE');
  });

  it('says why the rule cannot be saved', () => {
    const wrapper = mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup, modelValue: notice, triggerEvent: 'INTERNAL_REQUEST_OPENED', issues: ['noticeWithInternalRequestOpened'] } });
    expect(wrapper.text()).toContain(es.config.automations.editor.validation.noticeWithInternalRequestOpened);
  });
});

// ADR-0154 §5: the same for «Termina el ticket de origen»: whoever asked for the request is an agent.
describe('a customer notice on a rule by «Termina el ticket de origen»', () => {
  const notice = { type: 'SEND_CUSTOMER_NOTICE' as const, template: 'Hola' };
  const typeValues = (triggerEvent: string, modelValue: AutomationAction): string[] =>
    mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup, modelValue, triggerEvent } })
      .findAll('select')[0]!
      .findAll('option')
      .map((option) => option.attributes('value') ?? '');

  it('is not offered to change an action into, but stays among the choices of the one that is a notice', () => {
    expect(typeValues('ORIGIN_TICKET_ENDED', { type: 'SET_PRIORITY', priority: 'HIGH' })).not.toContain('SEND_CUSTOMER_NOTICE');
    expect(typeValues('ORIGIN_TICKET_ENDED', notice)).toContain('SEND_CUSTOMER_NOTICE');
    expect(typeValues('TICKET_CREATED', { type: 'SET_PRIORITY', priority: 'HIGH' })).toContain('SEND_CUSTOMER_NOTICE');
  });

  it('says why the rule cannot be saved', () => {
    const wrapper = mount(AutomationRuleActionEditor, { props: { index: 0, productId: 'p', lookup, modelValue: notice, triggerEvent: 'ORIGIN_TICKET_ENDED', issues: ['noticeWithOriginTicketEnded'] } });
    expect(wrapper.text()).toContain(es.config.automations.editor.validation.noticeWithOriginTicketEnded);
    expect(es.config.automations.editor.validation.noticeWithOriginTicketEnded).toBe('El aviso al cliente no se puede usar con Termina el ticket de origen: quien pidió la solicitud es un agente.');
  });
});
