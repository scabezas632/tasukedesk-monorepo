import { AttachmentNotFoundError, isServableScan } from '../../shared/kernel/attachment-file.js';
import type { AttachmentTooLargeError, ScanStatus, TooManyAttachmentsError } from '../../shared/kernel/attachment-file.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
// The 409 a held-back file is for a ticket's too (ADR-0049 §5): one code, one row of the Problem Details table.
import { AttachmentNotAvailableError } from '../../ticketing/domain/ticketing.errors.js';
import { CannedResponseArchivedError, CannedResponseNotAllowedError, CannedResponseNotFoundError } from '../domain/canned-response.errors.js';
import type { InvalidCannedResponseError } from '../domain/canned-response.errors.js';
import { CannedResponseAttachment } from '../domain/canned-response-attachment.js';
import type { CannedResponse } from '../domain/canned-response.js';
import { CannedResponseChange, deleteFileBytes } from './canned-response-administration.js';
import type { AccessError, CannedResponseAdministrationDeps, CannedResponseCommand, SaveError } from './canned-response-administration.js';
import type { CannedResponseFileRefusal } from './ports/canned-response-file.store.js';

export interface AddCannedResponseAttachmentCommand extends CannedResponseCommand {
  /** The name the person gave the file. Personal data: it only reaches the `pii` of the row. */
  readonly filename: string;
  /** The whole file, read with the per-file limit enforced while it streamed in; `undefined` when the request had none. */
  readonly content: Uint8Array | undefined;
}

export interface UploadedCannedResponseAttachment {
  readonly attachmentId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  readonly scanStatus: ScanStatus;
}

export type AddCannedResponseAttachmentError = AccessError | CannedResponseArchivedError | TooManyAttachmentsError | AttachmentTooLargeError | CannedResponseFileRefusal | SaveError;

/**
 * ADR-0078 §7: a file of a quick reply, uploaded by whoever manages the reply (the same rule as editing it). The access, the archive and the limits (10 files and
 * 18 MB together, those of one reply that goes out) are checked before any byte is kept; then the store checks the file with the rules of ADR-0049 and keeps it;
 * then the reply takes it and its row is written in one unit of work. A unit of work that fails (a lost race on the reply, the limits reached meanwhile) deletes
 * the bytes it kept, so no bytes stay that no row names.
 */
export class AddCannedResponseAttachment {
  constructor(private readonly deps: CannedResponseAdministrationDeps) {}

  async execute(command: AddCannedResponseAttachmentCommand): Promise<Result<UploadedCannedResponseAttachment, AddCannedResponseAttachmentError>> {
    const { fileStore, fileLimits, contexts } = this.deps;
    const found = await this.manageable(command);
    if (found.isErr()) return found;
    const ctx = contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The limits before the bytes: a file that cannot fit is never stored. The aggregate checks them again with the size the store measured.
    const early = found.unwrap().attach({ id: ctx.nextId(), size: command.content?.length ?? 0 }, fileLimits, ctx);
    if (early.isErr()) return early;
    const id = ctx.nextId();
    const stored = await fileStore.put(ctx.tenantId, id, command.filename, command.content);
    if (stored.isErr()) return stored;
    const file = stored.unwrap();
    const outcome = await this.keep(command, ctx, id, file).catch(async (error: unknown) => {
      await fileStore.delete(ctx.tenantId, id).catch(() => undefined); // the row never existed: its bytes must not stay behind
      throw error;
    });
    if (outcome.isErr()) {
      await fileStore.delete(ctx.tenantId, id);
      return outcome;
    }
    return Ok({ attachmentId: id, filename: file.filename, contentType: file.contentType, size: file.size, scanStatus: file.scanStatus });
  }

  /** The reply, for whoever manages it: 404 to whoever does not see it, 403 to whoever sees it without managing it (ADR-0078 §2, §9). */
  private async manageable(command: CannedResponseCommand): Promise<Result<CannedResponse, AccessError | CannedResponseArchivedError>> {
    const found = await this.deps.replies.findById(command.cannedResponseId);
    if (found.isNone()) return Err(new CannedResponseNotFoundError());
    const reply = found.unwrap();
    if (!this.deps.policy.canSee(command.actor, reply.productId, reply.owner)) return Err(new CannedResponseNotFoundError());
    if (!this.deps.policy.canManage(command.actor, reply.productId, reply.owner)) return Err(new CannedResponseNotAllowedError());
    return reply.isArchived ? Err(new CannedResponseArchivedError()) : Ok(reply);
  }

  /** The reply (read again, as it is now) takes the file and its row is written, in one unit of work. */
  private keep(command: AddCannedResponseAttachmentCommand, ctx: DomainContext, id: string, file: { readonly filename: string; readonly type: string; readonly size: number; readonly sha256: string; readonly scanStatus: ScanStatus }) {
    return this.deps.unitOfWork.run(async (): Promise<Result<void, AddCannedResponseAttachmentError>> => {
      const found = await this.manageable(command);
      if (found.isErr()) return found;
      const reply = found.unwrap();
      const attached = reply.attach({ id, size: file.size }, this.deps.fileLimits, ctx);
      if (attached.isErr()) return attached;
      const saved = await this.deps.replies.save(reply);
      if (saved.isErr()) return saved;
      await this.deps.files.add(
        CannedResponseAttachment.fromSnapshot({ id, cannedResponseId: reply.id, filename: file.filename, type: file.type, size: file.size, sha256: file.sha256, scanStatus: file.scanStatus, uploadedBy: uploaderOf(command), uploadedAt: ctx.now }),
      );
      return Ok(undefined);
    });
  }
}

