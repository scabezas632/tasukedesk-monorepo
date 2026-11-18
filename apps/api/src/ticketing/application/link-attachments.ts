import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { checkMessageAttachments } from '../domain/attachment.js';
import type { Attachment, AttachmentLimitsConfig, CustomerMessageTarget } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { AttachmentNotAvailableError, AttachmentNotFoundError, InvalidMessageMarkdownError, TooManyAttachmentsError } from '../domain/ticketing.errors.js';
import type { AttachmentTooLargeError } from '../domain/ticketing.errors.js';

/** What a note or a reply needs to link files: the store of their rows and the limits of the installation (ADR-0049 §2). */
export interface MessageAttachments {
  readonly attachments: AttachmentRepository;
  readonly limits: AttachmentLimitsConfig;
}

export type LinkAttachmentsError = AttachmentNotFoundError | AttachmentNotAvailableError | TooManyAttachmentsError | AttachmentTooLargeError;

/**
 * The ids a message is asked to carry, each once and canonical, in the order given; `undefined` when one is not an id (it names no file, so the caller
 * answers "not found" without asking a store of BSON UUIDs).
 */
export function attachmentIdsOf(values: readonly string[] | undefined): string[] | undefined {
  const ids: string[] = [];
  for (const value of values ?? []) {
    const id = canonicalUuid(value);
    if (id === undefined) return undefined;
    if (!ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Links the pending uploads `attachmentIds` to `messageId`, which `agentId` writes on `ticketId` (ADR-0049 §1): called INSIDE the unit of work that saves the
 * message, so the message and its files commit together, and an `Err` rolls both back. Each file must exist (else "not found"), be a pending upload of this
 * agent on this ticket that the scanner did not hold back (else "not available"), and together they keep within the count and the total of the direction.
 * The link itself is a conditional update: a file another message (or the cleanup) took at the same moment is "not available" too.
 */
export async function linkAttachments(
  files: MessageAttachments,
  attachmentIds: readonly string[],
  target: { readonly messageId: string; readonly ticketId: string; readonly agentId: string; readonly direction: 'OUTBOUND' | 'INBOUND' },
): Promise<Result<readonly Attachment[], LinkAttachmentsError>> {
  return linkEach(files, attachmentIds, target.direction, (attachment) => attachment.linkTo(target.messageId, target));
}

/**
 * ADR-0111 §1-§2: links the pending uploads `attachmentIds` of the contact `contactId` to their message `messageId`, PUBLIC and inbound, on the ticket
 * `ticketId` that received it (the one written on, or its follow-up), in the unit of work that saves the message. Each file must exist (else "not found") and
 * be a pending upload of THIS contact in THIS product (or through THIS group, ADR-0116 §9) that the scanner did not hold back (else "not available": nobody learns whose it is), and together they
 * keep within the inbound count and total of an e-mail.
 */
export async function linkCustomerAttachments(
  files: MessageAttachments,
  attachmentIds: readonly string[],
  target: CustomerMessageTarget & { readonly messageId: string },
): Promise<Result<readonly Attachment[], LinkAttachmentsError>> {
  const { messageId, ...by } = target;
  return linkEach(files, attachmentIds, 'INBOUND', (attachment) => attachment.linkToCustomerMessage(messageId, by));
}

async function linkEach(
  files: MessageAttachments,
  attachmentIds: readonly string[],
  direction: 'OUTBOUND' | 'INBOUND',
  linkTo: (attachment: Attachment) => Result<void, AttachmentNotAvailableError>,
): Promise<Result<readonly Attachment[], LinkAttachmentsError>> {
  if (attachmentIds.length === 0) return Ok([]);
  if (attachmentIds.length > files.limits.maxFilesPerMessage) return Err(new TooManyAttachmentsError());
  const found = await files.attachments.findByIds(attachmentIds);
  const ordered = attachmentIds.map((id) => found.find((attachment) => attachment.id === id));
  if (ordered.some((attachment) => attachment === undefined)) return Err(new AttachmentNotFoundError());
  const linked = ordered as Attachment[];
  for (const attachment of linked) {
    const link = linkTo(attachment);
    if (link.isErr()) return link;
  }
  const total = checkMessageAttachments(linked, direction, files.limits);
  if (total.isErr()) return total;
  for (const attachment of linked) {
    if (!(await files.attachments.link(attachment))) return Err(new AttachmentNotAvailableError());
  }
  return Ok(linked);
}

/**
 * ADR-0087 §2: every file a markdown body shows inline (`imageIds`, all among the files of the message: the message checked it) is a raster image a browser
 * draws; a PDF or a HEIC photo may only be named inline. Asked before anything is written, of the author's own uploads on the ticket only: any other file is
 * left to the link, which answers "not available" for all of them, so that nobody learns what kind of file another agent uploaded.
 */
export async function checkInlineImages(
  attachments: AttachmentRepository | undefined,
  imageIds: readonly string[],
  by: { readonly ticketId: string; readonly agentId: string },
): Promise<Result<void, InvalidMessageMarkdownError>> {
  if (imageIds.length === 0) return Ok(undefined);
  if (attachments === undefined) throw new Error('A message with files was wired without attachments');
  const own = (await attachments.findByIds(imageIds)).filter((attachment) => {
    const file = attachment.toSnapshot();
    return file.ticketId === by.ticketId && file.uploadedBy === by.agentId;
  });
  return own.every((attachment) => attachment.showsInline) ? Ok(undefined) : Err(new InvalidMessageMarkdownError('ATTACHMENT_NOT_INLINE_IMAGE'));
}
