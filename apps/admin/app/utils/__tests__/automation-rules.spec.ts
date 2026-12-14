import { describe, expect, it } from 'vitest';
import { copiedRuleName, describeAutomationTrigger } from '../automation-rules';

const t = (key: string, params?: Record<string, string | number>): string => {
  if (key === 'config.automations.trigger.event.TICKET_CREATED') return 'When a ticket is created';
  if (key === 'config.automations.trigger.timeUnit.HOURS') return `${params?.count} hours`;
  if (key === 'config.automations.trigger.timeUnit.DAYS') return `${params?.count} days`;
  if (key === 'config.automations.trigger.timeAny') return `After ${params?.unit}`;
  return key;
};

describe('describeAutomationTrigger', () => {
  it('words an event trigger and a time trigger', () => {
    expect(describeAutomationTrigger({ type: 'EVENT', event: 'TICKET_CREATED' }, t)).toBe('When a ticket is created');
    expect(describeAutomationTrigger({ type: 'TIME', after: { amount: 4, unit: 'HOURS' }, status: null }, t)).toBe('After 4 hours');
  });

  it('says the time in the largest unit that holds it whole, as the editor does', () => {
    const after = (amount: number, unit: 'MINUTES' | 'HOURS' | 'DAYS') => describeAutomationTrigger({ type: 'TIME', after: { amount, unit }, status: null }, t);
    expect(after(96, 'HOURS')).toBe('After 4 days');
    expect(after(120, 'MINUTES')).toBe('After 2 hours');
    expect(after(36, 'HOURS')).toBe('After 36 hours');
  });
});

describe('the name of a copied rule', () => {
  const copy = (name: string): string => `${name} (copia)`;

  it('says it is a copy', () => {
    expect(copiedRuleName('Urgentes', copy)).toBe('Urgentes (copia)');
  });

  it('stays within the 100 characters the API takes, counted as it counts them, and keeps what tells it apart', () => {
    const name = copiedRuleName('🙂'.repeat(100), copy);
    expect([...name]).toHaveLength(100);
    expect(name.endsWith('🙂 (copia)')).toBe(true);
  });
});
