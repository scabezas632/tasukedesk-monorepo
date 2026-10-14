import { z } from 'zod';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { STATUS_CATEGORIES } from '../../../shared/kernel/status-category.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { PostSlackThreadUpdate, SlackThreadUpdate } from '../../application/post-slack-thread-update.js';
import { ESCALATION_STEPS } from '../../application/ports/slack-threads.js';
import { POST_SLACK_THREAD_UPDATE_TASK } from './slack-thread-events.handler.js';

const id = z.uuid();
const updateSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.enum(['OPENED', 'TRIAGED', 'ASSIGNED', 'REOPENED', 'DISCARDED']), ticketId: id }),
  z.strictObject({ kind: z.literal('STATUS_CHANGED'), ticketId: id, to: z.enum(STATUS_CATEGORIES as [StatusCategory, ...StatusCategory[]]) }),
  z.strictObject({ kind: z.enum(['CUSTOMER_MESSAGE', 'INTERNAL_NOTE', 'REPLY_SENT']), ticketId: id, messageId: id }),
  z.strictObject({ kind: z.literal('TEAM_THREAD'), ticketId: id, teamId: id }),
  z.strictObject({ kind: z.literal('ESCALATION'), ticketId: id, escalationId: id, event: z.enum(ESCALATION_STEPS) }),
  z.strictObject({ kind: z.literal('ESCALATION_NOTE'), ticketId: id, escalationId: id, noteId: id, teamId: id.nullable() }),
]);

/** The schema and `SlackThreadUpdate` must say the same: a kind added to one and not the other fails the type check here, not every task at runtime. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const schemaMatchesUpdate: Same<z.infer<typeof updateSchema>, SlackThreadUpdate> = true;
void schemaMatchesUpdate;

/** Slack that does not answer is tried six times in about 43 minutes; a wait Slack asks for (429) or the channel's pace spends no attempt. */
export const SLACK_POST_RETRY: RetryPolicy = { maxAttempts: 6, delaysMs: [5_000, 30_000, 120_000, 600_000, 1_800_000] };

/** The scheduler's handler of `slack.post-thread-update`: one update to its thread. A wait is a pause (DEFERRED), a fault of Slack a retry. */
export class SlackThreadUpdateTaskHandler implements ScheduledTaskHandler {
  readonly type = POST_SLACK_THREAD_UPDATE_TASK;
  readonly retry = SLACK_POST_RETRY;

  constructor(private readonly post: Pick<PostSlackThreadUpdate, 'execute'>) {}

  async handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const parsed = updateSchema.safeParse(run.payload);
    if (!parsed.success) throw new PermanentHandlerError('A Slack thread update task with an invalid payload', 'INVALID_PAYLOAD');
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
}
