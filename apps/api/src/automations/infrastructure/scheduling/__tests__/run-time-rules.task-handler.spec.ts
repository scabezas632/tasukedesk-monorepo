import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { RUN_TIME_RULES_TASK } from '../../../application/run-time-rules.js';
import type { RunTimeRulesCommand, RunTimeRulesOutcome } from '../../../application/run-time-rules.js';
import { RunTimeRulesTaskHandler } from '../run-time-rules.task-handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const NEXT = new Date('2026-10-25T13:00:00.000Z');

const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: '00000000-0000-7000-8000-0000000000f1', type: RUN_TIME_RULES_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2026-10-25T12:00:00.000Z') });

const handlerAnswering = (outcome: RunTimeRulesOutcome) => {
  const calls: RunTimeRulesCommand[] = [];
  const handler = new RunTimeRulesTaskHandler({ execute: (command) => Promise.resolve(void calls.push(command)).then(() => outcome) });
  return { handler, calls };
};

describe('RunTimeRulesTaskHandler (ADR-0085 §4: the hourly check of a product\'s rules by time)', () => {
  it('checks the rules of the task\'s product in its organization, and runs again when the check says so', async () => {
    const { handler, calls } = handlerAnswering({ nextRunAt: NEXT });
    expect(handler.type).toBe(RUN_TIME_RULES_TASK);
    expect(await handler.handle(runOf({ productId: PRODUCT.toUpperCase() }))).toEqual({ kind: 'RESCHEDULED', runAt: NEXT });
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID, productId: PRODUCT }]);
  });

  it('ends once the product has no enabled rule by time', async () => {
    const { handler } = handlerAnswering({ nextRunAt: null });
    expect(await handler.handle(runOf({ productId: PRODUCT }))).toEqual({ kind: 'COMPLETED' });
  });

  it.each([[{}], [{ productId: 'IBU' }], [{ productId: PRODUCT, extra: true }]])('fails for good a task this code never schedules: %j', async (payload) => {
    const { handler, calls } = handlerAnswering({ nextRunAt: NEXT });
    await expect(handler.handle(runOf(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(calls).toEqual([]);
  });
});
