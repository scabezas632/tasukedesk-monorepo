import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { assertRetryPolicy, decideRetry } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { FORGET_AFFECTED_TASK } from '../../../application/affected-customers.js';
import type { ForgetAffected } from '../../../application/affected-customers.js';
import { ForgetAffectedTaskHandler } from '../forget-affected.task-handler.js';

const [TASK, BULLETIN, STALE] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000b1', '019a0000-0000-7000-8000-0000000000b2'];

describe('ForgetAffectedTaskHandler (bulletins.forget-affected, ADR-0173 §10)', () => {
  const asked: string[] = [];
  const forget = ({ bulletinId }: { readonly bulletinId: string }): Promise<Result<void, ConcurrencyError>> => {
    asked.push(bulletinId);
    return Promise.resolve(bulletinId === STALE ? Err(new ConcurrencyError('Bulletin', bulletinId)) : Ok(undefined));
  };
  const handler = new ForgetAffectedTaskHandler({ execute: forget } as ForgetAffected);
  const run = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: TASK, type: FORGET_AFFECTED_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2027-03-26T12:00:00.000Z') });

  it('forgets those of the bulletin of the task, and runs again when somebody changed it meanwhile', async () => {
    expect(await handler.handle(run({ bulletinId: BULLETIN }))).toEqual({ kind: 'COMPLETED' });
    expect(await handler.handle(run({ bulletinId: STALE }))).toEqual({ kind: 'RETRY' });
    expect(asked).toEqual([BULLETIN, STALE]);
  });

  it('goes on trying for more than a day: what it does not erase would stay for good', () => {
    assertRetryPolicy(handler.retry);
    let [now, attempts] = [new Date(0), 1];
    for (let next = decideRetry(handler.retry, attempts, now); next.kind === 'RETRY'; next = decideRetry(handler.retry, attempts, now)) [now, attempts] = [next.runAt, attempts + 1];
    expect(now.getTime()).toBeGreaterThan(24 * 3_600_000);
  });

  it.each([
    ['no bulletin', {}],
    ['a bulletin that is no id', { bulletinId: 'x' }],
    ['something else', { bulletinId: BULLETIN, title: 'x' }],
  ])('fails for good a payload with %s', async (_, payload) => {
    await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
