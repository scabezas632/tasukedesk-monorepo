import type { AutomationRule, AutomationTrigger } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { draftToCreate, draftToTrigger, emptyRuleDraft, ruleToDraft, triggerToDraft, validateRuleDraft } from '../automation-rule-draft';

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

  it('refuses an empty name or no actions', () => {
    expect(validateRuleDraft(emptyRuleDraft())).toBe(false);
    expect(validateRuleDraft({ ...emptyRuleDraft(), name: 'X' })).toBe(true);
  });
});
