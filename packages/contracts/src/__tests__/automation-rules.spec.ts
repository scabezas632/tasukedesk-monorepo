import { describe, expect, it } from 'vitest';
import { automationActionSchema, automationRuleRunSchema, createAutomationRuleRequestSchema, reorderAutomationRulesRequestSchema, updateAutomationRuleRequestSchema } from '../index.js';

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

  it('takes a condition on where the ticket came from: new, a follow-up, a split or an import', () => {
    for (const value of ['NEW', 'FOLLOW_UP', 'SPLIT', 'IMPORTED']) {
      expect(createAutomationRuleRequestSchema.safeParse({ ...rule, conditions: { all: [{ field: 'ORIGIN', operator: 'IS_NOT', value }], any: [] } }).success).toBe(true);
    }
    expect(createAutomationRuleRequestSchema.safeParse({ ...rule, conditions: { all: [{ field: 'ORIGIN', operator: 'IS', value: 'MERGED' }], any: [] } }).success).toBe(false);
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

  it('takes a reorder as the whole list and the version of the order', () => {
    expect(reorderAutomationRulesRequestSchema.safeParse({ ruleIds: [ID], expectedVersion: 0 }).success).toBe(true);
    expect(reorderAutomationRulesRequestSchema.safeParse({ ruleIds: ['r1'], expectedVersion: 0 }).success).toBe(false);
    expect(reorderAutomationRulesRequestSchema.safeParse({ ruleIds: [ID] }).success).toBe(false);
  });
});

describe('automationRuleRunSchema (ADR-0085 §7: the history of a rule)', () => {
  it('takes in a run every action type a rule can hold, and nothing else', () => {
    const run = (type: string) => automationRuleRunSchema.safeParse({ id: '00000000-0000-7000-8000-0000000000a1', ticketId: '00000000-0000-7000-8000-0000000000a2', event: 'TICKET_CREATED', ranAt: '2026-10-24T12:00:00.000Z', actions: [{ type, outcome: 'DONE' }] }).success;
    for (const option of automationActionSchema.options) expect(run(option.shape.type.value)).toBe(true);
    expect(run('SEND_WEBHOOK')).toBe(false);
  });

  it('takes the run of a rule by time, which ran on no event, and refuses an unknown event', () => {
    const run = (event: unknown) => automationRuleRunSchema.safeParse({ id: '00000000-0000-7000-8000-0000000000a1', ticketId: '00000000-0000-7000-8000-0000000000a2', event, ranAt: '2026-10-24T12:00:00.000Z', actions: [] }).success;
    expect(run(null)).toBe(true);
    expect(run('TIME')).toBe(false);
  });
});
