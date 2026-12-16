import { describe, expect, it } from 'vitest';
import { automationActionSchema, automationRuleRunSchema, automationRuleTrialSchema, automationStatusCheckSchema, checkAutomationStatusRequestSchema, createAutomationRuleRequestSchema, reorderAutomationRulesRequestSchema, tryAutomationRuleRequestSchema, updateAutomationRuleRequestSchema } from '../index.js';

const ID = '00000000-0000-7000-8000-0000000000aa';
const rule = {
  name: 'Urgentes',
  trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: null } },
  conditions: { all: [{ field: 'STATUS', operator: 'IS', value: ID }, { field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'BREACHED' }], any: [{ field: 'ASSIGNEE', operator: 'IS', value: null }] },
  actions: [
    { type: 'SET_STATUS_CATEGORY', category: 'CLOSED' },
    { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: ID } },
    { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ID] }, text: 'x' },
    { type: 'SEND_CUSTOMER_NOTICE', template: 'Cerramos {{ticket.number}}' },
  ],
  stopProcessing: false,
};

describe('the automation rule contracts (ADR-0085)', () => {
  it('takes a whole rule to create, enabled or not, and to update at a version', () => {
    expect(createAutomationRuleRequestSchema.safeParse(rule).success).toBe(true);
    expect(createAutomationRuleRequestSchema.safeParse({ ...rule, enabled: true }).success).toBe(true);
    expect(updateAutomationRuleRequestSchema.safeParse({ ...rule, expectedVersion: 3 }).success).toBe(true);
    expect(updateAutomationRuleRequestSchema.safeParse(rule).success).toBe(false);
  });

  it('takes an action that sets one status by its id, and nothing else in it (ADR-0144)', () => {
    expect(automationActionSchema.safeParse({ type: 'SET_STATUS', statusId: ID }).success).toBe(true);
    for (const action of [{ type: 'SET_STATUS' }, { type: 'SET_STATUS', statusId: null }, { type: 'SET_STATUS', statusId: 'En progreso' }, { type: 'SET_STATUS', statusId: ID, category: 'OPEN' }]) {
      expect(automationActionSchema.safeParse(action).success, JSON.stringify(action)).toBe(false);
    }
  });

  it('takes the parts of a rule that decide where its status action works, and only an action that changes the status (ADR-0144 §4)', () => {
    const scope = { trigger: rule.trigger, conditions: rule.conditions, action: { type: 'SET_STATUS', statusId: ID } };
    expect(checkAutomationStatusRequestSchema.safeParse(scope).success).toBe(true);
    expect(checkAutomationStatusRequestSchema.safeParse({ ...scope, action: { type: 'SET_STATUS_CATEGORY', category: 'OPEN' } }).success).toBe(true);
    for (const wrong of [{ action: { type: 'SET_PRIORITY', priority: 'HIGH' } }, { action: undefined }, { trigger: undefined }, { conditions: undefined }, { productId: ID }, { name: 'Urgentes' }]) {
      expect(checkAutomationStatusRequestSchema.safeParse({ ...scope, ...wrong }).success, JSON.stringify(wrong)).toBe(false);
    }
  });

  it('answers whether it works, with a reason only from the list', () => {
    for (const reason of [null, 'NO_TRANSITION', 'SEVERAL_TRANSITIONS', 'TRANSITION_HAS_CONDITIONS']) expect(automationStatusCheckSchema.safeParse({ works: reason === null, reason }).success).toBe(true);
    expect(automationStatusCheckSchema.safeParse({ works: false, reason: 'ARCHIVED' }).success).toBe(false);
    expect(automationStatusCheckSchema.safeParse({ works: true }).success).toBe(false);
  });

  it('takes a condition on where the ticket came from: new, a follow-up, a split or an import', () => {
    for (const value of ['NEW', 'FOLLOW_UP', 'SPLIT', 'MOVED', 'IMPORTED']) {
      expect(createAutomationRuleRequestSchema.safeParse({ ...rule, conditions: { all: [{ field: 'ORIGIN', operator: 'IS_NOT', value }], any: [] } }).success).toBe(true);
    }
    expect(createAutomationRuleRequestSchema.safeParse({ ...rule, conditions: { all: [{ field: 'ORIGIN', operator: 'IS', value: 'MERGED' }], any: [] } }).success).toBe(false);
  });

  it('takes the triggers of a ticket opened by a move or by a split into another product (ADR-0095 sections 6 and 10)', () => {
    for (const event of ['TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT']) {
      expect(createAutomationRuleRequestSchema.safeParse({ ...rule, trigger: { type: 'EVENT', event } }).success).toBe(true);
    }
  });

  // ADR-0091 §5: «el ticket / la empresa del ticket tiene / no tiene la etiqueta X», and add or remove one tag of the ticket, each by its id.
  it('takes the tag conditions of the ticket and of its company, and the actions to add and remove a ticket tag, each by id', () => {
    const tagged = {
      ...rule,
      conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: ID }], any: [{ field: 'COMPANY_TAG', operator: 'IS_NOT', value: ID }] },
      actions: [{ type: 'ADD_TICKET_TAG', tagId: ID }, { type: 'REMOVE_TICKET_TAG', tagId: ID }],
    };
    expect(createAutomationRuleRequestSchema.safeParse(tagged).success).toBe(true);
    expect(createAutomationRuleRequestSchema.safeParse({ ...tagged, conditions: { all: [{ field: 'COMPANY_TAG', operator: 'IS', value: 'Riesgo de churn' }], any: [] } }).success).toBe(false);
    expect(createAutomationRuleRequestSchema.safeParse({ ...tagged, actions: [{ type: 'ADD_TICKET_TAG', tagId: null }] }).success).toBe(false);
    // ADR-0091 §5: «las reglas no cambian las etiquetas de una empresa».
    expect(createAutomationRuleRequestSchema.safeParse({ ...tagged, actions: [{ type: 'ADD_COMPANY_TAG', tagId: ID }] }).success).toBe(false);
  });

  // ADR-0116 §14: «el ticket entró con el alias X», by its id, never its label.
  it('takes an alias condition by id, IS or IS_NOT, and refuses one by label or without an alias', () => {
    const aliased = { ...rule, conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: ID }], any: [{ field: 'ALIAS', operator: 'IS_NOT', value: ID }] } };
    expect(createAutomationRuleRequestSchema.safeParse(aliased).success).toBe(true);
    for (const value of ['Facturación', null]) {
      expect(createAutomationRuleRequestSchema.safeParse({ ...rule, conditions: { all: [{ field: 'ALIAS', operator: 'IS', value }], any: [] } }).success).toBe(false);
    }
    expect(createAutomationRuleRequestSchema.safeParse({ ...rule, conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: ID, label: 'Facturación' }], any: [] } }).success).toBe(false);
  });

  // ADR-0145 §1: «Campos obligatorios del cliente: Faltan / Completos».
  it('takes a condition on the required fields the customer is asked for, missing or complete, and nothing else', () => {
    const on = (condition: object) => createAutomationRuleRequestSchema.safeParse({ ...rule, conditions: { all: [condition], any: [] } }).success;
    expect(on({ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' })).toBe(true);
    expect(on({ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS_NOT', value: 'COMPLETE' })).toBe(true);
    for (const value of ['PARTIAL', null, true]) expect(on({ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value })).toBe(false);
    expect(on({ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING', fieldId: ID })).toBe(false);
  });

  // ADR-0149: «Derivación a un equipo» and «Equipo de la derivación», a team by id.
  it('takes the trigger of a ticket that reached a team and a condition on the team of that escalation, by id', () => {
    const on = (condition: object) => createAutomationRuleRequestSchema.safeParse({ ...rule, trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, conditions: { all: [condition], any: [] } }).success;
    expect(on({ field: 'ESCALATION_TEAM', operator: 'IS', value: ID })).toBe(true);
    expect(on({ field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: ID })).toBe(true);
    for (const value of [null, 'Tecnología', 3]) expect(on({ field: 'ESCALATION_TEAM', operator: 'IS', value })).toBe(false);
  });

  // ADR-0151: «Se abre una solicitud interna» and «Producto de la solicitud», a product by id.
  it('takes the trigger of an internal request opened and a condition on the product it went to, by id', () => {
    const on = (condition: object) => createAutomationRuleRequestSchema.safeParse({ ...rule, trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [condition], any: [] } }).success;
    expect(on({ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: ID })).toBe(true);
    expect(on({ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: ID })).toBe(true);
    for (const value of [null, 'TI', 3]) expect(on({ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value })).toBe(false);
  });

  // Golden rule 5: a status is named by id; there is no way to name it by its name.
  it.each([
    ['a status by name', { conditions: { all: [{ field: 'STATUS', operator: 'IS', value: 'Resuelto' }], any: [] } }],
    ['a condition on a status name', { conditions: { all: [{ field: 'STATUS_NAME', operator: 'IS', value: 'Resuelto' }], any: [] } }],
    ['a key it does not declare', { position: 3 }],
    ['an action to reply to the customer', { actions: [{ type: 'REPLY_TO_CUSTOMER', text: 'Hola' }] }],
    ['a stray key in an action', { actions: [{ type: 'SET_PRIORITY', priority: 'HIGH', by: 'me' }] }],
  ])('refuses %s', (_, overrides) => {
    expect(createAutomationRuleRequestSchema.safeParse({ ...rule, ...overrides }).success).toBe(false);
  });

  it('takes a custom field condition by field id with its operators, and refuses one by key, an unknown operator or a value that is not a scalar (ADR-0118 §13)', () => {
    const on = (operator: string, value: unknown, fieldId: unknown = ID) => ({ ...rule, conditions: { all: [{ field: 'CUSTOM_FIELD', fieldId, operator, value }], any: [] } });
    for (const [operator, value] of [['IS', 'obra-1'], ['IS_NOT', true], ['CONTAINS', 'planos'], ['GT', 3], ['LT', -1.5]] as const) {
      expect(createAutomationRuleRequestSchema.safeParse(on(operator, value)).success).toBe(true);
    }
    for (const invalid of [on('IS', 'obra-1', 'projectId'), on('STARTS_WITH', 'obra'), on('IS', null), on('CONTAINS', ['planos']), on('IS', 'x'.repeat(101))]) {
      expect(createAutomationRuleRequestSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it('takes a reorder as the whole list and the version of the order', () => {
    expect(reorderAutomationRulesRequestSchema.safeParse({ ruleIds: [ID], expectedVersion: 0 }).success).toBe(true);
    expect(reorderAutomationRulesRequestSchema.safeParse({ ruleIds: ['r1'], expectedVersion: 0 }).success).toBe(false);
    expect(reorderAutomationRulesRequestSchema.safeParse({ ruleIds: [ID] }).success).toBe(false);
  });
});

describe('automationRuleRunSchema (ADR-0085 §7: the history of a rule)', () => {
  it('takes in a run every action type a rule can hold, and nothing else', () => {
    const run = (type: string) => automationRuleRunSchema.safeParse({ id: '00000000-0000-7000-8000-0000000000a1', ticketId: '00000000-0000-7000-8000-0000000000a2', ticket: null, event: 'TICKET_CREATED', ranAt: '2026-10-24T12:00:00.000Z', actions: [{ type, outcome: 'DONE' }] }).success;
    for (const option of automationActionSchema.options) expect(run(option.shape.type.value)).toBe(true);
    expect(run('SEND_WEBHOOK')).toBe(false);
  });

  // ADR-0148 §1, §2: what each action changed, and the ticket as its reader sees it now (`null` for one they do not read, or that is gone).
  it('takes what an action changed and the ticket it changed, and the run of a release that logged neither', () => {
    const run = (ticket: unknown, action: object) => automationRuleRunSchema.safeParse({ id: '00000000-0000-7000-8000-0000000000a1', ticketId: '00000000-0000-7000-8000-0000000000a2', ticket, event: null, ranAt: '2026-10-24T12:00:00.000Z', actions: [{ type: 'SET_PRIORITY', outcome: 'DONE', ...action }] }).success;
    expect(run({ number: 'IBU-7', subject: null }, { change: { from: null, to: 'HIGH' } })).toBe(true);
    expect(run(null, {})).toBe(true);
    expect(run({ number: 'IBU-7' }, {})).toBe(false);
    expect(run(null, { change: { to: 'HIGH' } })).toBe(false);
  });

  it('takes the run of a rule by time, which ran on no event, and refuses an unknown event', () => {
    const run = (event: unknown) => automationRuleRunSchema.safeParse({ id: '00000000-0000-7000-8000-0000000000a1', ticketId: '00000000-0000-7000-8000-0000000000a2', ticket: null, event, ranAt: '2026-10-24T12:00:00.000Z', actions: [] }).success;
    expect(run(null)).toBe(true);
    expect(run('TIME')).toBe(false);
  });
});

describe('the trial of a rule on a ticket (ADR-0148 §4)', () => {
  const draft = { trigger: rule.trigger, conditions: rule.conditions, actions: rule.actions };
  const ticket = { id: ID, number: 'IBU-7', subject: null };
  const answer = { ticket, applies: true, time: null, conditions: { all: [{ holds: true, actual: 'HIGH' }], any: [] }, actions: [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }] };

  it('takes a ticket number and the parts of a rule that decide, trimmed, and refuses the rest of a rule', () => {
    expect(tryAutomationRuleRequestSchema.parse({ ticketNumber: ' ibu-7 ', rule: draft }).ticketNumber).toBe('ibu-7');
    expect(tryAutomationRuleRequestSchema.safeParse({ ticketNumber: ' ', rule: draft }).success).toBe(false);
    expect(tryAutomationRuleRequestSchema.safeParse({ ticketNumber: 'IBU-7', rule }).success).toBe(false);
    expect(tryAutomationRuleRequestSchema.safeParse({ ticketId: ID, rule: draft }).success).toBe(false);
  });

  // ADR-0149 §4: the team the tried escalation reached, optional.
  it('takes the team a tried escalation reached, by id, or none', () => {
    expect(tryAutomationRuleRequestSchema.parse({ ticketNumber: 'IBU-7', rule: draft, escalationTeamId: ID }).escalationTeamId).toBe(ID);
    expect(tryAutomationRuleRequestSchema.parse({ ticketNumber: 'IBU-7', rule: draft }).escalationTeamId).toBeUndefined();
    expect(tryAutomationRuleRequestSchema.safeParse({ ticketNumber: 'IBU-7', rule: draft, escalationTeamId: 'TI' }).success).toBe(false);
  });

  // ADR-0151 §4: the product the tried internal request went to, optional.
  it('takes the product a tried internal request went to, by id, or none', () => {
    expect(tryAutomationRuleRequestSchema.parse({ ticketNumber: 'IBU-7', rule: draft, internalRequestProductId: ID }).internalRequestProductId).toBe(ID);
    expect(tryAutomationRuleRequestSchema.parse({ ticketNumber: 'IBU-7', rule: draft }).internalRequestProductId).toBeUndefined();
    expect(tryAutomationRuleRequestSchema.safeParse({ ticketNumber: 'IBU-7', rule: draft, internalRequestProductId: 'TI' }).success).toBe(false);
  });

  // ADR-0154 §3-§4: «Termina el ticket de origen» and «Estado del ticket de origen», a state by code.
  it('takes the trigger of an origin ticket ended and a condition on the state it ended in, by code', () => {
    const on = (condition: object, event = 'ORIGIN_TICKET_ENDED') => createAutomationRuleRequestSchema.safeParse({ ...rule, trigger: { type: 'EVENT', event }, conditions: { all: [condition], any: [] } }).success;
    for (const value of ['SOLVED', 'CLOSED', 'DISCARDED']) {
      expect(on({ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value })).toBe(true);
      expect(on({ field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value })).toBe(true);
    }
    for (const value of [null, 'OPEN', 'solved', 3, ID]) expect(on({ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value }), JSON.stringify(value)).toBe(false);
    expect(on({ field: 'ORIGIN_TICKET_STATE', operator: 'GT', value: 'SOLVED' })).toBe(false);
  });

  // ADR-0154 §6: the state the origin ended in that a trial supposes, optional.
  it('takes the state a tried origin ticket ended in, or none', () => {
    for (const originState of ['SOLVED', 'CLOSED', 'DISCARDED']) expect(tryAutomationRuleRequestSchema.parse({ ticketNumber: 'IBU-7', rule: draft, originState }).originState).toBe(originState);
    expect(tryAutomationRuleRequestSchema.parse({ ticketNumber: 'IBU-7', rule: draft }).originState).toBeUndefined();
    for (const originState of ['OPEN', 'solved', null, 3]) expect(tryAutomationRuleRequestSchema.safeParse({ ticketNumber: 'IBU-7', rule: draft, originState }).success, JSON.stringify(originState)).toBe(false);
  });

  // ADR-0154 §6: «el disparador nunca corre sobre él».
  it('answers why a rule would never run on the ticket, or nothing', () => {
    expect(automationRuleTrialSchema.safeParse({ ...answer, applies: false, actions: [], reason: 'TRIGGER_NEVER_RUNS_ON_TICKET' }).success).toBe(true);
    expect(automationRuleTrialSchema.safeParse(answer).success).toBe(true);
    expect(automationRuleTrialSchema.parse(answer)).not.toHaveProperty('reason');
    expect(automationRuleTrialSchema.safeParse({ ...answer, reason: 'SOMETHING_ELSE' }).success).toBe(false);
  });

  it.each([['HIGH'], [null], [3], [true], [[ID]], [undefined]])('answers the value of the ticket beside a condition, or none: %j', (actual) => {
    expect(automationRuleTrialSchema.safeParse({ ...answer, conditions: { all: [{ holds: false, ...(actual === undefined ? {} : { actual }) }], any: [] } }).success).toBe(true);
  });

  it('answers what a rule by time asks of the status', () => {
    const time = { inStatus: true, longEnough: false, statusId: ID, statusCategory: 'OPEN', statusEnteredAt: '2026-12-14T12:00:00.000Z' };
    expect(automationRuleTrialSchema.safeParse({ ...answer, applies: false, time, actions: [] }).success).toBe(true);
    expect(automationRuleTrialSchema.safeParse({ ...answer, time: { inStatus: true } }).success).toBe(false);
  });
});
