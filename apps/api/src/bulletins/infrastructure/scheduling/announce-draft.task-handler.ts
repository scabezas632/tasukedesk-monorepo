import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import type { ScheduledTaskHandler, ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ANNOUNCE_DRAFT_TASK } from '../../application/announce-draft.js';
import type { AnnounceDraft } from '../../application/announce-draft.js';

/** The scheduler's handler of the notice of a draft (ADR-0173 §6). A payload of any other shape is a task this code never schedules: it fails for good, and is never echoed. */
export class AnnounceDraftTaskHandler implements ScheduledTaskHandler {
  readonly type = ANNOUNCE_DRAFT_TASK;

  constructor(private readonly announce: AnnounceDraft) {}

  async handle({ id, tenantId, payload }: ScheduledTaskRun): Promise<TaskOutcome> {
    const bulletinId = typeof payload['bulletinId'] === 'string' ? canonicalUuid(payload['bulletinId']) : undefined;
    const since = new Date(typeof payload['since'] === 'string' ? payload['since'] : NaN);
    if (Object.keys(payload).length !== 2 || bulletinId === undefined || Number.isNaN(since.getTime())) throw new PermanentHandlerError('A task to tell of a draft without it and its moment', 'INVALID_PAYLOAD');
    await this.announce.execute({ tenantId, taskId: id, bulletinId, since });
    return TaskOutcome.completed();
  }
}
