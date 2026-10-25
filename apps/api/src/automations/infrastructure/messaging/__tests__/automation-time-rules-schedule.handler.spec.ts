import { describe, expect, it } from 'vitest';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { timeRulesTaskOf } from '../../../application/run-time-rules.js';
import { AutomationTimeRulesScheduleHandler } from '../automation-time-rules-schedule.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const RULE = '00000000-0000-7000-8000-0000000000b1';
const AT = new Date('2026-10-25T12:00:00.000Z');

const envelope = (type: string, productId: string | null = PRODUCT): EventEnvelope => ({
  id: '00000000-0000-7000-8000-0000000000a9',
  type,
  schemaVersion: 1,
  occurredAt: AT,
  aggregateType: 'AutomationRule',
  aggregateId: RULE,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId,
  actor: { type: 'AGENT', id: '00000000-0000-7000-8000-0000000000e9' },
  correlationId: 'c',
  causationId: 'c',
  payload: { ruleId: RULE, productId },
});

describe('AutomationTimeRulesScheduleHandler (ADR-0085 §4: a product with rules by time gets its hourly check)', () => {
  it.each(['automations.rule-created', 'automations.rule-updated', 'automations.rule-enabled'])('schedules the check of the product on %s, once while one is pending', async (type) => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    const handler = new AutomationTimeRulesScheduleHandler(scheduler);
    expect(handler.eventTypes).toContain(type);
    await handler.handle(envelope(type));
    await handler.handle(envelope(type));
    expect(scheduler.tasks.map(({ type: taskType, payload, runAt, dedupeKey }) => ({ type: taskType, payload, runAt, dedupeKey }))).toEqual([timeRulesTaskOf(PRODUCT, AT)]);
  });

  it('reacts to nothing else: a disabled or deleted rule leaves the check to end by itself', () => {
    const handler = new AutomationTimeRulesScheduleHandler(new InMemoryScheduler(new FakeIdGenerator()));
    expect(handler.eventTypes).not.toContain('automations.rule-disabled');
    expect(handler.eventTypes).not.toContain('automations.rule-deleted');
    expect(handler.consumer).toBe('automations-time-rules-schedule');
  });
});
