import type { AutomationRule, AutomationTrigger } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import {
  draftToCreate,
  draftToTrigger,
  emptyRuleDraft,
  largestExactUnit,
  ruleDraftValidationIssue,
  ruleToDraft,
  triggerToDraft,
  validateRuleDraft,
} from '../automation-rule-draft';

const RULE: AutomationRule = {
  id: '00000000-0000-7000-8000-0000000000aa',
  productId: '00000000-0000-7000-8000-0000000000ab',
  name: 'Close idle',
  enabled: true,
  position: 0,
  trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: null } },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }],
  stopProcessing: true,
  version: 2,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
};

describe('automation-rule-draft', () => {
  it('round-trips a time trigger with a status category', () => {
    const trigger: AutomationTrigger = {
      type: 'TIME',
      after: { amount: 4, unit: 'DAYS' },
      status: { category: 'SOLVED', statusId: '00000000-0000-7000-8000-0000000000cc' },
    };
    expect(draftToTrigger(triggerToDraft(trigger))).toEqual(trigger);
    const draft = ruleToDraft(RULE);
    expect(draftToTrigger(draft.trigger)).toEqual(RULE.trigger);
    expect(draftToCreate(draft).stopProcessing).toBe(true);
  });

  it('loads a time trigger in the largest unit that divides it exactly', () => {
    const load = (amount: number, unit: 'MINUTES' | 'HOURS' | 'DAYS') =>
      triggerToDraft({ type: 'TIME', after: { amount, unit }, status: null });
    expect(load(96, 'HOURS')).toMatchObject({ amount: 4, unit: 'DAYS' });
    expect(load(90, 'MINUTES')).toMatchObject({ amount: 90, unit: 'MINUTES' });
    expect(load(120, 'MINUTES')).toMatchObject({ amount: 2, unit: 'HOURS' });
    expect(load(2880, 'MINUTES')).toMatchObject({ amount: 2, unit: 'DAYS' });
    expect(load(36, 'HOURS')).toMatchObject({ amount: 36, unit: 'HOURS' });
    expect(load(3, 'DAYS')).toMatchObject({ amount: 3, unit: 'DAYS' });
  });

  it('keeps the duration when a loaded time trigger is saved', () => {
    const trigger: AutomationTrigger = { type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: null };
    expect(draftToTrigger(triggerToDraft(trigger))).toEqual({ type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: null });
    expect(largestExactUnit(1, 'MINUTES')).toEqual({ amount: 1, unit: 'MINUTES' });
    expect(largestExactUnit(48, 'HOURS')).toEqual({ amount: 2, unit: 'DAYS' });
  });

  it('refuses an empty name or no actions', () => {
    expect(validateRuleDraft(emptyRuleDraft())).toBe(false);
    expect(validateRuleDraft({ ...emptyRuleDraft(), name: 'X' })).toBe(true);
    expect(ruleDraftValidationIssue(emptyRuleDraft())).toBe('name');
    expect(ruleDraftValidationIssue({ ...emptyRuleDraft(), name: 'X', actions: [] })).toBe('actions');
  });

  it('refuses invalid time amount and blank primary note or notice text', () => {
    const timeDraft = {
      ...emptyRuleDraft(),
      name: 'X',
      trigger: { kind: 'TIME' as const, amount: 0, unit: 'HOURS' as const, statusScope: 'any' as const, statusId: null },
    };
    expect(ruleDraftValidationIssue(timeDraft)).toBe('timeAmount');
    expect(
      ruleDraftValidationIssue({
        ...emptyRuleDraft(),
        name: 'X',
        actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: '   ' } }],
      }),
    ).toBe('noteText');
    expect(
      ruleDraftValidationIssue({
        ...emptyRuleDraft(),
        name: 'X',
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: '' }],
      }),
    ).toBe('noticeText');
  });

  it('loads a legacy TIME rule scoped to CLOSED but refuses to save it unchanged', () => {
    const trigger: AutomationTrigger = {
      type: 'TIME',
      after: { amount: 1, unit: 'HOURS' },
      status: { category: 'CLOSED', statusId: '00000000-0000-7000-8000-0000000000dd' },
    };
    const draft = { ...emptyRuleDraft(), name: 'Legacy', trigger: triggerToDraft(trigger) };
    expect(ruleDraftValidationIssue(draft)).toBe('timeScopeClosed');
    expect(validateRuleDraft(draft)).toBe(false);
  });

  it('refuses incomplete notify recipients and conditions with empty ids', () => {
    const base = { ...emptyRuleDraft(), name: 'X' };
    expect(
      ruleDraftValidationIssue({
        ...base,
        actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'TEAM', teamId: '' }, text: 'Hola' }],
      }),
    ).toBe('notifyTeam');
    expect(
      ruleDraftValidationIssue({
        ...base,
        actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: 'Hola' }],
      }),
    ).toBe('notifyAgents');
    expect(
      ruleDraftValidationIssue({
        ...base,
        conditions: { all: [{ field: 'OWNER_TEAM', operator: 'IS', value: '' }], any: [] },
      }),
    ).toBe('condition');
    expect(
      ruleDraftValidationIssue({
        ...base,
        conditions: { all: [], any: [{ field: 'STATUS', operator: 'IS', value: '' }] },
      }),
    ).toBe('condition');
  });

  it('drops statusId when the time scope is any', () => {
    expect(
      draftToTrigger({
        kind: 'TIME',
        amount: 2,
        unit: 'MINUTES',
        statusScope: 'any',
        statusId: '00000000-0000-7000-8000-0000000000ee',
      }),
    ).toEqual({ type: 'TIME', after: { amount: 2, unit: 'MINUTES' }, status: null });
  });
});

