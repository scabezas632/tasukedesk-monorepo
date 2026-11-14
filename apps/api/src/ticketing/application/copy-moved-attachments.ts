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
type CopyOutcome = 'COPIED' | 'LOST' | 'WAITING' | 'SKIPPED' | { readonly failed: unknown };

/** How the scheduler runs this task: `lastAttempt` when its retry policy allows no run after this one. */
export interface CopyMovedAttachmentsRun {
  readonly lastAttempt: boolean;
}

/**
 * The work of `ticketing.copy-moved-attachments` (ADR-0095 §4): the move wrote a row `COPYING` for each copied file, on the new ticket and its copied
 * message; this copies the bytes of its source under the copy's id, through the attachment store (GridFS or S3), and marks it `LINKED`. Each copy keeps the
 * retention of its own ticket (ADR-0072 §6): nothing here starts or moves it.
 *
 * - Idempotent per file: only a row still `COPYING` is copied, so a run again (at least once delivery, or a retry after a failure) skips what is done, and a
 *   copy whose bytes a run that died already wrote is written again (a store replaces an id written twice).
 * - A source with nothing left to copy (its row is gone, it expired, or the store has no bytes for it) loses its copy: the bytes under the copy's id (a run
 *   that died after writing them) are deleted, then the copy is `EXPIRED` (ADR-0072 §8), without failing the others. A source that is itself still being
 *   copied (a ticket moved twice) is waited for: the run answers `RETRY` after copying the rest.
 * - A failing store, or bytes that do not match the source, fail that file only: the others are still copied, then the run throws its first failure and the
 *   scheduler retries with its default policy, the copy still `COPYING`.
 * - Never `COPYING` for good: on the last attempt, a copy that failed or still waits for its source is lost as above, so the source's own task (which gives
 *   up the same way) and this one always end. Bytes that cannot be deleted then are left and logged; the copy is `EXPIRED` all the same.
 * - Logs carry ids and counts only, never a file name (golden rule 7).
 */
export class CopyMovedAttachments {
  constructor(private readonly deps: CopyMovedAttachmentsDeps) {}

  async execute(tenantId: TenantId, payload: CopyMovedAttachmentsPayload, run: CopyMovedAttachmentsRun = { lastAttempt: false }): Promise<TaskOutcome> {
    const outcomes: CopyOutcome[] = [];
    for (const copy of payload.copies) outcomes.push(await this.settle(tenantId, payload.toTicketId, copy, run));
    const count = (outcome: CopyOutcome): number => outcomes.filter((each) => each === outcome).length;
    const [copied, lost] = [count('COPIED'), count('LOST')];
    if (copied + lost > 0) this.deps.logger.info('moved_attachments_copied', { ticketId: payload.toTicketId, copied, lost });
    const failure = outcomes.find((each) => typeof each === 'object');
    if (failure !== undefined) throw failure.failed; // the scheduler retries; never on the last attempt, which loses the copy instead
    return count('WAITING') > 0 ? TaskOutcome.retry() : TaskOutcome.completed();
  }

  /** One file: before the last attempt a failure is returned (the run then throws it for a retry); on the last one, a copy not done is lost. */
  private async settle(tenantId: TenantId, toTicketId: string, copy: MovedAttachmentCopy, run: CopyMovedAttachmentsRun): Promise<CopyOutcome> {
    let outcome: CopyOutcome;
    try {
      outcome = await this.copyOne(tenantId, toTicketId, copy);
    } catch (failed) {
      outcome = { failed };
    }
    if (!run.lastAttempt || (outcome !== 'WAITING' && typeof outcome !== 'object')) return outcome;
    this.deps.logger.warn('moved_attachment_copy_given_up', { attachmentId: copy.attachmentId, ticketId: toTicketId });
    return this.lose(tenantId, copy.attachmentId, { evenWithBytesLeft: true });
  }

  private async copyOne(tenantId: TenantId, toTicketId: string, copy: MovedAttachmentCopy): Promise<CopyOutcome> {
    const { attachments, store, logger } = this.deps;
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
    if (bytes === undefined || bytes.isNone()) return this.lose(tenantId, copy.attachmentId, { evenWithBytesLeft: false });
    const stored = await store.put({ tenantId, attachmentId: copy.attachmentId }, bytes.unwrap(), { contentType: found.unwrap().contentType });
    if (stored.sha256 !== target.sha256 || stored.size !== target.size) throw new Error('The copy of a file does not match its source'); // a broken store: retried
    await attachments.finishCopy(copy.attachmentId);
    return 'COPIED';
  }

  /**
   * `COPYING → EXPIRED` (ADR-0072 §8): first the bytes possibly written under the copy's id (deleting none is fine), so an expired copy keeps no content. A
   * store that cannot delete them throws (retried, the copy still `COPYING`), except when `evenWithBytesLeft` (the last attempt): then they are left, logged.
   */
  private async lose(tenantId: TenantId, attachmentId: string, { evenWithBytesLeft }: { readonly evenWithBytesLeft: boolean }): Promise<CopyOutcome> {
    const { attachments, store, clock, logger } = this.deps;
    try {
      await store.delete({ tenantId, attachmentId });
    } catch (error) {
      if (!evenWithBytesLeft) throw error;
      logger.warn('moved_attachment_copy_bytes_left', { attachmentId });
    }
    return (await attachments.markCopyLost(attachmentId, clock.now())) ? 'LOST' : 'SKIPPED';
  }
}
