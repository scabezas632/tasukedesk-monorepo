import type { AppLogger } from '../../shared/application/app-logger.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { CopyMovedAttachmentsPayload, MovedAttachmentCopy } from './move-ticket-to-product.js';

export interface CopyMovedAttachmentsDeps {
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly clock: Clock;
  readonly logger: AppLogger;
}

/** What one file of the task came to. */
type CopyOutcome = 'COPIED' | 'LOST' | 'WAITING' | 'SKIPPED';

/**
 * The work of `ticketing.copy-moved-attachments` (ADR-0095 §4): the move wrote a row `COPYING` for each copied file, on the new ticket and its copied
 * message; this copies the bytes of its source under the copy's id, through the attachment store (GridFS or S3), and marks it `LINKED`. Each copy keeps the
 * retention of its own ticket (ADR-0072 §6): nothing here starts or moves it.
 *
 * - Idempotent per file: only a row still `COPYING` is copied, so a run again (at least once delivery, or a retry after a failure) skips what is done, and a
 *   copy whose bytes a run that died already wrote is written again (a store replaces an id written twice).
 * - A source with nothing left to copy (its row is gone, it expired, or the store has no bytes for it) expires its copy (ADR-0072 §8), without failing the
 *   others. A source that is itself still being copied (a ticket moved twice) is waited for: the run answers `RETRY` after copying the rest.
 * - A failing store, or bytes that do not match the source, throw: the scheduler retries with its default policy, and the copy stays `COPYING`.
 * - Logs carry ids and counts only, never a file name (golden rule 7).
 */
export class CopyMovedAttachments {
  constructor(private readonly deps: CopyMovedAttachmentsDeps) {}

  async execute(tenantId: TenantId, payload: CopyMovedAttachmentsPayload): Promise<TaskOutcome> {
    const outcomes: CopyOutcome[] = [];
    for (const copy of payload.copies) outcomes.push(await this.copyOne(tenantId, payload.toTicketId, copy));
    const count = (outcome: CopyOutcome): number => outcomes.filter((each) => each === outcome).length;
    const [copied, lost] = [count('COPIED'), count('LOST')];
    if (copied + lost > 0) this.deps.logger.info('moved_attachments_copied', { ticketId: payload.toTicketId, copied, lost });
    return count('WAITING') > 0 ? TaskOutcome.retry() : TaskOutcome.completed();
  }

  private async copyOne(tenantId: TenantId, toTicketId: string, copy: MovedAttachmentCopy): Promise<CopyOutcome> {
    const { attachments, store, clock, logger } = this.deps;
    const found = await attachments.findById(copy.attachmentId);
    if (found.isNone() || !found.unwrap().isCopying) return 'SKIPPED'; // done before, or never made
    const target = found.unwrap().toSnapshot();
    if (target.ticketId !== toTicketId || target.messageId !== copy.messageId || target.sha256 === null) {
      logger.warn('moved_attachment_copy_mismatch', { attachmentId: copy.attachmentId, ticketId: toTicketId });
      return 'SKIPPED';
    }
    const source = await attachments.findById(copy.sourceAttachmentId);
    if (source.isSome() && source.unwrap().isCopying) return 'WAITING';
    const bytes = source.isNone() || source.unwrap().isExpired ? undefined : await store.open({ tenantId, attachmentId: copy.sourceAttachmentId });
    if (bytes === undefined || bytes.isNone()) {
      await attachments.markCopyLost(copy.attachmentId, clock.now());
      return 'LOST';
    }
    const stored = await store.put({ tenantId, attachmentId: copy.attachmentId }, bytes.unwrap(), { contentType: found.unwrap().contentType });
    if (stored.sha256 !== target.sha256 || stored.size !== target.size) throw new Error('The copy of a file does not match its source'); // a broken store: retried
    await attachments.finishCopy(copy.attachmentId);
    return 'COPIED';
  }
}
