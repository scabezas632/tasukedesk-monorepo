import { RateLimitedError } from '../../identity/domain/identity.errors.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { Scheduler } from '../../shared/application/scheduler.js';
import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Attachment, customerLimitsOf, ScanStatus } from '../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import { AttachmentRejectedError, AttachmentUploadNotAllowedError, TooManyAttachmentsError } from '../domain/ticketing.errors.js';
import type { AttachmentTooLargeError, AttachmentTypeNotAllowedError, InvalidAttachmentError } from '../domain/ticketing.errors.js';
import { checkUpload, storePendingUpload } from './pending-upload.js';
import type { UploadedAttachment } from './pending-upload.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { MalwareScanner } from './ports/malware.scanner.js';
import { scanHeldTaskOf, scanOrHold } from './scan-held-attachments.js';
import type { ScanRound } from './scan-held-attachments.js';

export interface UploadCustomerAttachmentCommand {
  /** A customer, authenticated with the token their product signed. */
  readonly actor: ActorRef;
  /** The name the person gave the file. Personal data: it only reaches the `pii` of the row. */
  readonly filename: string;
  /** The whole file: the controller read it with the per-file limit already enforced while it streamed in. `undefined` when the request had none. */
  readonly content: Uint8Array | undefined;
  /** What the files sent together share, so that a scanner that does not answer is asked once for all of them (ADR-0194 §5). None: a file on its own. */
  readonly round?: ScanRound;
}

export interface UploadCustomerAttachmentDeps {
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly scanner: MalwareScanner;
  readonly scheduler: Scheduler;
  readonly contexts: DomainContextFactory;
  readonly limits: AttachmentLimitsConfig;
  /** The allowlist of the installation (ADR-0049 §3), the same as for every other file. */
  readonly allowedTypes: readonly AttachmentType[];
  /** ADR-0111 §3: the uploads of each contact, shared by every replica (30 every 10 minutes by default). */
  readonly rateLimiter: RateLimiter;
  /** ADR-0111 §3: how many uploads one contact may have pending at once (20 by default: two whole messages). */
  readonly maxPendingPerContact: number;
}

export type UploadCustomerAttachmentError =
  | AttachmentUploadNotAllowedError
  | RateLimitedError
  | TooManyAttachmentsError
  | InvalidAttachmentError
  | AttachmentTooLargeError
  | AttachmentTypeNotAllowedError
  | AttachmentRejectedError;

/**
 * A customer uploads a file from the widget for the message they are about to write, a new ticket or a reply (ADR-0111 §1): stored PENDING, owned by the
 * contact and the product of their token (the group, for a group's widget: ADR-0116 §9), with no ticket until `OpenTicket` or `AddCustomerMessage` links it, and deleted a day later otherwise. Only a
 * customer may (golden rule 9: the guard only authenticates); an agent uploads on a ticket (`UploadAttachment`) and a service does not upload at all.
 *
 * The checks are an agent's upload's (ADR-0049 §2-§3), with the limits of what a customer sends (ADR-0162 §1). After them, the abuse brakes of §3: the contact's rate limit (429) and the cap of their pending
 * uploads (422 `TOO_MANY_ATTACHMENTS`). The optional scanner runs before anything is stored: a file it found infected is refused with nothing kept, and
 * one it does not answer about is held (ADR-0194 §1): stored `PENDING`, scanned later, and served to nobody meanwhile. Nothing here logs the file's name.
 */
export class UploadCustomerAttachment {
  constructor(private readonly deps: UploadCustomerAttachmentDeps) {}

  async execute(command: UploadCustomerAttachmentCommand): Promise<Result<UploadedAttachment, UploadCustomerAttachmentError>> {
    const { actor } = command;
    if (actor.type !== 'CONTACT') return Err(new AttachmentUploadNotAllowedError());
    const { attachments, store, scanner, scheduler, contexts, limits, allowedTypes, rateLimiter, maxPendingPerContact } = this.deps;

    // The file is checked first: a refused file costs nothing to check (the interceptor already bounded its read) and spends no slot of the customer's budget.
    const checked = checkUpload(command.filename, command.content, { limits: customerLimitsOf(limits), allowedTypes });
    if (checked.isErr()) return checked;
    const { content, type } = checked.unwrap();

    const budget = await rateLimiter.consume(`${actor.tenantId}:${actor.contactId}`);
    if (!budget.allowed) return Err(new RateLimitedError(budget.retryAfterSeconds));
    // A soft brake, not an atomic one: the count and the write that follows are two steps, so uploads that start together may leave a contact one or two past
    // the cap. The rate limit above bounds how far; what matters is that nobody fills the store without writing anything (ADR-0111 §3).
    if ((await attachments.countPendingOfContact(actor.contactId)) >= maxPendingPerContact) return Err(new TooManyAttachmentsError());
    const ctx = contexts.create({ actor });
    const id = ctx.nextId();
    const scanStatus = await scanOrHold(scanner, { id, content }, command.round ?? {});
    if (scanStatus === ScanStatus.INFECTED) return Err(new AttachmentRejectedError()); // its bytes were never stored
    // Before the row: a process that dies in between leaves a task with nothing to do, never a held file nobody will scan.
    if (scanStatus === ScanStatus.PENDING) await scheduler.schedule(scanHeldTaskOf(ctx.now));

    // ADR-0116 §9: a group's widget names no product (the message that carries the file picks its ticket), so its customer's upload is the group's.
    const owner = isGroupContact(actor) ? { groupId: actor.groupId } : { productId: actor.productId };
    return storePendingUpload({ attachments, store, scheduler }, ctx, { id, content, type, scanStatus }, (stored) =>
      Attachment.uploadByContact(
        { id, contactId: actor.contactId, ...owner, filename: command.filename, type, size: stored.size, sha256: stored.sha256, scanStatus, uploadedAt: ctx.now },
        limits,
      ),
    );
  }
}
