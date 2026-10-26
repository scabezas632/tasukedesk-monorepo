import type { AutomationRuleRun } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { describeRunActions, runEventLabel, runEventLabelKey, runOutcomeLabelKey } from '../automation-rule-runs';

const run: AutomationRuleRun = {
  id: '00000000-0000-7000-8000-0000000000f1',
  ticketId: '00000000-0000-7000-8000-0000000000f2',
  event: 'TICKET_CREATED',
  ranAt: '2026-10-24T12:00:00.000Z',
  actions: [
    { type: 'SET_PRIORITY', outcome: 'DONE' },
    { type: 'SET_STATUS_CATEGORY', outcome: 'REFUSED', code: 'AUTOMATION_CHANGE_LIMIT_REACHED' },
    { type: 'SET_TOPIC', outcome: 'REFUSED' },
  ],
};

describe('automation-rule-runs', () => {
  const t = (key: string) => key;

  it('names the trigger and each action outcome', () => {
    expect(runEventLabelKey(null)).toBe('config.automations.runs.timeCheck');
    expect(runEventLabelKey('CUSTOMER_REPLIED')).toBe('config.automations.trigger.event.CUSTOMER_REPLIED');
    expect(runOutcomeLabelKey('UNCHANGED')).toBe('config.automations.runs.outcome.UNCHANGED');
    expect(describeRunActions(run, t, () => true, (code) => code)).toEqual([
      'config.automations.runs.action.SET_PRIORITY: config.automations.runs.outcome.DONE',
      'config.automations.runs.action.SET_STATUS_CATEGORY: config.automations.runs.outcome.REFUSED (AUTOMATION_CHANGE_LIMIT_REACHED)',
      'config.automations.runs.action.SET_TOPIC: config.automations.runs.outcome.REFUSED',
    ]);
  });

  it('falls back when the locale has no label for a future event or action type', () => {
    expect(runEventLabel('FUTURE_EVENT' as AutomationRuleRun['event'], t, () => false)).toBe('config.automations.runs.unknownEvent');
    const futureRun: AutomationRuleRun = {
      ...run,
      actions: [{ type: 'FUTURE_ACTION' as typeof run.actions[number]['type'], outcome: 'DONE' }],
    };
    expect(describeRunActions(futureRun, t, () => false, (code) => code)).toEqual([
      'config.automations.runs.unknownAction: config.automations.runs.outcome.DONE',
    ]);
  });
});
