import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { WRITE_CAPTIONS_ATTEMPTS, WRITE_CAPTIONS_TASK } from '../../application/caption-generation.js';
import type { WriteGeneratedCaptions } from '../../application/caption-generation.js';

/** The scheduler's handler of the subtitles a service writes (ADR-0179 §7), in the tenant of the task. A payload of any other shape is a task this code never schedules: it fails for good, and is never echoed. */
export class WriteCaptionsTaskHandler implements ScheduledTaskHandler {
  readonly type = WRITE_CAPTIONS_TASK;
  /** Somebody waits for them: the tries are closer than those of the rest. */
  readonly retry: RetryPolicy = { maxAttempts: WRITE_CAPTIONS_ATTEMPTS, delaysMs: [10_000, 30_000, 60_000, 300_000] };

  constructor(private readonly write: WriteGeneratedCaptions) {}

  async handle({ tenantId, payload, attempt }: ScheduledTaskRun): Promise<TaskOutcome> {
    const [productId, videoId, generationId] = ['productId', 'videoId', 'generationId'].map((name) => canonicalUuid(String(payload[name])));
    const since = new Date(typeof payload['since'] === 'string' ? payload['since'] : NaN);
    if (Object.keys(payload).length !== 4 || productId === undefined || videoId === undefined || generationId === undefined || Number.isNaN(since.getTime()))
      throw new PermanentHandlerError('A task to write subtitles without its video and its moment', 'INVALID_PAYLOAD');
    return this.write.execute({ tenantId, productId, videoId, generationId, since, attempt });
  }
}
