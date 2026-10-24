import { describe } from 'vitest';
import { InMemoryAutomationRuleOrderRepository, InMemoryAutomationRuleRepository } from '../../../../../test/fakes/in-memory-automation-rule.repository.js';
import { automationRuleRepositoryContract } from './automation-rule.repository.contract.js';

describe('InMemoryAutomationRuleRepository and InMemoryAutomationRuleOrderRepository', () => {
  automationRuleRepositoryContract(() => {
    const rules = new InMemoryAutomationRuleRepository();
    const orders = new InMemoryAutomationRuleOrderRepository();
    const events = () => Promise.resolve([...rules.outbox, ...orders.outbox].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()).map(({ type, payload }) => ({ type, payload })));
    return Promise.resolve({ rules, orders, reset: () => Promise.resolve(), events });
  });
});
