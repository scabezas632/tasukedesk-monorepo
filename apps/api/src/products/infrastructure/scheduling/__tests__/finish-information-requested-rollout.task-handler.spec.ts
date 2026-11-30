import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { FINISH_INFORMATION_REQUESTED_ROLLOUT_TASK } from '../../../application/finish-information-requested-rollout.js';
import { FinishInformationRequestedRolloutTaskHandler } from '../finish-information-requested-rollout.task-handler.js';

const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: '00000000-0000-7000-8000-0000000000f1', type: FINISH_INFORMATION_REQUESTED_ROLLOUT_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2026-11-30T13:00:00.000Z') });

describe('FinishInformationRequestedRolloutTaskHandler (ADR-0125 §5: the post-rollout step of the INFORMATION_REQUESTED status)', () => {
  it('finishes the rollout in the organization of the task, once', async () => {
    let runs = 0;
    const handler = new FinishInformationRequestedRolloutTaskHandler({ execute: () => Promise.resolve({ added: ++runs }) });
    expect(handler.type).toBe('products.finish-information-requested-rollout');
    expect(await handler.handle(runOf({}))).toEqual({ kind: 'COMPLETED' });
    expect(runs).toBe(1);
  });

  it('fails for good a task this code never schedules: a payload that is not empty', async () => {
    let runs = 0;
    const handler = new FinishInformationRequestedRolloutTaskHandler({ execute: () => Promise.resolve({ added: ++runs }) });
    await expect(handler.handle(runOf({ productId: 'x' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(runs).toBe(0);
  });
});
