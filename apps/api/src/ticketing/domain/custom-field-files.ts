import type { FileCategory } from '../../shared/kernel/file-category.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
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
