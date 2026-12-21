import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { REPAIR_QUEUE_ORDER_TASK } from '../../../application/repair-escalation-queue-order.js';
import { RepairEscalationQueueOrderTaskHandler } from '../repair-escalation-queue-order.task-handler.js';

const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 't-1', type: REPAIR_QUEUE_ORDER_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });

describe('RepairEscalationQueueOrderTaskHandler', () => {
  it('runs the repair until the instant of its payload', async () => {
    const seen: Date[] = [];
    const handler = new RepairEscalationQueueOrderTaskHandler({
      execute: (until: Date) => {
        seen.push(until);
        return Promise.resolve(TaskOutcome.completed());
      },
    });
    expect(handler.type).toBe('escalations.repair-queue-order');
    expect(await handler.handle(runOf({ until: '2026-12-22T10:00:00.000Z' }))).toEqual({ kind: 'COMPLETED' });
    expect(seen).toEqual([new Date('2026-12-22T10:00:00.000Z')]);
  });

  it.each([
    ['no payload', {}],
    ['an instant that is not one', { until: 'tomorrow' }],
    ['a number', { until: 1 }],
    ['another field', { until: '2026-12-22T10:00:00.000Z', extra: true }],
  ])('fails for good on a payload it never schedules: %s', async (_, payload) => {
    const handler = new RepairEscalationQueueOrderTaskHandler({ execute: () => Promise.resolve(TaskOutcome.completed()) });
    await expect(handler.handle(runOf(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
