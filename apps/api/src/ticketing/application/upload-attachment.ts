import type { Scheduler } from '../../shared/application/scheduler.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { Attachment, AttachmentState, attachmentNameOf } from '../domain/attachment.js';
import type { AttachmentLimitsConfig, ScanStatus } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { classifyAttachment, MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { AttachmentTooLargeError, AttachmentUploadNotAllowedError, InvalidAttachmentError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { AttachmentTypeNotAllowedError } from '../domain/ticketing.errors.js';
import { loadTicket } from './load-ticket.js';
import { expireTaskOf } from './attachment-expiry.js';
import { purgeTaskOf } from './pending-attachments-purge.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { MalwareScanner } from './ports/malware.scanner.js';
import { sniffAttachment } from './sniff-attachment.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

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

export interface UploadedAttachment {
  readonly attachmentId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  readonly scanStatus: ScanStatus;
}

export type UploadAttachmentError = TicketNotFoundError | AttachmentUploadNotAllowedError | InvalidAttachmentError | AttachmentTooLargeError | AttachmentTypeNotAllowedError;

/**
 * An agent uploads a file for a message they are about to write (ADR-0049 §1): stored PENDING, tied to them and to the ticket, until the note or the reply
 * that carries it links it in its own transaction. Whoever may write an internal note on the ticket may upload (the owner team, a supervisor of the
 * product, its current assignee: ADR-0063 §7); a customer is refused and anybody else is told the ticket does not exist.
 *
 * The type is the content's (ADR-0049 §3): sniffed from the bytes, checked against the name and the allowlist; executables, scripts, macros, HTML and SVG are
 * refused whatever they are called. The optional scanner runs before it is stored (`NOT_SCANNED` without one). The cleanup task of the organization is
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

    const content = command.content;
    if (content === undefined) return Err(new InvalidAttachmentError('FILE_MISSING'));
    if (attachmentNameOf(command.filename) === undefined) return Err(new InvalidAttachmentError('FILENAME'));
    if (content.length === 0) return Err(new InvalidAttachmentError('EMPTY'));
    if (content.length > limits.maxFileBytes) return Err(new AttachmentTooLargeError('FILE'));
    const type = classifyAttachment(sniffAttachment(content), command.filename, this.deps.allowedTypes);
    if (type.isErr()) return type;
    const scanStatus = await scanner.scan(content);

    const ctx = contexts.create({ actor: command.actor });
    const id = ctx.nextId();
    const key = { tenantId: ctx.tenantId, attachmentId: id };
    const stored = await store.put(key, [content], { contentType: MEDIA_TYPE_OF[type.unwrap()] });
    const created = Attachment.upload({ id, ticketId: ticket.id, agentId: command.actor.agentId, filename: command.filename, type: type.unwrap(), size: stored.size, sha256: stored.sha256, scanStatus, uploadedAt: ctx.now }, limits);
    if (created.isErr()) {
      await store.delete(key);
      return created;
    }
    const attachment = created.unwrap();
    try {
      await attachments.add(attachment);
    } catch (error) {
      await store.delete(key).catch(() => undefined); // the row never existed: its bytes must not stay behind
      throw error;
    }
    await scheduler.schedule(purgeTaskOf(ctx.now));
    await scheduler.schedule(expireTaskOf(ctx.now)); // ADR-0072 §7: the daily expiry of the organization, once it has files (it only reports until a save)
    const row = attachment.toSnapshot();
    if (row.state === AttachmentState.EXPIRED) throw new Error('A new upload is never expired');
    return Ok({ attachmentId: id, filename: row.filename, contentType: attachment.contentType, size: row.size, scanStatus });
  }
}
