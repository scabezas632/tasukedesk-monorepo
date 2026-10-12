import type { ScheduleTask } from '../../shared/application/scheduler.js';

/** The recurring task that reads one mailbox (ADR-0048 §2). Its payload is the mailbox id: nothing else. */
export const POLL_MAILBOX_TASK = 'email.poll-mailbox';

/** One poller per mailbox pending or running at a time (`Scheduler` dedupe key). */
export const pollKeyOf = (mailboxId: string): string => `${POLL_MAILBOX_TASK}:${mailboxId}`;

export const pollTaskOf = (mailboxId: string, runAt: Date): ScheduleTask => ({ type: POLL_MAILBOX_TASK, payload: { mailboxId }, runAt, dedupeKey: pollKeyOf(mailboxId) });
