import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { checkMarkdownBody, literalMarkdownOf, MAX_MARKDOWN_BODY } from '../../shared/kernel/message-body.js';
import type { LiteralBodyPart, MessageBodyFormat } from '../../shared/kernel/message-body.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { Attachment, attachmentNameOf } from '../domain/attachment.js';
import type { ScanStatus } from '../domain/attachment.js';
import { classifyAttachment, INLINE_ATTACHMENT_TYPES, MEDIA_TYPE_OF } from '../domain/attachment-type.js';
import type { AttachmentType } from '../domain/attachment-type.js';
import type { LinkMark } from '../domain/message.js';
import { importedExternalId } from '../domain/ticket.js';
import type { ImportSystem } from '../domain/ticket-vocabulary.js';
import { expireTaskOf } from './attachment-expiry.js';
import type { ImportAttachmentSource } from './ports/import-attachment.source.js';
import type { ImportedAttachmentRef, ImportedBodyPart, ImportedCommentRecord } from './ports/ticket-import.source.js';
import { NO_TEXT } from './receive-email.js';
import type { InboundFileHandling } from './receive-email.js';
import { scanHeldTaskOf, scanOrHold } from './scan-held-attachments.js';
import type { ScanRound } from './scan-held-attachments.js';
import { sniffAttachment } from './sniff-attachment.js';

/**
 * The uploader of a file whose comment has an `IMPORTED` author: nobody of this organization, a fixed id no agent or contact ever has. It only decides who may
 * see a PENDING upload, and an imported file is linked at once. It is an RFC 9562 UUID (version 4, variant 10): the store's UUID type refuses the nil UUID,
 * which until 0.9.1 failed every such file and rolled its whole ticket back. Never change it: stored rows carry it.
 */
export const IMPORTED_UPLOADER = '00000000-0000-4000-8000-000000000000';

/** Why a file of a comment written was not imported (ADR-0078 §8, ADR-0049 §2-3): the source did not hand it over, it is empty, over the limits or of a refused type. */
export type ImportAttachmentSkipReason = 'unavailable' | 'empty' | 'too_large' | 'too_many' | 'type_not_allowed' | 'macros';

/** A file the operator's report names as not imported. PERSONAL DATA: the file name, for the report only, never a log line. */
export interface SkippedImportAttachment {
  readonly commentSourceId: string;
  readonly fileName: string;
  readonly reason: ImportAttachmentSkipReason;
}

/** A file whose bytes are in the store: what its row needs once its message is written, and its id at the source, which a comment's layout names it by. */
export interface KeptImportFile {
  readonly sourceId: string;
  readonly id: string;
  readonly filename: string;
  readonly type: AttachmentType;
  readonly size: number;
  readonly sha256: string;
  readonly scanStatus: ScanStatus;
}

/** What a pass stored so far: the files it reported, and the ids of the bytes it put in the store, which no message took until its transaction commits. */
export interface StoredImportFiles extends ScanRound {
  readonly skipped: SkippedImportAttachment[];
  readonly ids: string[];
}

/** The files a message carries already, which count for the limits of the ones added to it (ADR-0106 §3); none for a message being written. */
export interface CarriedFiles {
  readonly files: number;
  readonly bytes: number;
}

const NOTHING_CARRIED: CarriedFiles = Object.freeze({ files: 0, bytes: 0 });

/** The stored files of one message, and who uploaded them: the author, or `IMPORTED_UPLOADER` for one who is nobody here. */
export interface ImportedFileLink {
  readonly messageId: string;
  readonly uploaderId: string;
  readonly files: readonly KeptImportFile[];
}

/**
 * The files of imported comments (ADR-0078 §8), shared by the import and the re-sync (ADR-0106 §3): downloaded from the source and checked as an e-mail's are
 * (ADR-0048 §6, ADR-0049 §2-3), stored before the transaction, linked to their message inside it, and forgotten when no message took them.
 */
export class ImportFiles {
  constructor(
    private readonly files: InboundFileHandling,
    private readonly source: ImportAttachmentSource,
    private readonly unitOfWork: UnitOfWork,
  ) {}

