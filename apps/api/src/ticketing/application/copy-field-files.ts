import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { Attachment, AttachmentState } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { Ticket } from '../domain/ticket.js';
import { isFileOfField } from '../domain/custom-field-files.js';
import { inheritedFileFields } from '../domain/ticket-custom-fields.js';
import type { TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import type { CustomFieldFormDirectory } from './ports/custom-field-form.directory.js';
import type { MovedAttachmentCopy } from './move-ticket-to-product.js';

/** ADR-0143 §9: a file of a FILE field the new ticket of a move or a split keeps: the id its copy takes, and the destination field it is in. */
interface FieldFileCopy {
  readonly source: Attachment;
  readonly attachmentId: string;
  readonly fieldId: string;
}

/** What the FILE fields of the original give the new ticket: its values (with the ids the copies will have), and the copies still to be written once its id exists. */
export interface FieldFilePlan {
  readonly values: TicketCustomFieldValue[];
  readonly copies: readonly FieldFileCopy[];
}

export const NO_FIELD_FILES: FieldFilePlan = { values: [], copies: [] };

/**
 * ADR-0143 §9: which files of the FILE values of `origin` the new ticket in `productId` inherits, and the value each destination field keeps: for each FILE value
 * whose key, type and fill exist in the destination (`inheritedFileFields`), the files of the original ticket that fit the field, in the value's order: at most its
 * `maxFiles`, of a category it accepts (a field with none accepts any). A file that does not fit, that is not the original's or not in the origin field (its row says so, never the value), or that has no copy to make (a pending
 * upload) stays only in the original. The ids of the copies are chosen here, so the value can go into the new ticket as it opens; `copyFieldFiles` writes the rows
 * once the ticket has its id. A value left with no file is not inherited. Reads the catalogs and the rows only when the origin holds a FILE value.
 */
export async function planFieldFiles(directory: CustomFieldFormDirectory, attachments: AttachmentRepository, origin: Ticket, productId: string, ctx: DomainContext): Promise<FieldFilePlan> {
  const values = origin.customFields.filter((value) => value.type === 'FILE' || value.type === undefined);
  if (values.length === 0) return NO_FIELD_FILES;
  const to = await directory.catalogOf(productId);
  const needsOrigin = values.some((value) => value.type === undefined);
  const from = needsOrigin && origin.productId !== null ? await directory.catalogOf(origin.productId) : [];
  const fields = inheritedFileFields({ values, from, to });
  if (fields.length === 0) return NO_FIELD_FILES;
  const rows = new Map((await attachments.findByIds(fields.flatMap((field) => field.attachmentIds))).map((row) => [row.id, row]));
  const copies: FieldFileCopy[] = [];
  const kept: TicketCustomFieldValue[] = [];
  for (const field of fields) {
    const fits = field.attachmentIds
      .flatMap((id) => rows.get(id) ?? [])
      .filter((row) => {
        const s = row.toSnapshot();
        return isFileOfField(row, origin.id, field.originFieldId) && s.state !== AttachmentState.PENDING && s.state !== AttachmentState.DELETING && (field.accepts.length === 0 || field.accepts.includes(row.category));
      })
      .slice(0, field.maxFiles);
    if (fits.length === 0) continue;
    const made = fits.map((source) => ({ source, attachmentId: ctx.nextId(), fieldId: field.fieldId }));
    copies.push(...made);
    kept.push({ fieldId: field.fieldId, key: field.key, type: 'FILE', fill: field.fill, value: made.map((copy) => copy.attachmentId) });
  }
  return { values: kept, copies };
}

/**
 * ADR-0143 §9, ADR-0095 §4: the rows of the copies of `plan` on the new ticket `ticketId`: each with no message, in its destination field, `COPYING` until the copy
 * task copies its bytes (or already `EXPIRED` for an expired source, which has nothing to copy: the field shows it as expired). Returns them with the files the
 * task copies, which join the ones of the copied messages.
 */
export function copyFieldFiles(plan: FieldFilePlan, ticketId: string, ctx: DomainContext): { files: Attachment[]; toCopy: MovedAttachmentCopy[] } {
  const files: Attachment[] = [];
  const toCopy: MovedAttachmentCopy[] = [];
  for (const { source, attachmentId, fieldId } of plan.copies) {
    const copy = Attachment.copyOf(source, { id: attachmentId, ticketId, messageId: null, customFieldId: fieldId, copiedAt: ctx.now });
    if (copy.isErr()) throw new Error('A file of a FILE field the plan chose cannot be copied'); // the plan only keeps stored files with valid ids
    files.push(copy.unwrap());
    if (copy.unwrap().isCopying) toCopy.push({ sourceAttachmentId: source.id, attachmentId, messageId: null });
  }
  return { files, toCopy };
}