/** Who uploaded: an agent (the only one who manages a reply, ADR-0078 §2). */
function uploaderOf(command: CannedResponseCommand): string {
  if (command.actor.type !== 'AGENT') throw new Error('Only an agent manages a quick reply'); // the policy refused anybody else already
  return command.actor.agentId;
}

export interface RemoveCannedResponseAttachmentCommand extends CannedResponseCommand {
  /** The caller's text: it arrives in a path. */
  readonly attachmentId: string;
}

export type RemoveCannedResponseAttachmentError = AccessError | CannedResponseArchivedError | AttachmentNotFoundError | InvalidCannedResponseError | SaveError;

/**
 * ADR-0078 §7: removes one of a quick reply's files, by whoever manages the reply. Its row goes in the reply's unit of work, its bytes once that committed (a store
 * that fails then is logged by id). A file of another reply is "not found". Copies already inserted in tickets are theirs and stay.
 */
export class RemoveCannedResponseAttachment extends CannedResponseChange<RemoveCannedResponseAttachmentCommand, CannedResponseArchivedError | AttachmentNotFoundError | InvalidCannedResponseError> {
  override async execute(command: RemoveCannedResponseAttachmentCommand): Promise<Result<void, RemoveCannedResponseAttachmentError>> {
    let removed: { readonly cannedResponseId: string; readonly attachmentId: string } | undefined;
    const outcome = await this.change(command, async (reply) => {
      const attachmentId = canonicalUuid(command.attachmentId) ?? command.attachmentId; // detach accepted it: an id, in any letter case
      await this.deps.files.remove([attachmentId]);
      removed = { cannedResponseId: reply.id, attachmentId };
    });
    if (outcome.isOk() && removed !== undefined) await deleteFileBytes(this.deps, command.actor.tenantId, removed.cannedResponseId, [removed.attachmentId]);
    return outcome;
  }

  protected decide(reply: CannedResponse, command: RemoveCannedResponseAttachmentCommand, ctx: DomainContext): Result<void, CannedResponseArchivedError | AttachmentNotFoundError | InvalidCannedResponseError> {
    return reply.detach(command.attachmentId, ctx);
  }

  protected check(): Promise<Result<void, never>> {
    return Promise.resolve(Ok(undefined));
  }
}

export interface OpenCannedResponseAttachmentQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly cannedResponseId: string;
  /** The caller's text: it arrives in a path. */
  readonly attachmentId: string;
}

/** A quick reply's file to send to whoever may read the reply: its facts and its bytes, as a stream. */
export interface CannedResponseAttachmentDownload {
  /** PERSONAL DATA: the name the person gave it, for the `Content-Disposition` of the answer only. */
  readonly filename: string;
  readonly contentType: string;
  readonly size: number;
  /** A raster image a browser shows: the only kind the panel may preview inline (ADR-0049 §4). */
  readonly inlinable: boolean;
  readonly content: AsyncIterable<Uint8Array>;
}

export type OpenCannedResponseAttachmentError = CannedResponseNotFoundError | AttachmentNotFoundError | AttachmentNotAvailableError;

/**
 * ADR-0078 §7: the preview and the download of a quick reply's own file, for whoever reads the reply (the same rule as seeing it, which covers whoever uses it and
 * whoever manages it; archived replies included, their page still lists them). 404 to whoever does not see the reply, and for a file that is not one of its
 * own; 409 for a file the scanner holds back (`PENDING`, `INFECTED`: ADR-0049 §5), never served. The bytes come from the store of the organization, never from a
 * URL; a row whose bytes are gone is a fault (500), not an outcome.
 */
export class OpenCannedResponseAttachment {
  constructor(private readonly deps: Pick<CannedResponseAdministrationDeps, 'replies' | 'policy' | 'files' | 'fileStore'>) {}

  async execute(query: OpenCannedResponseAttachmentQuery): Promise<Result<CannedResponseAttachmentDownload, OpenCannedResponseAttachmentError>> {
    const found = await this.deps.replies.findById(query.cannedResponseId);
    if (found.isNone()) return Err(new CannedResponseNotFoundError());
    const reply = found.unwrap();
    if (!this.deps.policy.canSee(query.actor, reply.productId, reply.owner)) return Err(new CannedResponseNotFoundError());
    const attachmentId = canonicalUuid(query.attachmentId);
    if (attachmentId === undefined) return Err(new AttachmentNotFoundError());
    const file = (await this.deps.files.listOf([reply.id])).find((candidate) => candidate.id === attachmentId);
    if (file === undefined) return Err(new AttachmentNotFoundError());
    const facts = file.toSnapshot();
    if (!isServableScan(facts.scanStatus)) return Err(new AttachmentNotAvailableError());
    const opened = await this.deps.fileStore.open(query.actor.tenantId, facts.id, facts.type);
    if (opened.isNone()) throw new Error('The store has no content for a quick reply file it should hold'); // a lost object, not an outcome: 500
    const { contentType, inlinable, content } = opened.unwrap();
    return Ok({ filename: facts.filename, contentType, size: facts.size, inlinable, content });
  }
}
