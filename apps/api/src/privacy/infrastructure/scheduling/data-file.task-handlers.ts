import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { DEFAULT_RETRY_POLICY, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { DataFileCommand, DeleteDataFile, PrepareDataFile } from '../../application/data-file-running.js';
import { DELETE_DATA_FILE_TASK, PREPARE_DATA_FILE_TASK } from '../../application/data-file-tasks.js';

/** Which file a task is of. A payload of any other shape is a task this code never schedules: it fails for good, and is never echoed. */
function commandOf({ tenantId, payload }: ScheduledTaskRun): DataFileCommand {
  const [requestId, fileId] = [payload['requestId'], payload['fileId']].map((id) => (typeof id === 'string' ? canonicalUuid(id) : undefined));
  if (Object.keys(payload).length !== 2 || requestId === undefined || fileId === undefined) throw new PermanentHandlerError('A task of a data file without its request and its id', 'INVALID_PAYLOAD');
  return { tenantId, requestId, fileId };
}

/** Writes the file of a request (ADR-0191 §3). One at a time in each runner: it reads every ticket of the person. */
export class PrepareDataFileTaskHandler implements ScheduledTaskHandler {
  readonly type = PREPARE_DATA_FILE_TASK;
  readonly retry = DEFAULT_RETRY_POLICY;
  readonly concurrency = 1;

  constructor(private readonly prepare: Pick<PrepareDataFile, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    await this.prepare.execute({ ...commandOf(run), attempt: run.attempt, lastAttempt: run.attempt >= this.retry.maxAttempts });
    return TaskOutcome.completed();
  }
}

/** Deletes one whose seven days are over, or that was replaced. */
export class DeleteDataFileTaskHandler implements ScheduledTaskHandler {
  readonly type = DELETE_DATA_FILE_TASK;
  readonly retry = DEFAULT_RETRY_POLICY;

  constructor(private readonly remove: Pick<DeleteDataFile, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    await this.remove.execute(commandOf(run));
    return TaskOutcome.completed();
  }
}
