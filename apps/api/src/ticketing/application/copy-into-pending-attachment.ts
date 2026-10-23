import type { Scheduler } from '../../shared/application/scheduler.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { AttachmentTooLargeError, InvalidAttachmentError, ScanStatus } from '../../shared/kernel/attachment-file.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { Attachment } from '../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../domain/attachment.js';
import { MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { AttachmentNotAvailableError } from '../domain/ticketing.errors.js';
import { expireTaskOf } from './attachment-expiry.js';
import { purgeTaskOf } from './pending-attachments-purge.js';
import type { AttachmentStore } from './ports/attachment.store.js';

/** A stored file to copy: the id its bytes are kept under in the attachment store, and the facts the copy takes from it (the same bytes, the same scan result). */
export interface PendingCopySource {
  readonly storeId: string;
  /** PERSONAL DATA: only for the copy's row (`pii`). */
  readonly filename: string;
  readonly type: AttachmentType;
  readonly size: number;
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
}

export interface CopyIntoPendingAttachmentCommand {
  readonly tenantId: TenantId;
  /** The id of the copy, chosen by the caller (fixed in its record, so a run that starts again finds the copies it made). */
  readonly copyId: string;
  readonly ticketId: string;
  /** Who the copy is a pending upload of: the only one who may link it to a message (ADR-0049 §1). */
  readonly agentId: string;
  readonly source: PendingCopySource;
  /** The copy's row was written by an earlier run: only its bytes are written again. */
  readonly rowWritten?: boolean | undefined;
}

export interface CopyIntoPendingAttachmentDeps {
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly scheduler: Scheduler;
  readonly limits: AttachmentLimitsConfig;
  readonly clock: Clock;
  readonly unitOfWork: UnitOfWork;
}

export type CopyIntoPendingAttachmentError = InvalidAttachmentError | AttachmentTooLargeError | AttachmentNotAvailableError;

/**
 * Copies a stored file into a PENDING upload of `agentId` on `ticketId` (ADR-0049 §1), which a note or a reply then links in its own transaction; a copy nobody
 * links is deleted after a day like any upload. Used by the common reply (each ticket's own copies, ADR-0076 §4) and by the insertion of a quick reply's files
 * (ADR-0078 §7). Retry-safe in any order of failure: the copy's row and the cleanup that deletes a copy nobody linked are written first, in one unit of work, so
 * bytes never exist that no row names; then the bytes, which a store replaces when an id is written again. The row takes the size, hash and scan result of its
 * source, and the bytes kept must match them (else it throws: a broken store, retried by the caller).
 */
export class CopyIntoPendingAttachment {
  constructor(private readonly deps: CopyIntoPendingAttachmentDeps) {}

  async execute(command: CopyIntoPendingAttachmentCommand): Promise<Result<void, CopyIntoPendingAttachmentError>> {
    const { attachments, store, scheduler, limits, clock, unitOfWork } = this.deps;
    const { tenantId, copyId, source } = command;
    if (command.rowWritten !== true) {
      const now = clock.now();
      const copy = Attachment.upload(
        { id: copyId, ticketId: command.ticketId, agentId: command.agentId, filename: source.filename, type: source.type, size: source.size, sha256: source.sha256, scanStatus: source.scanStatus, uploadedAt: now },
        limits,
      );
      if (copy.isErr()) return copy;
      await unitOfWork.run(async () => {
        await attachments.add(copy.unwrap());
        await scheduler.schedule(purgeTaskOf(now));
        await scheduler.schedule(expireTaskOf(now));
        return Ok(undefined);
      });
    }
    const bytes = await store.open({ tenantId, attachmentId: source.storeId });
    if (bytes.isNone()) return Err(new AttachmentNotAvailableError()); // the copy's row, without bytes, is purged with the pending uploads
    const stored = await store.put({ tenantId, attachmentId: copyId }, bytes.unwrap(), { contentType: MEDIA_TYPE_OF[source.type] });
    if (stored.sha256 !== source.sha256 || stored.size !== source.size) throw new Error('The copy of a file does not match its source'); // a broken store: retried
    return Ok(undefined);
  }
}
