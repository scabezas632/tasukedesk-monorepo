import { Logger } from '@nestjs/common';
import { z } from 'zod';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { STATUS_CATEGORIES } from '../../../shared/kernel/status-category.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { PostSlackThreadUpdate, SlackThreadUpdate } from '../../application/post-slack-thread-update.js';
import { ESCALATION_STEPS } from '../../application/ports/slack-threads.js';
import type { SlackThreadOrder } from '../../application/ports/slack-threads.js';
import { POST_SLACK_THREAD_UPDATE_TASK } from './slack-thread-events.handler.js';

const id = z.uuid();
const updateSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['OPENED', 'TRIAGED', 'ASSIGNED', 'REOPENED', 'DISCARDED']), ticketId: id }),
  z.strictObject({ kind: z.literal('STATUS_CHANGED'), ticketId: id, to: z.enum(STATUS_CATEGORIES as [StatusCategory, ...StatusCategory[]]) }),
  z.strictObject({ kind: z.enum(['CUSTOMER_MESSAGE', 'INTERNAL_NOTE', 'REPLY_SENT']), ticketId: id, messageId: id }),
  z.strictObject({ kind: z.literal('TEAM_THREAD'), ticketId: id, teamId: id }),
  // ADR-0070 §2, ADR-0071 §9: the request, the leg, the team and a release by a person are optional, so a task queued before them still parses.
  z.strictObject({
    kind: z.literal('ESCALATION'),
    ticketId: id,
    escalationId: id,
    event: z.enum(ESCALATION_STEPS),
    requestId: id.optional(),
    leg: z.int().min(1).max(2).optional(),
    teamId: id.optional(),
    releasedByAgent: z.literal(true).optional(),
  }),
  z.strictObject({ kind: z.literal('ESCALATION_NOTE'), ticketId: id, escalationId: id, noteId: id, teamId: id.nullable() }),
  // ADR-0118 §12: the ticket id only; the values are read when the parents are edited.
  z.strictObject({ kind: z.literal('FIELDS_CHANGED'), ticketId: id }),
]);

/** The schema and `SlackThreadUpdate` must say the same: a kind added to one and not the other fails the type check here, not every task at runtime. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const schemaMatchesUpdate: Same<z.infer<typeof updateSchema>, SlackThreadUpdate> = true;
void schemaMatchesUpdate;

/**
 * D32: the bound of the wait for the numbers before a post's own. Counted from the first pause of the post (`ScheduledTaskRun.deferredSince`), not from when
 * its event was recorded: a backlog of the outbox or of the consumers, however long, never releases a whole thread out of order at once, since every post
 * still waits for the numbers before it once it is due. Two minutes of waiting is far beyond the time the dispatcher needs to hand the earlier events of a
 * thread over after a later one, so only a number that will not come (its event failed for good before the consumer) reaches it. The post then goes out
 * anyway and the missing numbers are given up, so a lost event delays its thread once, never forever.
 */
export const SLACK_THREAD_GAP_WAIT_MS = 120_000;
/** How often a waiting post looks again (a pause, `DEFERRED`: no attempt is spent). */
export const SLACK_THREAD_GAP_POLL_MS = 2_000;

/** The number of the update in its ticket's thread, as the consumer scheduled it (`order`, D32). Absent for an event recorded without one. */
const orderSchema = z.strictObject({ number: z.int().positive() }).optional();

/** Slack that does not answer is tried six times in about 43 minutes; a wait Slack asks for (429) or the channel's pace spends no attempt. */
export const SLACK_POST_RETRY: RetryPolicy = { maxAttempts: 6, delaysMs: [5_000, 30_000, 120_000, 600_000, 1_800_000] };

/**
 * The scheduler's handler of `slack.post-thread-update`: one update to its thread. A wait is a pause (DEFERRED), a fault of Slack a retry.
 *
 * D32: an update numbered N posts only once every number before N in its ticket settled (posted or failed for good, or acknowledged with nothing to post),
 * as the primary says (`SlackThreadOrder.settledThrough`). Until then it pauses, so the runner keeps the later tasks of its sequence behind it too. After
 * `SLACK_THREAD_GAP_WAIT_MS` it posts anyway, gives the missing numbers up and logs ids only.
 */
export class SlackThreadUpdateTaskHandler implements ScheduledTaskHandler {
  readonly type = POST_SLACK_THREAD_UPDATE_TASK;
  readonly retry = SLACK_POST_RETRY;
  private readonly logger = new Logger(SlackThreadUpdateTaskHandler.name);

  constructor(
    private readonly post: Pick<PostSlackThreadUpdate, 'execute'>,
    private readonly order: SlackThreadOrder,
    private readonly clock: Clock,
  ) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const { order: rawOrder, ...rawUpdate } = run.payload;
    const parsed = updateSchema.safeParse(rawUpdate);
    const order = orderSchema.safeParse(rawOrder);
    if (!parsed.success || !order.success) throw new PermanentHandlerError('A Slack thread update task with an invalid payload', 'INVALID_PAYLOAD');
    if (order.data !== undefined) {
      const wait = await this.waitForEarlier(run, parsed.data.ticketId, order.data.number);
      if (wait !== undefined) return wait;
    }
    const outcome = await this.post.execute(parsed.data, run.id);
    switch (outcome.kind) {
      case 'DONE':
        return TaskOutcome.completed();
      case 'WAIT':
        return TaskOutcome.deferred(outcome.until);
      case 'RETRY':
        return TaskOutcome.retry();
    }
  }

  /** A pause while a number before this one has not settled and the bound (from the first pause) has not run out; nothing (post now) otherwise. */
  private async waitForEarlier(run: ScheduledTaskRun, ticketId: string, number: number): Promise<TaskOutcome | undefined> {
    const settled = await this.order.settledThrough(ticketId);
    if (settled >= number - 1) return undefined;
    const now = this.clock.now().getTime();
    const giveUpAt = (run.deferredSince ?? this.clock.now()).getTime() + SLACK_THREAD_GAP_WAIT_MS;
    if (now < giveUpAt) return TaskOutcome.deferred(new Date(Math.min(now + SLACK_THREAD_GAP_POLL_MS, giveUpAt)));
    this.logger.warn(`slack_thread_gap_released taskId=${run.id} ticketId=${ticketId} number=${number} settledThrough=${settled}`);
    await this.order.giveUpThrough(ticketId, number - 1);
    return undefined;
  }
}
