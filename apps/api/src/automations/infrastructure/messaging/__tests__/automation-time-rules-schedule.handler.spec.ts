import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationRuleRepository } from '../../../../../test/fakes/in-memory-automation-rule.repository.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { timeRulesTaskOf } from '../../../application/run-time-rules.js';
import { AutomationRule } from '../../../domain/automation-rule.js';
import type { AutomationTrigger } from '../../../domain/automation-rule.js';
import { AutomationTimeRulesScheduleHandler } from '../automation-time-rules-schedule.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const AT = new Date('2026-10-25T12:00:00.000Z');
const BY_TIME: AutomationTrigger = { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: null };

const envelope = (type: string, ruleId: string): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000a9',
  type,
  schemaVersion: 1,
  occurredAt: AT,
  aggregateType: 'AutomationRule',
  aggregateId: ruleId,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000e9' },
  correlationId: 'c',
  causationId: 'c',
  payload: { ruleId, productId: PRODUCT },
});

describe('AutomationTimeRulesScheduleHandler (ADR-0085 §4: a product with rules by time gets its hourly check)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(AT), new FakeIdGenerator());
  let rules: InMemoryAutomationRuleRepository;
  let scheduler: InMemoryScheduler;
  let handler: AutomationTimeRulesScheduleHandler;

  const stored = async (enabled: boolean, trigger: AutomationTrigger = BY_TIME): Promise<string> => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled, name: 'R', trigger, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false }, ctx));
    expectOk(await rules.save(rule));
    return rule.id;
  };
  const scheduled = () => scheduler.tasks.map(({ type, payload, runAt, dedupeKey }) => ({ type, payload, runAt, dedupeKey }));

  beforeEach(() => {
    rules = new InMemoryAutomationRuleRepository();
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    handler = new AutomationTimeRulesScheduleHandler(scheduler, rules);
  });

  it.each(['automations.rule-created', 'automations.rule-updated', 'automations.rule-enabled'])('schedules the check of the product on %s of an enabled rule by time, once while one is pending', async (type) => {
    const ruleId = await stored(true);
    expect(handler.eventTypes).toContain(type);
    await handler.handle(envelope(type, ruleId));
    await handler.handle(envelope(type, ruleId));
    expect(scheduled()).toEqual([timeRulesTaskOf(PRODUCT, AT)]);
  });

  it('schedules nothing for a disabled rule, a rule by event or a rule deleted since', async () => {
    await handler.handle(envelope('automations.rule-created', await stored(false)));
    await handler.handle(envelope('automations.rule-updated', await stored(true, { type: 'EVENT', event: 'TICKET_CREATED' })));
    await handler.handle(envelope('automations.rule-enabled', '00000000-0000-7000-8000-0000000000f9'));
    expect(scheduled()).toEqual([]);
  });

  it('reacts to nothing else: a disabled or deleted rule leaves the check to end by itself', () => {
    expect(handler.eventTypes).not.toContain('automations.rule-disabled');
    expect(handler.eventTypes).not.toContain('automations.rule-deleted');
    expect(handler.consumer).toBe('automations-time-rules-schedule');
  });
});