// ADR-0091 §5: a tag condition or action needs a tag before the rule is sent.
describe('a draft that names tags', () => {
  it('asks for a tag in a tag condition and in a tag action', () => {
    const draft = { ...emptyRuleDraft(), name: 'Churn' };
    expect(ruleDraftValidationIssue({ ...draft, conditions: { all: [{ field: 'COMPANY_TAG', operator: 'IS', value: '' }], any: [] } })).toBe('condition');
    expect(ruleDraftValidationIssue({ ...draft, conditions: { all: [{ field: 'ALIAS', operator: 'IS', value: '' }], any: [] } })).toBe('condition'); // ADR-0116 §14: an alias must be chosen
    expect(ruleDraftValidationIssue({ ...draft, actions: [{ type: 'ADD_TICKET_TAG', tagId: '' }] })).toBe('tag');
    expect(ruleDraftValidationIssue({ ...draft, conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS_NOT', value: 'tg' }], any: [] }, actions: [{ type: 'REMOVE_TICKET_TAG', tagId: 'tg' }] })).toBeUndefined();
  });
});

describe('a draft that names one tag in two tag actions (ADR-0091 §5, L11)', () => {
  it('is refused before it is sent: the API answers DUPLICATE', () => {
    const draft = { ...emptyRuleDraft(), name: 'Churn' };
    expect(ruleDraftValidationIssue({ ...draft, actions: [{ type: 'ADD_TICKET_TAG', tagId: 'tg' }, { type: 'REMOVE_TICKET_TAG', tagId: 'tg' }] })).toBe('tagRepeated');
    expect(ruleDraftValidationIssue({ ...draft, actions: [{ type: 'ADD_TICKET_TAG', tagId: 'tg' }, { type: 'ADD_TICKET_TAG', tagId: 'other' }] })).toBeUndefined();
  });
});

describe('a draft that changes the status (ADR-0144)', () => {
  const draft = { ...emptyRuleDraft(), name: 'Regla' };

  it('asks for a status in the action that sets one', () => {
    expect(ruleDraftValidationIssue({ ...draft, actions: [{ type: 'SET_STATUS', statusId: '' }] })).toBe('status');
    expect(ruleDraftValidationIssue({ ...draft, actions: [{ type: 'SET_STATUS', statusId: 'st' }] })).toBeUndefined();
  });

  it('holds one action on the status, of either kind', () => {
    expect(ruleDraftValidationIssue({ ...draft, actions: [{ type: 'SET_STATUS', statusId: 'st' }, { type: 'SET_STATUS_CATEGORY', category: 'OPEN' }] })).toBe('statusRepeated');
    expect(ruleDraftValidationIssue({ ...draft, actions: [{ type: 'SET_STATUS', statusId: 'st' }, { type: 'SET_STATUS', statusId: 'other' }] })).toBe('statusRepeated');
  });
});
