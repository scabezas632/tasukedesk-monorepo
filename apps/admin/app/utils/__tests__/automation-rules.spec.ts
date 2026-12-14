import type { AutomationRule, AutomationTrigger } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { copiedRuleName, describeAutomationTrigger, groupAutomationRules, rulesLeftOut, withRulesSwapped } from '../automation-rules';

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

const event = (name: string): AutomationTrigger => ({ type: 'EVENT', event: name }) as AutomationTrigger;
const time = (category?: string, statusId: string | null = null): AutomationTrigger =>
  ({ type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: category === undefined ? null : { category, statusId } }) as AutomationTrigger;
const aRule = (id: string, trigger: AutomationTrigger, more: Partial<AutomationRule> = {}): AutomationRule => ({ id, trigger, enabled: true, stopProcessing: false, ...more }) as AutomationRule;
const ids = (rules: readonly { id: string }[]): string[] => rules.map((rule) => rule.id);

describe('the rules grouped by what triggers them', () => {
  it('keeps the order of the list, with every time rule in one group whatever its time and status', () => {
    const rules = [aRule('a', event('TICKET_CREATED')), aRule('b', time('SOLVED')), aRule('c', event('SLA_BREACHED')), aRule('d', event('TICKET_CREATED')), aRule('e', time())];
    expect(groupAutomationRules(rules).map((group) => [group.trigger, ids(group.rules)])).toEqual([
      ['TICKET_CREATED', ['a', 'd']],
      ['TIME', ['b', 'e']],
      ['SLA_BREACHED', ['c']],
    ]);
  });

  it('is empty without rules', () => {
    expect(groupAutomationRules([])).toEqual([]);
  });
});

describe('the whole order with two rules swapped', () => {
  it('swaps them and leaves the others where they are, also those of other triggers in between', () => {
    const rules = [aRule('a', event('TICKET_CREATED')), aRule('b', time()), aRule('c', event('TICKET_CREATED'))];
    expect(withRulesSwapped(rules, 'c', 'a')).toEqual(['c', 'b', 'a']);
  });
});

describe('the rules left out by one that stops', () => {
  const created = event('TICKET_CREATED');
  const stops = { stopProcessing: true };

  it('are the ones turned on below it in its group', () => {
    const rules = [aRule('above', created), aRule('stop', created, stops), aRule('off', created, { enabled: false }), aRule('b', created), aRule('c', created)];
    expect(ids(rulesLeftOut(rules, 'stop'))).toEqual(['b', 'c']);
  });

  it.each([
    ['it goes on', { stopProcessing: false }],
    ['it is off', { stopProcessing: true, enabled: false }],
  ])('are none when %s', (_why, more) => {
    expect(rulesLeftOut([aRule('a', created, more), aRule('b', created)], 'a')).toEqual([]);
  });

  it('leave aside the time rules on another status, which no ticket of this one reaches', () => {
    const below = [aRule('any', time()), aRule('category', time('SOLVED')), aRule('same', time('SOLVED', 's1')), aRule('other-status', time('SOLVED', 's2')), aRule('other-category', time('ON_HOLD'))];
    const leftOutBy = (trigger: AutomationTrigger): string[] => ids(rulesLeftOut([aRule('stop', trigger, stops), ...below], 'stop'));
    expect(leftOutBy(time('SOLVED', 's1'))).toEqual(['any', 'category', 'same']);
    expect(leftOutBy(time('SOLVED'))).toEqual(['any', 'category', 'same', 'other-status']);
    expect(leftOutBy(time())).toEqual(['any', 'category', 'same', 'other-status', 'other-category']);
  });
});
