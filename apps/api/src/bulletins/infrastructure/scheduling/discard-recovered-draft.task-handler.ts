import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { DISCARD_RECOVERED_DRAFT_TASK } from '../../application/recovered-drafts.js';
import type { DiscardRecoveredDraft } from '../../application/recovered-drafts.js';

/**
 * The scheduler's handler of the day a draft that nobody published is discarded by itself (ADR-0173 §6). A payload of any other shape is a task this code never schedules: it fails
 * for good, and is never echoed.
 */
export class DiscardRecoveredDraftTaskHandler implements ScheduledTaskHandler {
  readonly type = DISCARD_RECOVERED_DRAFT_TASK;

  constructor(private readonly discard: DiscardRecoveredDraft) {}

  async handle({ tenantId, payload }: ScheduledTaskRun): Promise<TaskOutcome> {
    const bulletinId = typeof payload['bulletinId'] === 'string' ? canonicalUuid(payload['bulletinId']) : undefined;
    if (Object.keys(payload).length !== 1 || bulletinId === undefined) throw new PermanentHandlerError('A task to discard a recovered draft without its bulletin', 'INVALID_PAYLOAD');
    return (await this.discard.execute({ tenantId, bulletinId })).isErr() ? TaskOutcome.retry() : TaskOutcome.completed();
  }
}
