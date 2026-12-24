import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import type { RecomputeSlaDueInstants, RecomputeSlaDueInstantsResult } from '../../../application/recompute-sla-due-instants.js';
import { RecomputeSlaDueTaskHandler } from '../recompute-sla-due.task-handler.js';

const NOW = new Date('2026-10-15T12:00:00Z');
const run = { tenantId: TEST_TENANT_ID, payload: { productId: '00000000-0000-7000-8000-0000000000aa' } } as unknown as ScheduledTaskRun;
const handle = (result: RecomputeSlaDueInstantsResult) =>
  new RecomputeSlaDueTaskHandler({ execute: () => Promise.resolve(result) } as unknown as RecomputeSlaDueInstants, new FakeClock(NOW)).handle(run);

describe('RecomputeSlaDueTaskHandler', () => {
  it.each([
    ['completes a finished recompute', { rescheduled: 1, complete: true }, TaskOutcome.completed()],
    ['runs an unfinished one again at once', { rescheduled: 1, complete: false }, TaskOutcome.rescheduled(NOW)],
    ['runs again later the one waiting for a history (ADR-0168)', { rescheduled: 0, complete: false, retryAfterMs: 30_000 }, TaskOutcome.rescheduled(new Date('2026-10-15T12:00:30Z'))],
  ])('%s', async (_, result, expected) => {
    expect(await handle(result)).toEqual(expected);
  });
});
