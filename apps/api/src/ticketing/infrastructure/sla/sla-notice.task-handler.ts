import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { NoteSlaNotice } from '../../application/note-sla-notice.js';
import { SLA_NOTICE_TASK } from '../../application/sla-notice-tasks.js';
import { SlaClockName, SlaNoticeKind } from '../../domain/ticket-sla.js';
import type { SlaNotice } from '../../domain/ticket-sla.js';

const isClock = (value: unknown): value is SlaClockName => Object.values<unknown>(SlaClockName).includes(value);
const isKind = (value: unknown): value is SlaNoticeKind => Object.values<unknown>(SlaNoticeKind).includes(value);

/**
 * The scheduler's handler of `ticketing.sla-notice` (ADR-0058 §5): it runs `NoteSlaNotice` for the ticket, clock and kind of the task, in the task's tenant.
 * A task that ran early (its clock moved while it was already running, so it could not be cancelled) runs again, as the same task, when the notice is due;
 * any other outcome completes it. A conflict that outlived the use case's attempts is thrown and retried with the default policy. A payload that is not
 * exactly `{ ticketId, clock, kind }` is a task this code never schedules: it fails for good, and is never echoed.
 */
export class SlaNoticeTaskHandler implements ScheduledTaskHandler {
  readonly type = SLA_NOTICE_TASK;

  constructor(private readonly note: NoteSlaNotice) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const { ticketId: rawId, clock, kind } = run.payload;
    const ticketId = typeof rawId === 'string' ? canonicalUuid(rawId) : undefined;
    if (Object.keys(run.payload).length !== 3 || ticketId === undefined || !isClock(clock) || !isKind(kind)) {
      throw new PermanentHandlerError('An SLA notice task without a ticket, a clock and a kind', 'INVALID_PAYLOAD');
    }
    const notice: SlaNotice = { clock, kind };
    const result = await this.note.execute({ tenantId: run.tenantId, ticketId, notice });
    return result.outcome === 'NOT_DUE' ? TaskOutcome.rescheduled(result.dueAt) : TaskOutcome.completed();
  }
}
