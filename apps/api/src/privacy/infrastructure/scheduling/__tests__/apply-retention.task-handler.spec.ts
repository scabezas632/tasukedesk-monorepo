import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { APPLY_RETENTION_TASK } from '../../../application/retention-applying.js';
import type { RetentionRun } from '../../../application/retention-applying.js';
import { ApplyRetentionTaskHandler } from '../apply-retention.task-handler.js';

const [TASK, ONE, TWO] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-000000000101', '019a0000-0000-7000-8000-000000000102'];
const NOW = new Date('2027-03-10T15:00:00.000Z');
const TOMORROW = new Date('2027-03-11T15:00:00.000Z');

describe('ApplyRetentionTaskHandler (privacy.apply-retention, ADR-0191 §6)', () => {
  let asked: unknown[];
  let answer: () => Promise<RetentionRun>;
  let logger: FakeAppLogger;
  let handler: ApplyRetentionTaskHandler;

  beforeEach(() => {
    asked = [];
    answer = () => Promise.resolve({ begun: [TWO], runAt: NOW });
    logger = new FakeAppLogger();
    handler = new ApplyRetentionTaskHandler({ execute: (command) => (asked.push(command), answer()) }, new FakeClock(NOW), logger);
  });
  const run = (payload: Record<string, unknown>, attempt = 1): ScheduledTaskRun => ({ id: TASK, type: APPLY_RETENTION_TASK, tenantId: TEST_TENANT_ID, payload, attempt, runAt: NOW });

  it('goes on with what the run before left begun, and hands the next one what it leaves', async () => {
    expect(await handler.handle(run({}))).toEqual({ kind: 'RESCHEDULED', runAt: NOW, payload: { tickets: [TWO] } });
    await handler.handle(run({ tickets: [ONE, 'not an id', 7] }));
    await handler.handle(run({ tickets: ONE }));
    expect(asked).toEqual([[], [ONE], []].map((begun) => ({ tenantId: TEST_TENANT_ID, begun })));
  });

  it('comes back the next day even when its last attempt fails: nobody else would start it again', async () => {
    answer = () => Promise.reject(new TypeError('no answer'));
    await expect(handler.handle(run({ tickets: [ONE] }, handler.retry.maxAttempts - 1))).rejects.toThrow(TypeError);
    expect(await handler.handle(run({ tickets: [ONE] }, handler.retry.maxAttempts))).toEqual({ kind: 'RESCHEDULED', runAt: TOMORROW });
    expect(logger.errors).toEqual([{ event: 'retention_run_failed', fields: { reason: 'TypeError' } }]);
  });
});
