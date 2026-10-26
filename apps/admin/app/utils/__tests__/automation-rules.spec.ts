import { describe, expect, it } from 'vitest';
import { describeAutomationTrigger } from '../automation-rules';

const t = (key: string, params?: Record<string, string | number>): string => {
  if (key === 'config.automations.trigger.event.TICKET_CREATED') return 'When a ticket is created';
  if (key === 'config.automations.trigger.timeUnit.HOURS') return 'hours';
  if (key === 'config.automations.trigger.timeAny') return `After ${params?.amount} ${params?.unit}`;
  return key;
};

describe('describeAutomationTrigger', () => {
  it('words an event trigger and a time trigger', () => {
    expect(describeAutomationTrigger({ type: 'EVENT', event: 'TICKET_CREATED' }, t)).toBe('When a ticket is created');
    expect(describeAutomationTrigger({ type: 'TIME', after: { amount: 4, unit: 'HOURS' }, status: null }, t)).toBe('After 4 hours');
  });
});
