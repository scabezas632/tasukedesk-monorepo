import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { FileCategory } from '../../shared/kernel/file-category.js';
import { checkFieldAttachments, checkMessageAttachments, customerLimitsOf } from '../domain/attachment.js';
import type { Attachment, AttachmentLimitsConfig, CustomerMessageTarget } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { checkFieldFileCategories } from '../domain/custom-field-files.js';
import { AttachmentNotAvailableError, AttachmentNotFoundError, CustomFieldInvalidError, InvalidMessageMarkdownError, TooManyAttachmentsError } from '../domain/ticketing.errors.js';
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
 * be a pending upload of THIS contact in THIS product (or through THIS group, ADR-0116 §9), else "not available": nobody learns whose it is. One the scanner holds
 * back is linked too, and served to nobody (ADR-0194 §2). Together they keep within the inbound count and total of an e-mail (ADR-0162 §1).
 */
export async function linkCustomerAttachments(
  files: MessageAttachments,
  attachmentIds: readonly string[],
  target: CustomerMessageTarget & { readonly messageId: string },
): Promise<Result<readonly Attachment[], LinkAttachmentsError>> {
  const { messageId, ...by } = target;
  return linkEach({ ...files, limits: customerLimitsOf(files.limits) }, attachmentIds, 'INBOUND', (attachment) => attachment.linkToCustomerMessage(messageId, by));
}

/** ADR-0143 §6: the files a customer gives one `FILE` field of the ticket they open: the field, its key (what an error names), the ids (canonical, distinct) and its categories. */
export interface FieldFiles {
  readonly customFieldId: string;
  readonly key: string;
  readonly attachmentIds: readonly string[];
  /** The categories the field accepts; empty: any type the installation allows. */
  readonly accepts: readonly FileCategory[];
}

export type LinkFieldAttachmentsError = LinkAttachmentsError | CustomFieldInvalidError;

/**
 * ADR-0143 §3, §5, §6: links the pending uploads of the contact (`target`) that they gave the `FILE` fields `fields` of the ticket they open, to their first
 * message `messageId` AND to the field, in the unit of work that saves the ticket (the same rules as `linkCustomerAttachments`: the same owner and
 * product or group, held by the scanner or not). Apart from the message's own limits, the files of all the fields together keep within the quota of the fields (`maxFieldFiles`,
 * `maxFieldBytes`; the caller says the ids are distinct and of no other field or file of the message, `duplicatedFieldFiles`). Everything is checked before
 * anything is written, in this order: they exist ("not found"), they are the contact's ("not available": nobody learns whose a file is, nor its type), each
 * is of a category its field accepts (`CUSTOM_FIELD_INVALID` naming the key), the quota; then each is linked by a conditional update, so one another message
 * or the cleanup took at the same moment is "not available" and the whole unit rolls back.
 */
export async function linkCustomerFieldAttachments(
  files: MessageAttachments,
  fields: readonly FieldFiles[],
  target: CustomerMessageTarget & { readonly messageId: string },
): Promise<Result<readonly Attachment[], LinkFieldAttachmentsError>> {
  const { messageId, ...by } = target;
  const ids = fields.flatMap((field) => field.attachmentIds);
  if (ids.length === 0) return Ok([]);
  if (ids.length > files.limits.maxFieldFiles) return Err(new TooManyAttachmentsError());
  const found = await files.attachments.findByIds(ids);
  const ordered = fields.map((field) => field.attachmentIds.map((id) => found.find((attachment) => attachment.id === id)));
  if (ordered.some((inField) => inField.some((attachment) => attachment === undefined))) return Err(new AttachmentNotFoundError());
  const inFields = ordered as Attachment[][];
  for (const [index, field] of fields.entries()) {
    for (const attachment of inFields[index] as Attachment[]) {
      const link = attachment.linkToCustomerMessage(messageId, by, field.customFieldId);
      if (link.isErr()) return link;
    }
  }
  const wrongCategory = checkFieldFileCategories(fields.map((field, index) => ({ key: field.key, accepts: field.accepts, categories: (inFields[index] as Attachment[]).map((attachment) => attachment.category) })));
  if (wrongCategory.length > 0) return Err(new CustomFieldInvalidError(wrongCategory));
  const all = inFields.flat();
  const quota = checkFieldAttachments(all, files.limits);
  if (quota.isErr()) return quota;
  for (const attachment of all) {
    if (!(await files.attachments.link(attachment))) return Err(new AttachmentNotAvailableError());
  }
  return Ok(all);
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
