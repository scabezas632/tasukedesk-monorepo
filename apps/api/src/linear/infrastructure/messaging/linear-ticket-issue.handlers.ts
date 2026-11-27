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
import { LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';

/** The task that creates the Linear issue of one ticket (ADR-0124 §2): through the scheduler, so Linear being down or asking to wait never loses it. */
export const CREATE_LINEAR_ISSUE_TASK = 'linear.create-ticket-issue';
const TICKET_OPENED = 'ticketing.ticket-opened';
const dedupeKeyOf = (ticketId: string): string => `linear-ticket-issue:${ticketId}`;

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
    await this.deps.scheduler.schedule({ type: CREATE_LINEAR_ISSUE_TASK, payload: { ticketId }, runAt: event.occurredAt, dedupeKey: dedupeKeyOf(ticketId) });
  }
}

/** The ticket id only: the issue is composed from what the ticket holds when the task runs (golden rule 7: no text in a task). */
const payloadSchema = z.strictObject({ ticketId: z.uuid() });

/** Linear that does not answer is tried six times in about an hour and a half; a wait Linear asks for (429) spends no attempt. */
export const LINEAR_ISSUE_RETRY: RetryPolicy = { maxAttempts: 6, delaysMs: [30_000, 120_000, 600_000, 1_800_000, 3_600_000] };
/** How long a rate limit is waited out when Linear does not say (`Retry-After`). */
const RATE_LIMIT_WAIT_MS = 60_000;

export interface LinearIssueTaskHandlerDeps {
  readonly open: Pick<OpenLinearIssue, 'execute'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * The scheduler's handler of `linear.create-ticket-issue` (ADR-0124 §2): `OpenLinearIssue` as the SYSTEM of the task's organization. Linear unavailable, an
 * answer it did not mean or a lost race is retried (the reservation makes a retry find the issue an earlier run created); a rate limit pauses until
 * `Retry-After` without spending an attempt. A connection revoked or gone, a product unlinked (or linked to another workspace now) and a ticket that is gone
 * are done for good: nothing to create, logged by code with ids only.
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
      if (error.rateLimited) return TaskOutcome.deferred(error.retryAt ?? new Date(this.deps.clock.now().getTime() + RATE_LIMIT_WAIT_MS));
      return TaskOutcome.retry(error.retryAt);
    }
    if (error instanceof LinearUnexpectedResponseError || error instanceof ConcurrencyError) return TaskOutcome.retry();
    this.deps.logger.info('linear_issue_skipped', { ticketId, code: error.code });
    return TaskOutcome.completed();
  }
}
