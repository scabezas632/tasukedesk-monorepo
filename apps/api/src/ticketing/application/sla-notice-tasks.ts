import type { Scheduler, ScheduleTask } from '../../shared/application/scheduler.js';
import type { ClockCalendar } from '../domain/sla-clock.js';
import { SLA_NOTICES, slaNoticeInstantOf } from '../domain/ticket-sla.js';
import type { SlaNotice, TicketSlaSnapshot } from '../domain/ticket-sla.js';

/** ADR-0058 §5: the scheduler task that tells a ticket one of its notices may be due (`NoteSlaNotice`). */
export const SLA_NOTICE_TASK = 'ticketing.sla-notice';

/** One pending task per ticket, clock and kind: the dedupe key of the scheduler. */
export const slaNoticeTaskKeyOf = (ticketId: string, notice: SlaNotice): string => `${SLA_NOTICE_TASK}:${ticketId}:${notice.clock}:${notice.kind}`;

/** The task of a notice due at `runAt`: ids and the two closed sets only (golden rule 7). */
export const slaNoticeTaskOf = (ticketId: string, notice: SlaNotice, runAt: Date): ScheduleTask => ({
  type: SLA_NOTICE_TASK,
  payload: { ticketId, clock: notice.clock, kind: notice.kind },
  runAt,
  dedupeKey: slaNoticeTaskKeyOf(ticketId, notice),
});

/**
 * Keeps the at-risk and breach tasks of a ticket in line with its clocks (ADR-0058 §5), in the unit of work of the change that moved them, so a task commits
 * or rolls back with it. When the clocks changed, every notice is cancelled and the ones a running clock still owes are scheduled again at their instant
 * (`slaNoticeInstantOf`): a pause, a met or stopped clock and a notice already handled leave none; a resume, a priority change or a new calendar move them.
 * When the clocks did not change, it touches nothing. A task that was already running cannot be cancelled: when it runs, the ticket checks it again and
 * the handler runs it once more at the right instant (`NOT_DUE`) or drops it.
 */
export class SlaNoticeTasks {
  constructor(private readonly scheduler: Scheduler) {}

  async follow(ticketId: string, before: TicketSlaSnapshot | null, after: TicketSlaSnapshot | null, calendar: ClockCalendar): Promise<void> {
    if (after === null || sameClocks(before, after)) return;
    for (const notice of SLA_NOTICES) {
      await this.scheduler.cancelByKey(slaNoticeTaskKeyOf(ticketId, notice));
      const runAt = slaNoticeInstantOf(after, notice, calendar);
      if (runAt !== null) await this.scheduler.schedule(slaNoticeTaskOf(ticketId, notice, runAt));
    }
  }
}

/** Whether two snapshots of the clocks are the same (instants by value). */
function sameClocks(before: TicketSlaSnapshot | null, after: TicketSlaSnapshot): boolean {
  return before !== null && JSON.stringify(before) === JSON.stringify(after);
}
