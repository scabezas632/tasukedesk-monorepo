import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { PROCESS_MONITORING_SIGNAL_TASK } from '../../application/process-monitoring-signal.js';
import type { ProcessMonitoringSignal } from '../../application/process-monitoring-signal.js';

/**
 * The scheduler's handler of the work of a signal (ADR-0173 §6). It tries again soon and gives up soon, unlike the default: the signals that came after it wait for it. A payload of
 * any other shape is a task this code never schedules: it fails for good, and is never echoed.
 */
export class ProcessMonitoringSignalTaskHandler implements ScheduledTaskHandler {
  readonly type = PROCESS_MONITORING_SIGNAL_TASK;
  readonly retry: RetryPolicy = { maxAttempts: 5, delaysMs: [1_000, 5_000, 15_000, 60_000] };

  constructor(private readonly processSignal: ProcessMonitoringSignal) {}

  async handle({ tenantId, payload }: ScheduledTaskRun): Promise<TaskOutcome> {
    const signalId = typeof payload['signalId'] === 'string' ? canonicalUuid(payload['signalId']) : undefined;
    if (Object.keys(payload).length !== 1 || signalId === undefined) throw new PermanentHandlerError('A task to process a monitoring signal without its signal', 'INVALID_PAYLOAD');
    await this.processSignal.execute({ tenantId, signalId });
    return TaskOutcome.completed();
  }
}
