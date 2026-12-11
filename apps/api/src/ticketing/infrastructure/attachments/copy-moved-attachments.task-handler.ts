import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import { DEFAULT_RETRY_POLICY } from '../../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy, ScheduledTaskHandler, ScheduledTaskRun, TaskOutcome } from '../../../shared/application/scheduled-task-handler.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { CopyMovedAttachments } from '../../application/copy-moved-attachments.js';
import { COPY_MOVED_ATTACHMENTS_TASK } from '../../application/move-ticket-to-product.js';
import type { CopyMovedAttachmentsPayload, MovedAttachmentCopy } from '../../application/move-ticket-to-product.js';

const idOf = (value: unknown): string | undefined => (typeof value === 'string' ? canonicalUuid(value) : undefined);

const hasExactly = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === keys.length && keys.every((key) => key in value);

function copyOf(value: unknown): MovedAttachmentCopy | undefined {
  if (!hasExactly(value, ['sourceAttachmentId', 'attachmentId', 'messageId'])) return undefined;
  const [sourceAttachmentId, attachmentId] = [idOf(value['sourceAttachmentId']), idOf(value['attachmentId'])];
  const messageId = value['messageId'] === null ? null : idOf(value['messageId']); // ADR-0143 §9: a file of a FILE field is in no message
  return sourceAttachmentId === undefined || attachmentId === undefined || messageId === undefined ? undefined : { sourceAttachmentId, attachmentId, messageId };
}

function payloadOf(value: unknown): CopyMovedAttachmentsPayload | undefined {
  if (!hasExactly(value, ['fromTicketId', 'toTicketId', 'copies']) || !Array.isArray(value['copies'])) return undefined;
  const [fromTicketId, toTicketId] = [idOf(value['fromTicketId']), idOf(value['toTicketId'])];
  const copies = (value['copies'] as unknown[]).map(copyOf);
  if (fromTicketId === undefined || toTicketId === undefined || copies.some((copy) => copy === undefined)) return undefined;
  return { fromTicketId, toTicketId, copies: copies as MovedAttachmentCopy[] };
}

/**
 * The scheduler's handler of `ticketing.copy-moved-attachments` (ADR-0095 §4): copies the files of a moved ticket in the organization of the task, with the
 * scheduler's default retry policy, declared here so that it tells the copy its last attempt: then a copy not done is lost instead of left `COPYING` for good
 * when the scheduler gives up. A payload that is not exactly `{ fromTicketId, toTicketId, copies: [{ sourceAttachmentId, attachmentId, messageId }] }`
 * is a task this code never schedules: it fails for good, and is never echoed.
 */
export class CopyMovedAttachmentsTaskHandler implements ScheduledTaskHandler {
  readonly type = COPY_MOVED_ATTACHMENTS_TASK;
  readonly retry: RetryPolicy = DEFAULT_RETRY_POLICY;

  constructor(private readonly copies: CopyMovedAttachments) {}

  handle(run: ScheduledTaskRun): Promise<TaskOutcome> {
    const payload = payloadOf(run.payload);
    if (payload === undefined) return Promise.reject(new PermanentHandlerError('A moved-attachments copy task without its tickets and copies', 'INVALID_PAYLOAD'));
    return this.copies.execute(run.tenantId, payload, { lastAttempt: run.attempt >= this.retry.maxAttempts });
  }
}