  /**
   * The files `refs` of the comment `commentSourceId`, in order: per message, the count, each file's size (one the source declares over the limit is never
   * downloaded) and the total of an inbound message, the type by content; then scanned and stored. The files the message `carried` count for the count and the
   * total. A file that is not kept is reported in `stored`; the ids of the bytes stored are added to it before each write, so a fault still forgets them.
   */
  async storeOf(tenantId: TenantId, commentSourceId: string, refs: readonly ImportedAttachmentRef[], ctx: DomainContext, stored: StoredImportFiles, carried: CarriedFiles = NOTHING_CARRIED): Promise<KeptImportFile[]> {
    const { store, scanner, limits, allowedTypes } = this.files;
    const kept: KeptImportFile[] = [];
    let total = carried.bytes;
    for (const ref of refs) {
      const skip = (reason: ImportAttachmentSkipReason): void => void stored.skipped.push({ commentSourceId, fileName: ref.fileName, reason });
      if (carried.files + kept.length >= limits.maxFilesPerMessage) skip('too_many');
      else if (ref.size > limits.maxFileBytes) skip('too_large');
      else {
        const downloaded = await this.source.open(ref);
        const content = downloaded.isOk() ? downloaded.unwrap() : undefined;
        const filename = attachmentNameOf(ref.fileName) ?? 'adjunto';
        const fits = content !== undefined && content.length > 0 && content.length <= limits.maxFileBytes && total + content.length <= limits.maxInboundMessageBytes;
        const type = fits ? classifyAttachment(sniffAttachment(content, allowedTypes), filename, allowedTypes) : undefined;
        if (content === undefined) skip('unavailable');
        else if (content.length === 0) skip('empty');
        else if (type === undefined) skip('too_large');
        else if (type.isErr()) skip(type.unwrapErr().reason === 'MACROS' ? 'macros' : 'type_not_allowed');
        else {
          const id = ctx.nextId();
          const scanStatus = await scanOrHold(scanner, { id, content }, stored);
          stored.ids.push(id); // before the write: a fault while writing still deletes what it left
          const written = await store.put({ tenantId, attachmentId: id }, [content], { contentType: MEDIA_TYPE_OF[type.unwrap()] }); // the type its bytes show, never the one the source declares
          kept.push({ sourceId: ref.sourceId, id, filename, type: type.unwrap(), size: written.size, sha256: written.sha256, scanStatus });
          total += content.length;
        }
      }
    }
    return kept;
  }

  /**
   * The dry run of `storeOf` (ADR-0106 §1, ADR-0109 §6): the same limits of a message on the sizes the source declares, downloading nothing. A file within
   * them counts as kept, since its bytes and its type are only known once downloaded; one over them is reported as `storeOf` reports it.
   */
  previewOf(commentSourceId: string, refs: readonly ImportedAttachmentRef[], carried: CarriedFiles = NOTHING_CARRIED): { readonly kept: readonly ImportedAttachmentRef[]; readonly skipped: readonly SkippedImportAttachment[] } {
    const { limits } = this.files;
    const skipped: SkippedImportAttachment[] = [];
    const kept: ImportedAttachmentRef[] = [];
    let total = carried.bytes;
    for (const ref of refs) {
      const skip = (reason: ImportAttachmentSkipReason): void => void skipped.push({ commentSourceId, fileName: ref.fileName, reason });
      if (carried.files + kept.length >= limits.maxFilesPerMessage) skip('too_many');
      else if (ref.size > limits.maxFileBytes || total + ref.size > limits.maxInboundMessageBytes) skip('too_large');
      else {
        kept.push(ref);
        total += ref.size;
      }
    }
    return { kept, skipped };
  }

  /**
   * The rows of the stored files, each LINKED to its message as it is written (ADR-0049, as an e-mail's), and the organization's daily expiry (ADR-0072 §7).
   * Each row remembers the file's id at the source `system`, namespaced by it (ADR-0109 §1: `zendesk:<id>`), so a re-sync knows which files a message has. A
   * file whose id cannot be one is never stored: a row without it would leave its message out of every re-sync of files. The source never hands one over
   * (an id of Zendesk is a safe integer), so it is a bug of ours, thrown before any row is written; the unit of work rolls the ticket back.
   */
  async link(ticketId: string, system: ImportSystem, links: readonly ImportedFileLink[], ctx: DomainContext): Promise<void> {
    const rows: Attachment[] = [];
    for (const { messageId, uploaderId, files } of links) {
      for (const file of files) {
        const externalId = importedExternalId(system, file.sourceId);
        if (externalId === undefined) throw new Error('An imported file has no id at its source'); // never its id nor its name in the message
        // ADR-0078 §8, ADR-0106 §7: the retention of a file counts from when it is stored, not from when the comment was written.
        const row = Attachment.received({ ...file, ticketId, messageId, contactId: uploaderId, receivedAt: ctx.now, derived: false, externalId }, this.files.limits);
        if (row.isErr()) throw row.unwrapErr(); // checked before storing: a bug of ours
        rows.push(row.unwrap());
      }
    }
    for (const row of rows) await this.files.attachments.add(row);
    if (rows.length > 0) await this.files.scheduler.schedule(expireTaskOf(ctx.now)); // joins the unit of work of the messages
    if (rows.some((row) => row.isHeldByScan)) await this.files.scheduler.schedule(scanHeldTaskOf(ctx.now)); // so does this one
  }

