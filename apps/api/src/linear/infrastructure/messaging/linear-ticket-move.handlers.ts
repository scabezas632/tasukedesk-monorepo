import { ticketingEventSchemas } from '@tasuke/contracts';
import { z } from 'zod';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { EventEnvelope } from '../../../shared/application/event-envelope.js';
import type { EventHandler } from '../../../shared/application/event-handler.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Scheduler } from '../../../shared/application/scheduler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DetachLinearIssue, PostLinearMoveNotice } from '../../application/end-linear-issue-sync.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { LINEAR_ISSUE_RETRY, rateLimitPause } from './linear-ticket-issue.handlers.js';

/** The task that leaves the last comment on the issue of a ticket moved to another product (ADR-0124 §8): through the scheduler, so Linear being down never loses it. */
export const POST_LINEAR_MOVE_NOTICE_TASK = 'linear.post-move-notice';
const TICKET_MOVED = 'ticketing.ticket-moved-to-product';

export interface LinearTicketMovedHandlerDeps {
  readonly scheduler: Scheduler;
  readonly detach: Pick<DetachLinearIssue, 'execute'>;
}

/**
 * ADR-0124 §8: a ticket moved to another product (ADR-0095). The move discards the ticket and opens a NEW one in the destination, which records
 * `ticketing.ticket-opened` and gets its issue from the consumer of that event when its product is linked, exactly as any new ticket: this consumer never
 * creates one, so there is never a second. It ends the sync of the ticket that moved (`fromTicketId`) and, when its issue exists in Linear, schedules the
 * issue's last comment, both inside this consumer's inbox transaction, so a redelivered event does nothing more (and the dedupe key keeps one comment). A
 * conflict is thrown, for the dispatcher to deliver the event again. It reads ids only.
 */
export class LinearTicketMovedHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'linear-ticket-moves';
  readonly eventTypes = [TICKET_MOVED];

  constructor(private readonly deps: LinearTicketMovedHandlerDeps) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = ticketingEventSchemas[TICKET_MOVED].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${TICKET_MOVED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const ticketId = parsed.data.fromTicketId;
    const detached = await this.deps.detach.execute({
      actor: { type: 'SYSTEM', tenantId: event.tenantId, reason: 'linear-ticket-moved' },
      ticketId,
      correlationId: event.correlationId,
      causationId: event.id,
    });
    if (detached.isErr()) throw detached.unwrapErr();
    const outcome = detached.unwrap();
    if (outcome.kind !== 'DETACHED' || !outcome.farewell) return;
    await this.deps.scheduler.schedule({ type: POST_LINEAR_MOVE_NOTICE_TASK, payload: { ticketId }, runAt: event.occurredAt, dedupeKey: `linear-move-notice:${ticketId}` });
  }
}

/** The moved ticket's id only: the comment is fixed words, and the issue is read from its detached link when the task runs. */
const payloadSchema = z.strictObject({ ticketId: z.uuid() });

/** As the issue's own task: six tries in about an hour and a half; a wait Linear asks for (429) spends no attempt. */
export const LINEAR_MOVE_NOTICE_RETRY: RetryPolicy = LINEAR_ISSUE_RETRY;

/** The failures after which there is nothing to post to, done for good: the organization's connection is gone, revoked or its OAuth client refused. */
const PERMANENT_FAILURES = [LinearNotConnectedError, LinearConnectionRevokedError, LinearClientRejectedError] as const;
const isPermanent = (error: unknown): boolean => PERMANENT_FAILURES.some((kind) => error instanceof kind);

export interface LinearMoveNoticeTaskHandlerDeps {
  readonly notice: Pick<PostLinearMoveNotice, 'execute'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * The scheduler's handler of `linear.post-move-notice` (ADR-0124 §8): `PostLinearMoveNotice` in the task's organization. Posted, or nothing to post (a closed
 * reason): done, logged. Linear unavailable or an answer it did not mean: retried (the derived id makes a retry find the comment); a rate limit pauses as the
 * issue's task does. Only the `PERMANENT_FAILURES` are done for good; any other failure is retried and logged. Logs carry ids and closed sets only.
 */
export class LinearMoveNoticeTaskHandler implements ScheduledTaskHandler {
  readonly type = POST_LINEAR_MOVE_NOTICE_TASK;
  readonly retry = LINEAR_MOVE_NOTICE_RETRY;

  constructor(private readonly deps: LinearMoveNoticeTaskHandlerDeps) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const parsed = payloadSchema.safeParse(run.payload);
    if (!parsed.success) throw new PermanentHandlerError('A Linear move notice task with an invalid payload', 'INVALID_PAYLOAD'); // never echoes it
    const { ticketId } = parsed.data;
    const posted = await this.deps.notice.execute({ tenantId: run.tenantId, ticketId });
    if (posted.isOk()) {
      const outcome = posted.unwrap();
      if (outcome.kind === 'POSTED') this.deps.logger.info('linear_move_notice_posted', { ticketId });
      else this.deps.logger.info('linear_move_notice_skipped', { ticketId, reason: outcome.reason });
      return TaskOutcome.completed();
    }
    const error = posted.unwrapErr();
    if (error instanceof LinearUnavailableError) {
      if (!error.rateLimited) return TaskOutcome.retry(error.retryAt);
      const pause = rateLimitPause(error, run, this.deps.clock.now());
      if (pause !== undefined) return pause;
      this.deps.logger.warn('linear_move_notice_rate_limited_too_long', { ticketId, attempt: run.attempt });
      return TaskOutcome.retry(error.retryAt);
    }
    if (error instanceof LinearUnexpectedResponseError) return TaskOutcome.retry();
    if (isPermanent(error)) {
      this.deps.logger.info('linear_move_notice_skipped', { ticketId, code: error.code });
      return TaskOutcome.completed();
    }
    this.deps.logger.warn('linear_move_notice_failed', { ticketId, code: error.code, attempt: run.attempt });
    return TaskOutcome.retry();
  }
}
