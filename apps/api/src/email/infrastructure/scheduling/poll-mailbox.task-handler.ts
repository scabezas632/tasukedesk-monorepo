import type { AppLogger } from '../../../shared/application/app-logger.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { PollMailbox } from '../../application/poll-mailbox.js';
import { POLL_MAILBOX_TASK } from '../../application/poll-task.js';

/** How long the poller waits after a fault of its own run (the store, a bug): it never dies of one. */
const FAULT_WAIT_MS = 60_000;

/**
 * The scheduler's handler of `email.poll-mailbox` (ADR-0006, ADR-0048 §2): a recurring task per mailbox. Its run answers when to read again (RESCHEDULED), to
 * pause without spending an attempt (DEFERRED: a disconnected mailbox, an unavailable provider) or to stop (the mailbox is gone). A fault of a run is logged
 * and the task waits a minute: a poller that failed four times would never read the mailbox again.
 */
export class PollMailboxTaskHandler implements ScheduledTaskHandler {
  readonly type = POLL_MAILBOX_TASK;

  constructor(
    private readonly poll: Pick<PollMailbox, 'execute'>,
    private readonly clock: Clock,
    private readonly logger: AppLogger,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const keys = Object.keys(run.payload);
    const mailboxId = typeof run.payload['mailboxId'] === 'string' ? canonicalUuid(run.payload['mailboxId']) : undefined;
    if (keys.length !== 1 || mailboxId === undefined) throw new PermanentHandlerError('A mailbox poll task without a mailbox id', 'INVALID_PAYLOAD');
    try {
      const outcome = await this.poll.execute({ tenantId: run.tenantId, mailboxId });
      if (outcome.kind === 'NEXT') return TaskOutcome.rescheduled(outcome.at);
      if (outcome.kind === 'PAUSED') return TaskOutcome.deferred(outcome.until);
      return TaskOutcome.completed();
    } catch (error) {
      this.logger.error('mailbox_poll_failed', { mailboxId, fault: error instanceof Error ? error.name : 'unknown' });
      return TaskOutcome.deferred(new Date(this.clock.now().getTime() + FAULT_WAIT_MS));
    }
  }
}
