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
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { PostLinearComment } from '../../application/post-linear-comment.js';
import type { LinearCommentVisibility } from '../../domain/linear-comment-link.js';
import type { LinearConnectionRepository } from '../../domain/linear-connection.repository.js';
import type { LinearProductLinkRepository } from '../../domain/linear-product-link.repository.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { rateLimitPause } from './linear-ticket-issue.handlers.js';

/** The task that posts one message of a ticket as a comment of its Linear issue (ADR-0124 §4): through the scheduler, so Linear being down never loses it. */
export const POST_LINEAR_COMMENT_TASK = 'linear.post-ticket-comment';

/**
 * The events of a new message, and the kind each one is. A reply counts once delivered (golden rule 4): `ticketing.reply-delivered`, never
 * `ticketing.reply-scheduled` (its undo window may still undo it). Escalation dialogue has events of its own and never reaches Linear.
 */
const MESSAGE_EVENTS = {
  'ticketing.customer-message-added': 'PUBLIC',
  'ticketing.reply-delivered': 'PUBLIC',
  'ticketing.internal-note-added': 'INTERNAL',
} as const satisfies Record<string, LinearCommentVisibility>;
type MessageEvent = keyof typeof MESSAGE_EVENTS;
const isMessageEvent = (type: string): type is MessageEvent => Object.hasOwn(MESSAGE_EVENTS, type);

export interface LinearMessageEventsHandlerDeps {
  readonly scheduler: Scheduler;
  readonly links: Pick<LinearProductLinkRepository, 'findByProduct'>;
  readonly connections: Pick<LinearConnectionRepository, 'find'>;
}

/**
 * ADR-0124 §4: a new message of a ticket of a linked product becomes a comment of its issue. It schedules one task per message inside this consumer's inbox
 * transaction (a redelivered event schedules nothing more, and the dedupe key keeps one per message), only while the product has a link of the workspace
 * connected now (CONNECTED) whose switch for that kind is on. Whether the ticket has an issue is not asked here: the ticket-opened consumer runs apart from
 * this one and may not have scheduled the issue's task yet, so the task waits for the issue (bounded) instead of the message being dropped. The tasks of one
 * ticket post in the order their events were recorded (`sequence`, by the time-ordered event id). It reads ids only; the task reads the message, and every
 * condition again, when it runs.
 */
export class LinearMessageEventsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'linear-comments';
  readonly eventTypes = Object.keys(MESSAGE_EVENTS) as MessageEvent[];

  constructor(private readonly deps: LinearMessageEventsHandlerDeps) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!isMessageEvent(event.type)) throw new PermanentHandlerError(`${event.type} is not an event a Linear comment follows`, 'UNSUPPORTED_EVENT');
    const parsed = (ticketingEventSchemas[event.type] as z.ZodType<{ ticketId: string; productId: string | null; messageId: string }>).safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const { ticketId, productId, messageId } = parsed.data;
    const visibility = MESSAGE_EVENTS[event.type];
    if (productId === null) return;
    const link = await this.deps.links.findByProduct(productId);
    if (link.isNone()) return;
    const { settings } = link.unwrap();
    if (!(visibility === 'PUBLIC' ? settings.content.publicMessages : settings.content.internalNotes)) return;
    const connection = await this.deps.connections.find();
    if (connection.isNone()) return;
    const { status, workspace } = connection.unwrap();
    if (status !== 'CONNECTED' || workspace.id !== settings.workspaceId) return;
    await this.deps.scheduler.schedule({
      type: POST_LINEAR_COMMENT_TASK,
      payload: { ticketId, messageId, visibility },
      runAt: event.occurredAt,
      dedupeKey: `linear-comment:${messageId}`,
      sequence: { key: `linear-comments:${ticketId}`, position: event.id },
    });
  }
}

/** Ids and the kind only: the comment is composed from what the message holds when the task runs (golden rule 7: no text in a task). */
const payloadSchema = z.strictObject({ ticketId: z.uuid(), messageId: z.uuid(), visibility: z.enum(['PUBLIC', 'INTERNAL']) });

/** Linear that does not answer is tried eight times in about six and a half hours; a wait Linear asks for (429), or a wait for the issue, spends no attempt. */
export const LINEAR_COMMENT_RETRY: RetryPolicy = { maxAttempts: 8, delaysMs: [30_000, 120_000, 600_000, 1_800_000, 3_600_000, 7_200_000, 10_800_000] };
/**
 * The failures after which there is nothing to post to, done for good: the organization's connection is gone, revoked or its OAuth client refused. Any other
 * failure, a new one too, is retried: a comment is never dropped because nobody listed its error.
 */
/**
 * How long a comment waits for an issue on its way (pending, or its task still to run), from its first wait: longer than the issue's task can take, six tries
 * in about an hour and three quarters, each of which may follow a run of rate-limit pauses of up to two hours (about fourteen hours in all).
 */