  /** Runs the transaction; the stored bytes no message took (an `Err` or a fault) are deleted. */
  async forgettingOnFailure<T, E>(tenantId: TenantId, stored: Pick<StoredImportFiles, 'ids'>, work: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
    let saved: Result<T, E>;
    try {
      saved = await this.unitOfWork.run(work);
    } catch (error) {
      await this.forget(tenantId, stored.ids);
      throw error;
    }
    if (saved.isErr()) await this.forget(tenantId, stored.ids);
    return saved;
  }

  /** The bytes of files no message took: removed, best effort; the cleanup of the store is the backstop (as `ReceiveEmail`). */
  async forget(tenantId: TenantId, attachmentIds: readonly string[]): Promise<void> {
    for (const attachmentId of attachmentIds) await this.files.store.delete({ tenantId, attachmentId }).catch(() => undefined);
  }
}

/**
 * The body of an imported comment. ADR-0105 §4: MARKDOWN when its layout places at least one image that was kept and that a browser draws inline (PNG, JPEG,
 * GIF, WEBP), each where it stood and the text escaped to read literally; else, or when that markdown passes the limit of a MARKDOWN body or the check of the
 * subset, its PLAIN text with the images listed under it: a ticket is never refused for it. ADR-0049 §7: a PLAIN body may have no text when files go with it;
 * one whose files were all refused says so, as an e-mail's does. No text and no files at all is refused. ADR-0108 §5: a PLAIN body that is the comment's text
 * carries its link marks; a MARKDOWN one writes its links as links of the subset. `carried`: how many files the message has already
 * (a re-sync, ADR-0106 §3), which are files that go with it too.
 */
export function importedBodyOf(
  record: ImportedCommentRecord,
  files: readonly KeptImportFile[],
  carried = 0,
): { readonly body: string; readonly bodyFormat: MessageBodyFormat; readonly links?: readonly LinkMark[] } {
  const markdown = record.layout === undefined ? undefined : markdownOf(record.layout, files);
  if (markdown !== undefined) return { body: markdown, bodyFormat: 'MARKDOWN' };
  if (record.body.trim() === '' && record.attachments.length > 0 && files.length + carried === 0) return { body: NO_TEXT, bodyFormat: 'PLAIN' };
  const links = record.links ?? [];
  return { body: record.body, bodyFormat: 'PLAIN', ...(links.length === 0 ? {} : { links }) };
}

/** What the ticket's excerpt reads of an imported comment (ADR-0039): its text, or the no-text placeholder for one with files and no text, as an e-mail's preview. */
export function importedExcerptSourceOf(record: ImportedCommentRecord): string {
  return record.body.trim() === '' && record.attachments.length > 0 ? NO_TEXT : record.body;
}

/**
 * The layout as markdown, with only its images that were kept and that a browser draws inline (any other leaves nothing in the text and, when kept, stays
 * listed under the message), each by the stored file's id and its alt, or its name when the alt is blank. `undefined` when no image is left, or when the
 * markdown does not fit: what `Message.import` would refuse is never handed to it.
 */
function markdownOf(layout: readonly ImportedBodyPart[], files: readonly KeptImportFile[]): string | undefined {
  const drawn = new Map(files.filter((file) => INLINE_ATTACHMENT_TYPES.includes(file.type)).map((file) => [file.sourceId, file]));
  const parts = layout.flatMap((part): LiteralBodyPart[] => {
    if (part.kind === 'TEXT') return [{ type: 'text', value: part.text }];
    if (part.kind === 'LINK') return [{ type: 'link', value: part.text, href: part.href }];
    const file = drawn.get(part.sourceId);
    return file === undefined ? [] : [{ type: 'image', attachmentId: file.id, alt: part.alt.trim() === '' ? file.filename : part.alt }];
  });
  if (!parts.some((part) => part.type === 'image')) return undefined;
  const markdown = literalMarkdownOf(parts);
  return markdown.length <= MAX_MARKDOWN_BODY && checkMarkdownBody(markdown, files.map((file) => file.id)).isOk() ? markdown : undefined;
}
