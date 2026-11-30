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
import type { PushLinearIssueState } from '../../application/push-linear-issue-state.js';
import type { LinearConnectionRepository } from '../../domain/linear-connection.repository.js';
import type { LinearProductLinkRepository } from '../../domain/linear-product-link.repository.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { LINEAR_ISSUE_RETRY, rateLimitPause } from './linear-ticket-issue.handlers.js';

/** The task that pushes a ticket's status to its Linear issue (ADR-0124 §6): through the scheduler, so Linear being down never loses the move. */
export const PUSH_LINEAR_ISSUE_STATE_TASK = 'linear.push-issue-state';

/**
 * Every event that puts a ticket in another status of its workflow: a move along it (by hand, in bulk, by a rule: `ticket-status-changed`), a customer's
 * message reopening it (`ticket-reopened`), a discarded ticket restored (`ticket-restored`). Each carries the ticket and its product by id.
 */
const STATUS_EVENTS = ['ticketing.ticket-status-changed', 'ticketing.ticket-reopened', 'ticketing.ticket-restored'] as const;
type StatusEvent = (typeof STATUS_EVENTS)[number];
const isStatusEvent = (type: string): type is StatusEvent => (STATUS_EVENTS as readonly string[]).includes(type);

export interface LinearTicketStatusEventsHandlerDeps {
  readonly scheduler: Scheduler;
  readonly links: Pick<LinearProductLinkRepository, 'findByProduct'>;
  readonly connections: Pick<LinearConnectionRepository, 'find'>;
}

/**
 * ADR-0124 §6: a ticket of a linked product changed status, so its issue may have to follow. It schedules one task per event inside this consumer's inbox
 * transaction (a redelivered event schedules nothing more), only while the product has a link of the workspace connected now (CONNECTED); the tasks of one
 * ticket run in the order their events were recorded (`sequence`). The task reads the ticket's status, the table and the issue again when it runs, and
 * pushes the status the ticket is in THEN, so an older event never wins over a newer one. It reads ids only.
 */
export class LinearTicketStatusEventsHandler implements EventHandler {
  /** Part of the inbox key. Never rename it. */
  readonly consumer = 'linear-issue-states';
  readonly eventTypes = [...STATUS_EVENTS];

  constructor(private readonly deps: LinearTicketStatusEventsHandlerDeps) {}

  async handle(event: EventEnvelope): Promise<void> {
    if (!isStatusEvent(event.type)) throw new PermanentHandlerError(`${event.type} is not an event a Linear issue's state follows`, 'UNSUPPORTED_EVENT');
    const parsed = (ticketingEventSchemas[event.type] as z.ZodType<{ ticketId: string; productId: string }>).safeParse(event.payload);
    if (!parsed.success) throw new PermanentHandlerError(`The payload of ${event.type} breaks its contract`, 'INVALID_PAYLOAD'); // never echoes it
    const { ticketId, productId } = parsed.data;
    const link = await this.deps.links.findByProduct(productId);
    if (link.isNone()) return;
    const connection = await this.deps.connections.find();
    if (connection.isNone()) return;
    const { status, workspace } = connection.unwrap();
    if (status !== 'CONNECTED' || workspace.id !== link.unwrap().settings.workspaceId) return;
    await this.deps.scheduler.schedule({
      type: PUSH_LINEAR_ISSUE_STATE_TASK,
      payload: { ticketId },
      runAt: event.occurredAt,
      dedupeKey: `linear-issue-state:${event.id}`,
      sequence: { key: `linear-issue-states:${ticketId}`, position: event.id },
    });
  }
}

/** The ticket id only: the state is chosen from what the ticket and the table hold when the task runs. */
const payloadSchema = z.strictObject({ ticketId: z.uuid() });

/** As the issue's own task: six tries in about an hour and a half; a wait Linear asks for (429) spends no attempt. */
export const LINEAR_ISSUE_STATE_RETRY: RetryPolicy = LINEAR_ISSUE_RETRY;

/**
 * The failures after which there is nothing to push to, done for good: the organization's connection is gone, revoked or its OAuth client refused. Any other
 * failure, a new one too, is retried: a move is never dropped because nobody listed its error.
 */
const PERMANENT_FAILURES = [LinearNotConnectedError, LinearConnectionRevokedError, LinearClientRejectedError] as const;
const isPermanent = (error: unknown): boolean => PERMANENT_FAILURES.some((kind) => error instanceof kind);

export interface LinearIssueStateTaskHandlerDeps {
  readonly push: Pick<PushLinearIssueState, 'execute'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * The scheduler's handler of `linear.push-issue-state` (ADR-0124 §6): `PushLinearIssueState` in the task's organization. Moved, or nothing to push (a closed
 * reason): done, logged. Linear unavailable or an answer it did not mean: retried (a retry after a lost answer finds the issue in that state already); a rate
 * limit pauses as the issue's task does. Only the `PERMANENT_FAILURES` are done for good. Logs carry ids and closed sets only.
 */
export class LinearIssueStateTaskHandler implements ScheduledTaskHandler {
  readonly type = PUSH_LINEAR_ISSUE_STATE_TASK;
  readonly retry = LINEAR_ISSUE_STATE_RETRY;

  constructor(private readonly deps: LinearIssueStateTaskHandlerDeps) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const parsed = payloadSchema.safeParse(run.payload);
    if (!parsed.success) throw new PermanentHandlerError('A Linear issue state task with an invalid payload', 'INVALID_PAYLOAD'); // never echoes it
    const { ticketId } = parsed.data;
    const pushed = await this.deps.push.execute({ tenantId: run.tenantId, ticketId });
    if (pushed.isOk()) {
      const outcome = pushed.unwrap();
      if (outcome.kind === 'MOVED') this.deps.logger.info('linear_issue_state_pushed', { ticketId, linearStateId: outcome.linearStateId });
      else this.deps.logger.info('linear_issue_state_skipped', { ticketId, reason: outcome.reason });
      return TaskOutcome.completed();
    }
    const error = pushed.unwrapErr();
    if (error instanceof LinearUnavailableError) {
      if (!error.rateLimited) return TaskOutcome.retry(error.retryAt);
      const pause = rateLimitPause(error, run, this.deps.clock.now());
      if (pause !== undefined) return pause;
      this.deps.logger.warn('linear_issue_state_rate_limited_too_long', { ticketId, attempt: run.attempt });
      return TaskOutcome.retry(error.retryAt);
    }
    if (error instanceof LinearUnexpectedResponseError) return TaskOutcome.retry();
    if (isPermanent(error)) {
      this.deps.logger.info('linear_issue_state_skipped', { ticketId, code: error.code });
      return TaskOutcome.completed();
    }
    this.deps.logger.warn('linear_issue_state_failed', { ticketId, code: error.code, attempt: run.attempt });
    return TaskOutcome.retry();
  }
}
