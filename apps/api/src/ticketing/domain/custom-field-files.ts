import type { FileCategory } from '../../shared/kernel/file-category.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AttachmentState } from './attachment.js';
import type { Attachment } from './attachment.js';
import type { Message } from './message.js';
import { AttachmentNotFoundError, CustomFieldInvalidError } from './ticketing.errors.js';
import type { CustomFieldError } from './ticketing.errors.js';

/**
 * ADR-0143 §3: the rules of the files of a `FILE` custom field that need no store: the ids a request gives a field, that a file is in one place only, and that
 * its category is one the field accepts. Whose the files are, whether the scanner let them through and the quota of the fields are the use case's, which reads
 * the rows. Problems are the keys of the fields (an identifier an admin chose), never an id or a name (golden rule 7).
 */

/**
 * The ids a request gives the field `key`, canonical and in the order given (§3). A value that is not an id names no file: "not found", as for the files of a
 * message. A value that is not a list, or the same file twice, is `TYPE` for the key.
 */
export function fileFieldIdsOf(key: string, value: unknown): Result<string[], AttachmentNotFoundError | CustomFieldInvalidError> {
  if (!Array.isArray(value)) return Err(new CustomFieldInvalidError([{ key, reason: 'TYPE' }]));
  const ids: string[] = [];
  for (const raw of value as readonly unknown[]) {
    const id = typeof raw === 'string' ? canonicalUuid(raw) : undefined;
    if (id === undefined) return Err(new AttachmentNotFoundError());
    ids.push(id);
  }
  return new Set(ids).size === ids.length ? Ok(ids) : Err(new CustomFieldInvalidError([{ key, reason: 'TYPE' }]));
}

/**
 * A file is in one field at most, and a file of a field is not also one the message carries on its own: the fields that repeat a file of an earlier field or of
 * `alsoIds` (the message's), in the order of `fields`, each once.
 */
export function duplicatedFieldFiles(fields: readonly { readonly key: string; readonly attachmentIds: readonly string[] }[], alsoIds: readonly string[]): CustomFieldError[] {
  const seen = new Set(alsoIds);
  const errors: CustomFieldError[] = [];
  for (const field of fields) {
    if (field.attachmentIds.some((id) => seen.has(id))) errors.push({ key: field.key, reason: 'TYPE' });
    for (const id of field.attachmentIds) seen.add(id);
  }
  return errors;
}

/**
 * §2, §3: the fields that hold a file whose category (`categories`, of the type detected by its content) the field does not accept: a field with no `accepts`
 * accepts any type the installation allows. In the order of `fields`, each once.
 */
export function checkFieldFileCategories(fields: readonly { readonly key: string; readonly accepts: readonly FileCategory[]; readonly categories: readonly FileCategory[] }[]): CustomFieldError[] {
  return fields.filter((field) => field.accepts.length > 0 && field.categories.some((category) => !field.accepts.includes(category))).map((field) => ({ key: field.key, reason: 'TYPE' as const }));
}

/**
 * ADR-0143 §8: whether an agent may give `file` to a `FILE` field of the ticket `ticketId`: a stored, linked file (never an expired one, one the expiry claimed or
 * a copy still being copied), of a PUBLIC message the customer wrote on that same ticket (`message`: widget or e-mail), not made by Tasuke (derived) and in no
 * field. Never a file of an internal note or an agent's reply (golden rule 2), nor one given to the ticket with no message, which is the customer's own field file
 * or an agent's upload: the field keeps only what the customer gave.
 */
export function isFileOfCustomerConversation(file: Attachment, message: Message | undefined, ticketId: string): boolean {
  const s = file.toSnapshot();
  return (
    s.state === AttachmentState.LINKED &&
    s.ticketId === ticketId &&
    s.messageId !== null &&
    message !== undefined &&
    message.id === s.messageId &&
    message.ticketId === ticketId &&
    message.isWrittenByCustomerInPublic &&
    !file.isDerived &&
    file.customFieldId === undefined
  );
}

/**
 * ADR-0143 §3, §9: whether the row `file` is a file of the `FILE` field `fieldId` of the ticket `ticketId`: the ids a value lists are the ticket's own, but a view, a
 * download and a move never trust them, they read the row (it is of this ticket and in THIS field, so a file of an internal note, in no field, is never one).
 */
export function isFileOfField(file: Attachment, ticketId: string, fieldId: string): boolean {
  return file.toSnapshot().ticketId === ticketId && file.customFieldId === fieldId;
}
