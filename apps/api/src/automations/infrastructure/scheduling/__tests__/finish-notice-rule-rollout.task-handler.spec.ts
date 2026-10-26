import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { FINISH_NOTICE_RULE_ROLLOUT_TASK } from '../../../application/finish-notice-rule-rollout.js';
import type { FinishNoticeRuleRolloutCommand } from '../../../application/finish-notice-rule-rollout.js';
import { FinishNoticeRuleRolloutTaskHandler } from '../finish-notice-rule-rollout.task-handler.js';

const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: '00000000-0000-7000-8000-0000000000f1', type: FINISH_NOTICE_RULE_ROLLOUT_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2026-10-25T13:00:00.000Z') });

describe('FinishNoticeRuleRolloutTaskHandler (ADR-0085 §9: the post-rollout step of the notice rules)', () => {
  it('finishes the rollout in the organization of the task, once', async () => {
    const calls: FinishNoticeRuleRolloutCommand[] = [];
    const handler = new FinishNoticeRuleRolloutTaskHandler({ execute: (command) => Promise.resolve(void calls.push(command)).then(() => ({ products: 1, activated: 1, failed: 0 })) });
    expect(handler.type).toBe('automations.finish-notice-rule-rollout');
    expect(await handler.handle(runOf({}))).toEqual({ kind: 'COMPLETED' });
    expect(calls).toEqual([{ tenantId: TEST_TENANT_ID }]);
  });

  it('fails for good a task this code never schedules: a payload that is not empty', async () => {
    const calls: FinishNoticeRuleRolloutCommand[] = [];
    const handler = new FinishNoticeRuleRolloutTaskHandler({ execute: (command) => Promise.resolve(void calls.push(command)).then(() => ({ products: 0, activated: 0, failed: 0 })) });
    await expect(handler.handle(runOf({ productId: 'x' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(calls).toEqual([]);
  });

  it('runs the step again, by the scheduler\'s policy, when a product of the organization failed: never completed silently', async () => {
    const handler = new FinishNoticeRuleRolloutTaskHandler({ execute: () => Promise.resolve({ products: 3, activated: 1, failed: 1 }) });
    expect(await handler.handle(runOf({}))).toEqual({ kind: 'RETRY' });
  });
});
