import type { AutomationRuleRun } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { describeRunActions, runEventLabelKey, runOutcomeLabelKey } from '../automation-rule-runs';

const run: AutomationRuleRun = {
  id: '00000000-0000-7000-8000-0000000000f1',
  ticketId: '00000000-0000-7000-8000-0000000000f2',
  event: 'TICKET_CREATED',
  ranAt: '2026-10-24T12:00:00.000Z',
  actions: [
    { type: 'SET_PRIORITY', outcome: 'DONE' },
    { type: 'SET_STATUS_CATEGORY', outcome: 'REFUSED', code: 'AUTOMATION_CHANGE_LIMIT_REACHED' },
  ],
};

describe('automation-rule-runs', () => {
  it('names the trigger and each action outcome', () => {
    expect(runEventLabelKey(null)).toBe('config.automations.runs.timeCheck');
    expect(runEventLabelKey('CUSTOMER_REPLIED')).toBe('config.automations.trigger.event.CUSTOMER_REPLIED');
    expect(runOutcomeLabelKey('UNCHANGED')).toBe('config.automations.runs.outcome.UNCHANGED');
    const t = (key: string) => key;
    expect(describeRunActions(run, t, (code) => code)).toEqual([
      'config.automations.runs.action.SET_PRIORITY: config.automations.runs.outcome.DONE',
      'config.automations.runs.action.SET_STATUS_CATEGORY: config.automations.runs.outcome.REFUSED (AUTOMATION_CHANGE_LIMIT_REACHED)',
    ]);
  });
});
