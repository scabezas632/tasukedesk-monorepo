import type { Scheduler } from '../../shared/application/scheduler.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Attachment } from '../domain/attachment.js';
import type { AttachmentLimitsConfig } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { AttachmentUploadNotAllowedError, TicketNotFoundError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import type { AttachmentScanUnavailableError, AttachmentTooLargeError, AttachmentTypeNotAllowedError, InvalidAttachmentError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import { checkUpload, scanUpload, storePendingUpload } from './pending-upload.js';
import type { UploadedAttachment } from './pending-upload.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { MalwareScanner } from './ports/malware.scanner.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export type { UploadedAttachment } from './pending-upload.js';

export interface UploadAttachmentCommand {
  /** An agent, authenticated with a Tasuke access token. */
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The name the person gave the file. Personal data: it only reaches the `pii` of the row. */
  readonly filename: string;
  /** The whole file: the controller read it with the per-file limit already enforced while it streamed in. `undefined` when the request had none. */
  readonly content: Uint8Array | undefined;
}

export interface UploadAttachmentDeps {
  readonly tickets: TicketRepository;
  readonly access: TicketAccessPolicy;
  readonly attachments: AttachmentRepository;
  readonly store: AttachmentStore;
  readonly scanner: MalwareScanner;
  readonly scheduler: Scheduler;
  readonly contexts: DomainContextFactory;
  readonly limits: AttachmentLimitsConfig;
  /** The allowlist of the installation (ADR-0049 §3): the default types plus the ones it added. */
  readonly allowedTypes: readonly AttachmentType[];
}

export type UploadAttachmentError =
  | TicketNotFoundError
  | TicketNotModifiableError
  | AttachmentUploadNotAllowedError
  | InvalidAttachmentError
  | AttachmentTooLargeError
  | AttachmentTypeNotAllowedError
  | AttachmentScanUnavailableError;

/**
 * An agent uploads a file for a message they are about to write (ADR-0049 §1): stored PENDING, tied to them and to the ticket, until the note or the reply
 * that carries it links it in its own transaction. Whoever may write an internal note on the ticket may upload (the owner team, a supervisor of the
 * product, its current assignee: ADR-0063 §7); a customer is refused and anybody else is told the ticket does not exist.
 *
 * The type is the content's (ADR-0049 §3): sniffed from the bytes, checked against the name and the allowlist; executables, scripts, macros, HTML and SVG are
 * refused whatever they are called. The optional scanner runs before it is stored (`NOT_SCANNED` without one); one that does not
 * answer refuses the upload, to retry it (ADR-0193 §2). The cleanup task of the organization is
 * scheduled with it (one at a time), so an upload nobody links is deleted after a day.
 */
export class UploadAttachment {
  constructor(private readonly deps: UploadAttachmentDeps) {}

  async execute(command: UploadAttachmentCommand): Promise<Result<UploadedAttachment, UploadAttachmentError>> {
    const { tickets, access, attachments, store, scanner, scheduler, contexts, limits } = this.deps;
    const loaded = await loadTicket(tickets, command.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    const viewer = access.workerOf(command.actor, ticket); // ADR-0063 §7: its current assignee too
    if (viewer.isNone()) return Err(new TicketNotFoundError());
    if (viewer.unwrap() !== 'AGENT' || command.actor.type !== 'AGENT') return Err(new AttachmentUploadNotAllowedError());
    if (ticket.frozen) return Err(new TicketNotModifiableError('FROZEN')); // ADR-0191 §5: no message will carry it

    const checked = checkUpload(command.filename, command.content, { limits, allowedTypes: this.deps.allowedTypes });
    if (checked.isErr()) return checked;
    const { content, type } = checked.unwrap();
    const ctx = contexts.create({ actor: command.actor });
    const id = ctx.nextId();
    const scanned = await scanUpload(scanner, content, id);
    if (scanned.isErr()) return scanned;
    const scanStatus = scanned.unwrap();

    const agentId = command.actor.agentId;
    return storePendingUpload({ attachments, store, scheduler }, ctx, { id, content, type, scanStatus }, (stored) =>
      Attachment.upload({ id, ticketId: ticket.id, agentId, filename: command.filename, type, size: stored.size, sha256: stored.sha256, scanStatus, uploadedAt: ctx.now }, limits),
    );
  }
}
