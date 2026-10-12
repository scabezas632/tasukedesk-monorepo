import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { ScheduleTask } from '../../shared/application/scheduler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { PENDING_ATTACHMENT_TTL_MS } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { AttachmentStore } from './ports/attachment.store.js';

/** The scheduler task that deletes the uploads nobody linked (ADR-0049 §1). Its payload is empty: it works on the organization it runs in. */
export const PURGE_PENDING_ATTACHMENTS_TASK = 'ticketing.purge-pending-attachments';

/** How many uploads one run deletes before it lets another task run (it is rescheduled at once when there are more). */
export const PURGE_BATCH = 100;

/**
 * The cleanup task, due when the upload made at `uploadedAt` expires. One per organization at a time (dedupe key): an upload while one is pending changes
 * nothing, because that one is due sooner and reschedules itself for what is left.
 */
export const purgeTaskOf = (uploadedAt: Date): ScheduleTask => ({
  type: PURGE_PENDING_ATTACHMENTS_TASK,
  payload: {},
  runAt: new Date(uploadedAt.getTime() + PENDING_ATTACHMENT_TTL_MS),
  dedupeKey: PURGE_PENDING_ATTACHMENTS_TASK,
});

export interface PurgePendingAttachmentsDeps {
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/**
 * Deletes the uploads still pending a day after they were uploaded (ADR-0049 §1), in the organization of the run. Each one is claimed first (`PENDING →
 * DELETING`, conditional), so a message that links it at the same moment wins or loses cleanly: the row of a linked file is never touched, and a file is
 * never linked once its bytes may be gone. Then its bytes, then its row. Idempotent: a run that dies leaves `DELETING` rows the next run finishes.
 *
 * It answers when to run again: at once when a batch was full, else when the oldest upload still pending expires, else in a day (a recurring task).
 */
export class PurgePendingAttachments {
  constructor(private readonly deps: PurgePendingAttachmentsDeps) {}

  async execute(tenantId: TenantId): Promise<TaskOutcome> {
    const { attachments, store, clock, logger } = this.deps;
    const now = clock.now();
    const due = await attachments.findPurgeable(new Date(now.getTime() - PENDING_ATTACHMENT_TTL_MS), PURGE_BATCH);
    let purged = 0;
    for (const attachment of due) {
      if (!(await attachments.claimForDeletion(attachment.id))) continue; // a message linked it first
      await store.delete({ tenantId, attachmentId: attachment.id });
      await attachments.remove(attachment.id);
      purged += 1;
    }
    if (purged > 0) logger.info('pending_attachments_purged', { count: purged });
    if (due.length === PURGE_BATCH) return TaskOutcome.rescheduled(now);
    // Never "completed": an upload made while this run decides would find this task still running and schedule nothing, and would never be purged. With
    // nothing pending it looks again in a day, one task per organization.
    const oldest = await attachments.oldestPendingUploadedAt();
    return TaskOutcome.rescheduled(new Date((oldest.isSome() ? oldest.unwrap().getTime() : now.getTime()) + PENDING_ATTACHMENT_TTL_MS));
  }
}