export const LINEAR_COMMENT_ISSUE_WAIT_MAX_MS = 24 * 60 * 60_000;
/**
 * How long a comment waits for an issue nothing has asked for yet, from its first wait: the ticket-opened consumer may be behind this one (dispatch lag, a
 * redelivery). Past it the ticket has no issue (it opened before its product was linked, say) and the message is done for good.
 */
export const LINEAR_COMMENT_UNSEEN_ISSUE_WAIT_MAX_MS = 60 * 60_000;
const ISSUE_WAIT_FIRST_MS = 30_000;
const ISSUE_WAIT_LONGEST_MS = 15 * 60_000;

/**
 * A wait for the ticket's issue as a task's outcome: a pause that spends no attempt (the scheduler's `DEFERRED`), as long as the wait so far (sooner at first,
 * then every 15 minutes at most); `undefined` once the bound of that kind of wait is reached. The wait is measured from `since`, when the issue was due from
 * (the use case reads it from the issue or the ticket), never from the task's deferral streak, which a run of rate-limit pauses may have started earlier.
 */
function issueWait(issue: 'ON_ITS_WAY' | 'NOT_SEEN', since: Date, now: Date): TaskOutcome | undefined {
  const waited = Math.max(0, now.getTime() - since.getTime());
  if (waited >= (issue === 'ON_ITS_WAY' ? LINEAR_COMMENT_ISSUE_WAIT_MAX_MS : LINEAR_COMMENT_UNSEEN_ISSUE_WAIT_MAX_MS)) return undefined;
  return TaskOutcome.deferred(new Date(now.getTime() + Math.min(Math.max(waited, ISSUE_WAIT_FIRST_MS), ISSUE_WAIT_LONGEST_MS)));
}

const PERMANENT_FAILURES = [LinearNotConnectedError, LinearConnectionRevokedError, LinearClientRejectedError] as const;
const isPermanent = (error: unknown): boolean => PERMANENT_FAILURES.some((kind) => error instanceof kind);

export interface LinearCommentTaskHandlerDeps {
  readonly post: Pick<PostLinearComment, 'execute'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * The scheduler's handler of `linear.post-ticket-comment` (ADR-0124 §4): `PostLinearComment` as the SYSTEM of the task's organization. Posted or nothing to
 * post (a closed reason, logged) is done; an issue not created yet is waited for without spending an attempt, up to its bound (then done, logged); Linear
 * unavailable, an answer it did not mean or a lost race is retried (the reservation makes a retry find the comment an earlier run posted); a rate limit pauses
 * as the issue's task does. The wait for the issue is bounded from when the issue was due, apart from the rate-limit pauses, so neither eats the other's
 * bound (a rate limit right after a wait for the issue still shares that streak's `deferredSince`, and may spend an attempt sooner). Logs carry ids and
 * closed sets only.
 */
export class LinearCommentTaskHandler implements ScheduledTaskHandler {
  readonly type = POST_LINEAR_COMMENT_TASK;
  readonly retry = LINEAR_COMMENT_RETRY;

  constructor(private readonly deps: LinearCommentTaskHandlerDeps) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const parsed = payloadSchema.safeParse(run.payload);
    if (!parsed.success) throw new PermanentHandlerError('A Linear comment task with an invalid payload', 'INVALID_PAYLOAD'); // never echoes it
    const { ticketId, messageId, visibility } = parsed.data;
    const posted = await this.deps.post.execute({ actor: { type: 'SYSTEM', tenantId: run.tenantId, reason: 'linear-comment' }, ticketId, messageId, visibility });
    if (posted.isOk()) {
      const outcome = posted.unwrap();
      if (outcome.kind === 'WAITING_FOR_ISSUE') {
        const wait = issueWait(outcome.issue, outcome.since, this.deps.clock.now());
        if (wait !== undefined) return wait;
        this.deps.logger.warn('linear_comment_issue_wait_over', { ticketId, messageId, issue: outcome.issue });
        return TaskOutcome.completed();
      }
      if (outcome.kind === 'SKIPPED') this.deps.logger.info('linear_comment_skipped', { ticketId, messageId, reason: outcome.reason });
      return TaskOutcome.completed();
    }
    const error = posted.unwrapErr();
    if (error instanceof LinearUnavailableError) {
      if (!error.rateLimited) return TaskOutcome.retry(error.retryAt);
      const pause = rateLimitPause(error, run, this.deps.clock.now());
      if (pause !== undefined) return pause;
      this.deps.logger.warn('linear_comment_rate_limited_too_long', { ticketId, messageId, attempt: run.attempt });
      return TaskOutcome.retry(error.retryAt);
    }
    if (error instanceof LinearUnexpectedResponseError || error instanceof ConcurrencyError) return TaskOutcome.retry();
    if (isPermanent(error)) {
      this.deps.logger.info('linear_comment_skipped', { ticketId, messageId, code: error.code });
      return TaskOutcome.completed();
    }
    this.deps.logger.warn('linear_comment_failed', { ticketId, messageId, code: error.code, attempt: run.attempt });
    return TaskOutcome.retry();
  }
}
