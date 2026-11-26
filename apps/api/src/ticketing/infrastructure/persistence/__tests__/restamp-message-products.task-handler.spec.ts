import { describe, expect, it } from 'vitest';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { RESTAMP_MESSAGE_PRODUCTS_TASK } from '../../../application/restamp-message-products.js';
import { RestampMessageProductsTaskHandler } from '../restamp-message-products.task-handler.js';

const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 't-1', type: RESTAMP_MESSAGE_PRODUCTS_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date() });

describe('RestampMessageProductsTaskHandler', () => {
  it('runs the stamping until the instant of its payload', async () => {
    const seen: Date[] = [];
    const handler = new RestampMessageProductsTaskHandler({
      execute: (until: Date) => {
        seen.push(until);
        return Promise.resolve(TaskOutcome.completed());
      },
    });
    expect(handler.type).toBe('ticketing.restamp-message-products');
    expect(await handler.handle(runOf({ until: '2026-11-27T10:00:00.000Z' }))).toEqual({ kind: 'COMPLETED' });
    expect(seen).toEqual([new Date('2026-11-27T10:00:00.000Z')]);
  });

  it.each([
    ['no payload', {}],
    ['an instant that is not one', { until: 'tomorrow' }],
    ['a number', { until: 1 }],
    ['another field', { until: '2026-11-27T10:00:00.000Z', extra: true }],
  ])('fails for good on a payload it never schedules: %s', async (_, payload) => {
    const handler = new RestampMessageProductsTaskHandler({ execute: () => Promise.resolve(TaskOutcome.completed()) });
    await expect(handler.handle(runOf(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
