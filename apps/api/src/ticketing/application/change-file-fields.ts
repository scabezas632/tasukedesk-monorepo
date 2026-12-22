import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { checkFieldAttachments, checkGivenFieldFiles } from '../domain/attachment.js';
import type { Attachment, CustomerUploadOwner } from '../domain/attachment.js';
import { checkFieldFileCategories, duplicatedFieldFiles, fileFieldIdsOf, isFileOfCustomerConversation } from '../domain/custom-field-files.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import { currentFieldValue } from '../domain/ticket-custom-fields.js';
import type { CustomFieldChanges, CustomFieldForm, CustomFieldFormEntry, TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import { AttachmentNotAvailableError, AttachmentNotFoundError, CustomFieldInvalidError } from '../domain/ticketing.errors.js';
import type { AttachmentTooLargeError, TooManyAttachmentsError } from '../domain/ticketing.errors.js';
import type { MessageAttachments } from './link-attachments.js';

/** ADR-0143 §7, §8: who changes the files of a field: the customer who owns the ticket (their pending uploads) or an agent (files of the conversation). */
export type FileFieldEditor = { readonly kind: 'CUSTOMER'; readonly actor: ActorRef } | { readonly kind: 'AGENT'; readonly messages: MessageRepository | undefined };

export type FileFieldsError = AttachmentNotFoundError | AttachmentNotAvailableError | CustomFieldInvalidError | TooManyAttachmentsError | AttachmentTooLargeError;

/** What the change of the files of the fields keeps: the values the ticket keeps, and the writes of the rows, to run in the same unit of work once the ticket is saved. */
export interface FileFieldsPlan {
  readonly values: TicketCustomFieldValue[];
  /** Whether it adds or takes out any file. */
  readonly touchesFiles: boolean;
  /** Writes the rows: a conditional update each, so a row another request or the expiry took meanwhile is "not available" and the whole unit rolls back. */
  write(): Promise<Result<void, AttachmentNotAvailableError>>;
}

const owner = (actor: ActorRef): CustomerUploadOwner | undefined => {
  if (actor.type !== 'CONTACT') return undefined;
  return isGroupContact(actor) ? { contactId: actor.contactId, groupId: actor.groupId } : { contactId: actor.contactId, productId: actor.productId };
};

/**
 * ADR-0143 §3, §5, §7, §8: the files of the `FILE` fields a request names, as the FULL list of each field. The ids that were not in the field are the ones to add:
 * for the customer, pending uploads of that contact in that product or group, linked to the ticket and the field with no message; for an agent, files of PUBLIC
 * messages the customer wrote on that ticket, in no field. The ids that left it are taken out of the field (the row stays linked to its ticket). Checked before
 * anything is written, in this order: they exist ("not found"), they qualify ("not available": nobody learns why, nor whose a file is), no file twice among the
 * fields, the categories of the added ones (`CUSTOM_FIELD_INVALID` naming the key), the quota of all the files in the fields after the change and, for the customer,
 * all they gave the ticket, replaced ones included (ADR-0163 §8). The count of the list is the form's (`maxFiles`, already checked in `next`). `next` is the values the ticket would keep; `plan.values` has the canonical ids.
 */
export async function planFileFields(
  files: MessageAttachments | undefined,
  editor: FileFieldEditor,
  input: { readonly ticket: Ticket; readonly form: CustomFieldForm; readonly current: readonly TicketCustomFieldValue[]; readonly next: TicketCustomFieldValue[]; readonly changes: CustomFieldChanges },
): Promise<Result<FileFieldsPlan, FileFieldsError>> {
  const entries: CustomFieldFormEntry[] = input.form.fields.filter((field) => field.type === 'FILE' && Object.hasOwn(input.changes, field.key));
  if (entries.length === 0) return Ok({ values: input.next, touchesFiles: false, write: () => Promise.resolve(Ok(undefined)) });
  if (files === undefined) throw new Error('A FILE custom field was changed with no attachments wired');

  const lists: { entry: CustomFieldFormEntry; ids: string[]; before: string[]; added: string[]; removed: string[] }[] = [];
  for (const entry of entries) {
    const given = input.changes[entry.key];
    let ids: string[] = [];
    if (given !== null && given !== undefined) {
      const canonical = fileFieldIdsOf(entry.key, given);
      if (canonical.isErr()) return canonical;
      ids = canonical.unwrap();
    }
    const stored = currentFieldValue(input.current, entry)?.value;
    const before = Array.isArray(stored) ? [...(stored as readonly string[])] : [];
    lists.push({ entry, ids, before, added: ids.filter((id) => !before.includes(id)), removed: before.filter((id) => !ids.includes(id)) });
  }
  const repeated = duplicatedFieldFiles(lists.map((list) => ({ key: list.entry.key, attachmentIds: list.ids })), []);
  if (repeated.length > 0) return Err(new CustomFieldInvalidError(repeated));

  const rows = await files.attachments.findByIds([...lists.flatMap((list) => list.added), ...lists.flatMap((list) => list.removed)]);
  const rowOf = (id: string): Attachment | undefined => rows.find((row) => row.id === id);
  if (lists.some((list) => list.added.some((id) => rowOf(id) === undefined))) return Err(new AttachmentNotFoundError());

  const by = editor.kind === 'CUSTOMER' ? owner(editor.actor) : undefined;
  const added: { list: (typeof lists)[number]; row: Attachment }[] = [];
  for (const list of lists) {
    for (const id of list.added) {
      const row = rowOf(id) as Attachment;
      if (editor.kind === 'CUSTOMER') {
        if (by === undefined) return Err(new AttachmentNotAvailableError());
        const linked = row.linkToCustomerField(list.entry.fieldId, { ticketId: input.ticket.id, ...by });
        if (linked.isErr()) return linked;
      } else {
        const messageId = row.toSnapshot().messageId;
        const found = messageId === null || editor.messages === undefined ? undefined : await editor.messages.findById(messageId);
        const message = found === undefined || found.isNone() ? undefined : found.unwrap();
        if (!isFileOfCustomerConversation(row, message, input.ticket.id)) return Err(new AttachmentNotAvailableError());
        const put = row.putInField(list.entry.fieldId);
        if (put.isErr()) return Err(new AttachmentNotAvailableError());
      }
      added.push({ list, row });
    }
  }

  const wrongCategory = checkFieldFileCategories(lists.map((list) => ({ key: list.entry.key, accepts: list.entry.definition?.accepts ?? [], categories: added.filter((a) => a.list === list).map((a) => a.row.category) })));
  if (wrongCategory.length > 0) return Err(new CustomFieldInvalidError(wrongCategory));

  if (added.length > 0) {
    const gone = new Set(lists.flatMap((list) => list.removed));
    const now = (await files.attachments.findInFields(input.ticket.id)).filter((row) => !gone.has(row.id));
    const quota = checkFieldAttachments([...now, ...added.map((a) => a.row)], files.limits);
    if (quota.isErr()) return quota;
    if (editor.kind === 'CUSTOMER') {
      const given = checkGivenFieldFiles([...(await files.attachments.findWithoutMessage(input.ticket.id)), ...added.map((a) => a.row)], files.limits);
      if (given.isErr()) return given;
    }
  }

  const values = input.next.map((value) => {
    const list = lists.find((l) => l.entry.fieldId === value.fieldId);
    return list === undefined ? value : { ...value, value: list.ids };
  });
  return Ok({
    values,
    touchesFiles: added.length > 0 || lists.some((list) => list.removed.length > 0),
    write: async () => {
      for (const { list, row } of added) {
        const done = editor.kind === 'CUSTOMER' ? await files.attachments.link(row) : await files.attachments.putInField(row.id, list.entry.fieldId);
        if (!done) return Err(new AttachmentNotAvailableError());
      }
      for (const list of lists) {
        for (const id of list.removed) {
          const row = rowOf(id);
          const fieldId = row?.customFieldId;
          const ofThisField = fieldId !== undefined && (fieldId === list.entry.fieldId || (list.entry.unifiedFieldIds ?? []).includes(fieldId));
          if (fieldId !== undefined && ofThisField) await files.attachments.takeOutOfField(id, fieldId); // a row already out of its field (or of an older id) is as wanted
        }
      }
      return Ok(undefined);
    },
  });
}
