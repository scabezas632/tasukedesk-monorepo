import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { assertRetryPolicy, decideRetry } from '../../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskRun } from '../../../../shared/application/scheduled-task-handler.js';
import { PROCESS_MONITORING_SIGNAL_TASK } from '../../../application/process-monitoring-signal.js';
import type { ProcessMonitoringSignal } from '../../../application/process-monitoring-signal.js';
import { ProcessMonitoringSignalTaskHandler } from '../process-monitoring-signal.task-handler.js';

const [TASK, SIGNAL] = ['019a0000-0000-7000-8000-0000000000d1', '019a0000-0000-7000-8000-0000000000b1'];

describe('ProcessMonitoringSignalTaskHandler (bulletins.process-monitoring-signal, ADR-0173 §6)', () => {
  const asked: unknown[] = [];
  const handler = new ProcessMonitoringSignalTaskHandler({ execute: (command: unknown) => Promise.resolve(void asked.push(command)) } as unknown as ProcessMonitoringSignal);
  const run = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: TASK, type: PROCESS_MONITORING_SIGNAL_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date('2026-12-27T12:00:00.000Z') });

  it('does the work of the signal of the task, in its organization', async () => {
    expect(await handler.handle(run({ signalId: SIGNAL }))).toEqual({ kind: 'COMPLETED' });
    expect(asked).toEqual([{ tenantId: TEST_TENANT_ID, signalId: SIGNAL }]);
  });

  // The signals of an organization wait for each other: one that cannot be done must not hold back, for long, the alert of something else.
  it('gives a signal up after a minute and a half', () => {
    assertRetryPolicy(handler.retry);
    const waits: number[] = [];
    for (let attempts = 1; ; attempts += 1) {
      const next = decideRetry(handler.retry, attempts, new Date(0));
      if (next.kind === 'GIVE_UP') break;
      waits.push(next.runAt.getTime() / 1000);
    }
    expect(waits).toEqual([1, 5, 15, 60]);
  });

  it.each([
    ['no signal', {}],
    ['a signal that is no id', { signalId: 'x' }],
    ['something else', { signalId: SIGNAL, services: ['x'] }],
  ])('fails for good a payload with %s', async (_, payload) => {
    await expect(handler.handle(run(payload))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
