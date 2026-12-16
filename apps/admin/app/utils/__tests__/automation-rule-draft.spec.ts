import type { AutomationRule, AutomationTrigger } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_EVENT_GROUPS,
  draftToCreate,
  draftToTrigger,
  emptyRuleDraft,
  largestExactUnit,
  ruleDraftIssues,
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

describe('where each issue of a draft is (the field that has to change)', () => {
  it('names every issue at once, each with its place', () => {
    const draft = {
      ...emptyRuleDraft(),
      trigger: { kind: 'TIME' as const, amount: Number.NaN, unit: 'DAYS' as const, statusScope: 'CLOSED' as const, statusId: null },
      conditions: { all: [{ field: 'PRIORITY' as const, operator: 'IS' as const, value: 'HIGH' as const }, { field: 'STATUS' as const, operator: 'IS' as const, value: '' }], any: [{ field: 'OWNER_TEAM' as const, operator: 'IS' as const, value: '' }] },
      actions: [
        { type: 'SET_PRIORITY' as const, priority: 'HIGH' as const },
        { type: 'NOTIFY_AGENTS' as const, recipients: { kind: 'AGENTS' as const, agentIds: [] }, text: ' ' },
      ],
    };
    expect(ruleDraftIssues(draft)).toEqual([
      { issue: 'name', place: 'name' },
      { issue: 'timeScopeClosed', place: 'timeScope' },
      { issue: 'timeAmount', place: 'timeAmount' },
      { issue: 'condition', place: 'condition-all-1' },
      { issue: 'condition', place: 'condition-any-0' },
      { issue: 'agentNoticeText', place: 'action-1' },
      { issue: 'notifyAgents', place: 'action-1' },
    ]);
    expect(ruleDraftValidationIssue(draft)).toBe('name');
  });

  it('puts a repeated tag at the action that names it again, and a rule without actions at their list', () => {
    const tagId = '00000000-0000-7000-8000-0000000000a1';
    const repeated = { ...emptyRuleDraft(), name: 'Tags', actions: [{ type: 'ADD_TICKET_TAG' as const, tagId }, { type: 'SET_PRIORITY' as const, priority: 'LOW' as const }, { type: 'REMOVE_TICKET_TAG' as const, tagId }] };
    expect(ruleDraftIssues(repeated)).toEqual([{ issue: 'tagRepeated', place: 'action-2' }]);
    expect(ruleDraftIssues({ ...emptyRuleDraft(), name: 'Vacía', actions: [] })).toEqual([{ issue: 'actions', place: 'actions' }]);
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

  it('puts each issue at the action that has to change: the empty one, and every one after the first on the status', () => {
    const list = [{ type: 'SET_STATUS_CATEGORY' as const, category: 'OPEN' as const }, { type: 'SET_PRIORITY' as const, priority: 'LOW' as const }, { type: 'SET_STATUS' as const, statusId: '' }];
    expect(ruleDraftIssues({ ...draft, actions: list })).toEqual([{ issue: 'status', place: 'action-2' }, { issue: 'statusRepeated', place: 'action-2' }]);
  });
  describe('the trigger «Se deriva a un equipo» (ADR-0149)', () => {
    const base = { ...emptyRuleDraft(), name: 'X' };
    const onTeam = { field: 'ESCALATION_TEAM', operator: 'IS', value: '00000000-0000-7000-8000-0000000000b1' } as const;
    const escalated = { kind: 'EVENT', event: 'ESCALATED_TO_TEAM' } as const;

    it('is offered in the group of the escalation created, right after it', () => {
      const group = AUTOMATION_EVENT_GROUPS.find(({ events }) => (events as readonly string[]).includes('ESCALATION_CREATED'));
      expect(group?.events).toEqual(['SLA_BREACHED', 'ESCALATION_CREATED', 'ESCALATED_TO_TEAM']);
    });

    it('accepts a condition on the escalation team with that trigger', () => {
      expect(ruleDraftIssues({ ...base, trigger: escalated, conditions: { all: [onTeam], any: [] } })).toEqual([]);
    });

    it('blocks saving a condition on the escalation team with any other trigger, at that condition', () => {
      expect(ruleDraftIssues({ ...base, conditions: { all: [], any: [onTeam] } })).toEqual([{ issue: 'escalationTeamTrigger', place: 'condition-any-0' }]);
    });

    it('blocks saving a customer notice with that trigger, at that action, and keeps it with the escalation created', () => {
      const notice = { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola' } as const;
      expect(ruleDraftIssues({ ...base, trigger: escalated, actions: [notice] })).toEqual([{ issue: 'noticeWithEscalatedToTeam', place: 'action-0' }]);
      expect(ruleDraftIssues({ ...base, trigger: { kind: 'EVENT', event: 'ESCALATION_CREATED' }, actions: [notice] })).toEqual([]);
    });

    it('still asks for the team of an owner team condition with any trigger', () => {
      expect(ruleDraftValidationIssue({ ...base, trigger: escalated, conditions: { all: [{ field: 'OWNER_TEAM', operator: 'IS', value: '' }], any: [] } })).toBe('condition');
    });
  });

  describe('the trigger «Se abre una solicitud interna» (ADR-0151)', () => {
    const base = { ...emptyRuleDraft(), name: 'X' };
    const onProduct = { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: '00000000-0000-7000-8000-0000000000c1' } as const;
    const opened = { kind: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' } as const;

    it('is offered in the group of the other product, after the split', () => {
      const group = AUTOMATION_EVENT_GROUPS.find(({ id }) => id === 'otherProduct');
      expect(group?.events).toEqual(['TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT', 'INTERNAL_REQUEST_OPENED', 'ORIGIN_TICKET_ENDED']);
    });

    it('accepts a condition on the product of the request with that trigger', () => {
      expect(ruleDraftIssues({ ...base, trigger: opened, conditions: { all: [onProduct], any: [] } })).toEqual([]);
    });

    it('blocks saving that condition with any other trigger, at that condition', () => {
      expect(ruleDraftIssues({ ...base, conditions: { all: [], any: [onProduct] } })).toEqual([{ issue: 'internalRequestProductTrigger', place: 'condition-any-0' }]);
    });

    it('asks for the product still to be chosen', () => {
      expect(ruleDraftIssues({ ...base, trigger: opened, conditions: { all: [{ ...onProduct, value: '' }], any: [] } })).toEqual([{ issue: 'condition', place: 'condition-all-0' }]);
    });

    it('blocks saving a customer notice with that trigger, at that action', () => {
      const notice = { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola' } as const;
      expect(ruleDraftIssues({ ...base, trigger: opened, actions: [notice] })).toEqual([{ issue: 'noticeWithInternalRequestOpened', place: 'action-0' }]);
    });
  });
});

describe('the trigger «Termina el ticket de origen» (ADR-0154)', () => {
  const base = { ...emptyRuleDraft(), name: 'X' };
  const ended = { kind: 'EVENT', event: 'ORIGIN_TICKET_ENDED' } as const;
  const onState = { field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'DISCARDED' } as const;

  it('is offered in the group of the other product, after the request opened', () => {
    const group = AUTOMATION_EVENT_GROUPS.find(({ id }) => id === 'otherProduct');
    expect(group?.events).toEqual(['TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT', 'INTERNAL_REQUEST_OPENED', 'ORIGIN_TICKET_ENDED']);
  });

  it('accepts a condition on the state of the origin ticket with that trigger', () => {
    expect(ruleDraftIssues({ ...base, trigger: ended, conditions: { all: [onState], any: [] } })).toEqual([]);
  });

  it('blocks saving that condition with any other trigger, at that condition', () => {
    expect(ruleDraftIssues({ ...base, conditions: { all: [], any: [onState] } })).toEqual([{ issue: 'originStateTrigger', place: 'condition-any-0' }]);
    // The request trigger still takes its own condition and refuses this one.
    expect(ruleDraftIssues({ ...base, trigger: { kind: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [onState], any: [] } })).toEqual([{ issue: 'originStateTrigger', place: 'condition-all-0' }]);
  });

  it('blocks saving a customer notice with that trigger, at that action', () => {
    const notice = { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola' } as const;
    expect(ruleDraftIssues({ ...base, trigger: ended, actions: [notice] })).toEqual([{ issue: 'noticeWithOriginTicketEnded', place: 'action-0' }]);
  });
});
