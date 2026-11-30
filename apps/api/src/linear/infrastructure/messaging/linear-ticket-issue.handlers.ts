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
import type { OpenLinearIssue } from '../../application/open-linear-issue.js';
import type { LinearConnectionRepository } from '../../domain/linear-connection.repository.js';
import type { LinearProductLinkRepository } from '../../domain/linear-product-link.repository.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearProductNotLinkedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';

/** The task that creates the Linear issue of one ticket (ADR-0124 §2): through the scheduler, so Linear being down or asking to wait never loses it. */
export const CREATE_LINEAR_ISSUE_TASK = 'linear.create-ticket-issue';
const TICKET_OPENED = 'ticketing.ticket-opened';
/** The dedupe key of the task that creates a ticket's issue: while it is held, the issue is on its way (a comment waits for it, ADR-0124 §4). */
export const linearIssueTaskKeyOf = (ticketId: string): string => `linear-ticket-issue:${ticketId}`;

export interface LinearTicketOpenedHandlerDeps {
  readonly scheduler: Scheduler;
  readonly links: Pick<LinearProductLinkRepository, 'findByProduct'>;
  readonly connections: Pick<LinearConnectionRepository, 'find'>;
}

/**
 * ADR-0124 §2: a ticket opened in a linked product gets its Linear issue. It reacts to `ticketing.ticket-opened` only: an imported ticket has its own event
 * (`ticketing.ticket-imported`, ADR-0078 §2) and creates no issue. It schedules the task inside this consumer's inbox transaction, so a redelivered event
 * schedules nothing more (and the dedupe key keeps one per ticket), and only while the product has a link of the workspace the organization is connected
 * to now (CONNECTED): an unlinked product creates no issue. It reads ids only; the task reads the ticket when it runs.
 */
export class LinearTicketOpenedHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'linear-ticket-issues';
  readonly eventTypes = [TICKET_OPENED];

  constructor(private readonly deps: LinearTicketOpenedHandlerDeps) {}

  async handle(event: EventEnvelope): Promise<void> {
    const parsed = ticketingEventSchemas[TICKET_OPENED].safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${TICKET_OPENED} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const { ticketId, productId } = parsed.data;
    if (productId === null) return;
    const link = await this.deps.links.findByProduct(productId);
    if (link.isNone()) return;
    const connection = await this.deps.connections.find();
    if (connection.isNone()) return;
    const { status, workspace } = connection.unwrap();
    if (status !== 'CONNECTED' || workspace.id !== link.unwrap().settings.workspaceId) return;
    await this.deps.scheduler.schedule({ type: CREATE_LINEAR_ISSUE_TASK, payload: { ticketId }, runAt: event.occurredAt, dedupeKey: linearIssueTaskKeyOf(ticketId) });
  }
}

/** The ticket id only: the issue is composed from what the ticket holds when the task runs (golden rule 7: no text in a task). */
const payloadSchema = z.strictObject({ ticketId: z.uuid() });

/** Linear that does not answer is tried six times in about an hour and a half; a wait Linear asks for (429) spends no attempt. */
export const LINEAR_ISSUE_RETRY: RetryPolicy = { maxAttempts: 6, delaysMs: [30_000, 120_000, 600_000, 1_800_000, 3_600_000] };
/** How long a rate limit is waited out when Linear does not say (`Retry-After`). */
const RATE_LIMIT_WAIT_MS = 60_000;
/**
 * The longest a run of rate limits in a row is waited out without spending an attempt: Linear's budget is per hour (5,000 requests per app user), so a
 * longer one is no pause. Past it each rate limit spends an attempt, and the retry policy ends a task Linear never lets through.
 */
export const LINEAR_RATE_LIMIT_WAIT_MAX_MS = 2 * 60 * 60_000;

/**
 * A rate limit of Linear as a task's outcome: a pause until `Retry-After` (a minute when Linear does not say) that spends no attempt, while the run of pauses
 * in a row is shorter than `LINEAR_RATE_LIMIT_WAIT_MAX_MS`; `undefined` past it, for the caller to spend an attempt.
 */
export function rateLimitPause(error: LinearUnavailableError, run: ScheduledTaskRun, now: Date): TaskOutcome | undefined {
  if (run.deferredSince !== undefined && now.getTime() - run.deferredSince.getTime() >= LINEAR_RATE_LIMIT_WAIT_MAX_MS) return undefined;
  return TaskOutcome.deferred(error.retryAt ?? new Date(now.getTime() + RATE_LIMIT_WAIT_MS));
}
/**
 * The failures after which nothing is left to create, done for good: the ticket is gone, its product has no link (to the workspace of now), or the
 * organization's connection is gone, revoked or its OAuth client refused (an administrator connects again, and a new ticket gets its issue then). Any other
 * failure, a new one too, is retried: an issue is never dropped because nobody listed its error.
 */
const PERMANENT_FAILURES = [TicketNotFoundError, LinearProductNotLinkedError, LinearNotConnectedError, LinearConnectionRevokedError, LinearClientRejectedError] as const;
const isPermanent = (error: unknown): boolean => PERMANENT_FAILURES.some((kind) => error instanceof kind);

export interface LinearIssueTaskHandlerDeps {
  readonly open: Pick<OpenLinearIssue, 'execute'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * The scheduler's handler of `linear.create-ticket-issue` (ADR-0124 §2): `OpenLinearIssue` as the SYSTEM of the task's organization. Linear unavailable, an
 * answer it did not mean or a lost race is retried (the reservation makes a retry find the issue an earlier run created); a rate limit pauses until
 * `Retry-After` without spending an attempt, for up to `LINEAR_RATE_LIMIT_WAIT_MAX_MS` in a row. Only the `PERMANENT_FAILURES` are done for good: nothing to
 * create, logged by code with ids only; any other failure is retried and logged as a warning.
 */
export class LinearIssueTaskHandler implements ScheduledTaskHandler {
  readonly type = CREATE_LINEAR_ISSUE_TASK;
  readonly retry = LINEAR_ISSUE_RETRY;

  constructor(private readonly deps: LinearIssueTaskHandlerDeps) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const parsed = payloadSchema.safeParse(run.payload);
    if (!parsed.success) throw new PermanentHandlerError('A Linear issue task with an invalid payload', 'INVALID_PAYLOAD'); // never echoes it
    const { ticketId } = parsed.data;
    const opened = await this.deps.open.execute({ actor: { type: 'SYSTEM', tenantId: run.tenantId, reason: 'linear-ticket-issue' }, ticketId });
    if (opened.isOk()) return TaskOutcome.completed();
    const error = opened.unwrapErr();
    if (error instanceof LinearUnavailableError) {
      if (!error.rateLimited) return TaskOutcome.retry(error.retryAt);
      const pause = rateLimitPause(error, run, this.deps.clock.now());
      if (pause !== undefined) return pause;
      this.deps.logger.warn('linear_issue_rate_limited_too_long', { ticketId, attempt: run.attempt });
      return TaskOutcome.retry(error.retryAt);
    }
    if (error instanceof LinearUnexpectedResponseError || error instanceof ConcurrencyError) return TaskOutcome.retry();
    if (isPermanent(error)) {
      this.deps.logger.info('linear_issue_skipped', { ticketId, code: error.code });
      return TaskOutcome.completed();
    }
    this.deps.logger.warn('linear_issue_failed', { ticketId, code: error.code, attempt: run.attempt });
    return TaskOutcome.retry();
  }
}
