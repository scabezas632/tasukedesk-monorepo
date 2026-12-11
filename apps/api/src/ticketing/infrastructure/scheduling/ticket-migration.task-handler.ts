import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { RunTicketMigration } from '../../application/run-ticket-migration.js';
import { TICKET_MIGRATION_TASK } from '../../application/ticket-migration-task.js';

/**
 * The scheduler's handler of `ticketing.migrate-tickets` (ADR-0142 §5): the pass named by its payload goes on, one run at a time (the dedupe key). A run that stops at
 * its page budget runs again at once, keeping the key; one that finished ends the task. A fault goes to the default retry policy: what was moved stays moved, and
 * the position the pass saved is where the next run resumes. A payload that is not exactly `{ migrationId }` is a task this code never schedules: it fails for good.
 */
export class TicketMigrationTaskHandler implements ScheduledTaskHandler {
  readonly type = TICKET_MIGRATION_TASK;

  constructor(
    private readonly migration: Pick<RunTicketMigration, 'execute'>,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const migrationId = typeof run.payload['migrationId'] === 'string' ? canonicalUuid(run.payload['migrationId']) : undefined;
    if (Object.keys(run.payload).length !== 1 || migrationId === undefined) throw new PermanentHandlerError('A ticket migration task without a pass id', 'INVALID_PAYLOAD');
    const { complete } = await this.migration.execute({ tenantId: run.tenantId, migrationId });
    return complete ? TaskOutcome.completed() : TaskOutcome.rescheduled(this.clock.now());
  }
}
