import { checkCustomFieldValue } from '@tasuke/sdk';
import type { CustomField, CustomFieldCatalog, CustomFieldErrorReason, TicketCustomFieldValue, Topic } from '@tasuke/sdk';
import { FIELD_TRUSTS, activeFields } from './custom-fields';
import type { FieldTrust } from './custom-fields';
import { isAttachmentIds } from './file-custom-field';
import { rulesFor } from './form-rules';

/**
 * ADR-0118 §3, §6, §10: the «Campos» section of a ticket. Each value is named by its field's label from the catalog, the fields its topic shows come first (empty ones too,
 * so the agent sees what is missing), and the values the topic no longer shows are kept apart («No aplican a este tema»), with those of archived fields. A required field
 * without a value is flagged («Faltan campos obligatorios»): an e-mail ticket opens without them, and a change of topic does not ask for them. The API decides again on save.
 * A list of site options (§7) is shown as for a product that sends options, and the agent corrects it by typing its value and its label (one line per option for a
 * multiple selection of site options, Q8); a multiple selection of fixed options is a group of checkboxes. A CONTEXT value (§8) is never here: it is read in
 * «Contexto» (`contextValueRows`).
 */

export interface FieldRow {
  readonly fieldId: string;
  readonly key: string;
  /** The field's label from the catalog; the key when the catalog does not know it (or could not be read). */
  readonly label: string;
  /** The field, when the catalog has it: what the edit form needs. */
  readonly field?: CustomField;
  readonly value?: TicketCustomFieldValue;
  readonly required: boolean;
  readonly archived: boolean;
}

export interface TicketFieldsView {
  /** The fields the ticket's topic shows, in form order, with or without a value. */
  readonly applicable: FieldRow[];
  /** The values the ticket keeps that its topic does not show now, archived fields included. */
  readonly notApplicable: FieldRow[];
  /** The required fields of the topic without a value. */
  readonly missing: FieldRow[];
}

const rowOf = (value: TicketCustomFieldValue, field: CustomField | undefined, required = false): FieldRow => ({
  fieldId: value.fieldId,
  key: value.key,
  label: field?.label ?? value.key,
  ...(field === undefined ? {} : { field }),
  value,
  required,
  archived: field?.archived === true,
});

/** Whether a value is product context: by its field when the catalog has it, else by the fill it was written with. */
const isContextValue = (value: TicketCustomFieldValue, catalog: CustomFieldCatalog | undefined): boolean =>
  (catalog?.fields.find((field) => field.id === value.fieldId)?.fill ?? value.fill) === 'CONTEXT';

/** The section's rows, from the catalog and the topics of the ticket's product; without a catalog, every value by its key, as it is. Context values are never rows. */
export function ticketFieldsView(all: readonly TicketCustomFieldValue[], catalog: CustomFieldCatalog | undefined, topics: readonly Topic[], topicId: string | null): TicketFieldsView {
  const values = all.filter((value) => !isContextValue(value, catalog));
  if (catalog === undefined) return { applicable: values.map((value) => rowOf(value, undefined)), notApplicable: [], missing: [] };
  // A list with nothing left (a FILE field whose files were all taken out, ADR-0143 §3) is as empty as no value: a required field is still missing.
  const isFile = (value: TicketCustomFieldValue): boolean => catalog.fields.find((field) => field.id === value.fieldId)?.type === 'FILE';
  const byField = new Map(values.filter((value) => !(isFile(value) && Array.isArray(value.value) && value.value.length === 0)).map((value) => [value.fieldId, value]));
  const rules = rulesFor(catalog, topics, topicId, Object.fromEntries(values.map((value) => [value.key, value.value])));
  const applicable: FieldRow[] = [];
  const shown = new Set<string>();
  for (const field of activeFields(catalog)) {
    const rule = rules.get(field.id)?.rule ?? 'HIDDEN';
    if (rule === 'HIDDEN') continue;
    const value = byField.get(field.id);
    shown.add(field.id);
    applicable.push({ fieldId: field.id, key: field.key, label: field.label, field, ...(value === undefined ? {} : { value }), required: rule === 'REQUIRED', archived: false });
  }
  const notApplicable = values.filter((value) => !shown.has(value.fieldId)).map((value) => rowOf(value, catalog.fields.find((field) => field.id === value.fieldId)));
  return { applicable, notApplicable, missing: applicable.filter((row) => row.required && row.value === undefined) };
}

/** A value as the agent reads it: an option by its label (the one saved with it, else the catalog's), a checkbox as yes or no, anything else as it is. */
export function valueText(row: FieldRow, words: { readonly yes: string; readonly no: string; readonly files?: (count: number) => string }): string {
  const value = row.value;
  if (value === undefined) return '';
  // ADR-0143 §3: the ids of a FILE value are never words: how many files it holds, or nothing without the words for it.
  if (isFileRow(row)) return Array.isArray(value.value) && value.value.length > 0 ? (words.files?.(value.value.length) ?? '') : '';
  if (typeof value.value === 'boolean') return value.value ? words.yes : words.no;
  // A saved label comes first: a FILE value never carries one, while an archived SELECT may have UUIDs for option values.
  if (value.label !== undefined) return typeof value.label === 'string' ? value.label : value.label.join(', ');
  // The same for a list of attachment ids the catalog cannot name as a FILE field.
  if (row.field === undefined && isAttachmentIds(value.value)) return words.files?.(value.value.length) ?? '';
  if (Array.isArray(value.value)) return value.value.join(', ');
  return row.field?.options.find((option) => option.value === value.value)?.label ?? String(value.value);
}

/** ADR-0118 §8, §10: a context value of the ticket as «Contexto» shows it: by its field's label (its key without the catalog), as text, with how it arrived. */
export interface ContextValueRow {
  readonly fieldId: string;
  readonly key: string;
  readonly label: string;
  readonly text: string;
  readonly trust: FieldTrust;
}

/** The product context values of a ticket, in the order it keeps them; an option by the label saved with it, else the catalog's. Never edited. */
export function contextValueRows(values: readonly TicketCustomFieldValue[], catalog: CustomFieldCatalog | undefined): ContextValueRow[] {
  return values
    .filter((value) => isContextValue(value, catalog))
    .map((value) => {
      const field = catalog?.fields.find((candidate) => candidate.id === value.fieldId);
      const text = valueText(rowOf(value, field), { yes: '', no: '' });
      return { fieldId: value.fieldId, key: value.key, label: field?.label ?? value.key, text, trust: FIELD_TRUSTS.find((trust) => trust === (value.trust ?? field?.trust)) ?? 'PAGE' };
    });
}

/** A value of a list of site options as the agent types it: the option's value and its label (§7). */
export interface HostInput {
  readonly value: string;
  readonly label: string;
}

/**
 * What an input of the edit form holds: text for most types, a boolean for a checkbox, a value and a label for a list of site options, the options checked of a multiple
 * selection (Q8), and one value and label per option for a multiple selection of site options.
 */
export type FieldInput = string | boolean | HostInput | readonly string[] | readonly HostInput[];

/** A value the form sends, by key: `null` clears it, a list of site options sends `{ value, label }`, a multiple selection a list of option values or of `{ value, label }`. */
export type FieldValue = string | number | boolean | HostInput | string[] | HostInput[] | null;

export const isFileRow = (row: FieldRow): boolean => row.field?.type === 'FILE';
export const isHostRow = (row: FieldRow): boolean => row.field?.type === 'SELECT' && row.field.source === 'HOST';
/** ADR-0118 Q8: a multiple selection of fixed options (a group of checkboxes) and one of site options (corrected line by line). */
export const isMultiRow = (row: FieldRow): boolean => row.field?.type === 'MULTI_SELECT' && row.field.source !== 'HOST';
export const isHostListRow = (row: FieldRow): boolean => row.field?.type === 'MULTI_SELECT' && row.field.source === 'HOST';

/** The items of a list value or label snapshot; none for a scalar. */
const listOf = (data: unknown): readonly string[] => (Array.isArray(data) ? data.filter((item): item is string => typeof item === 'string') : []);

export const inputOf = (row: FieldRow): FieldInput => {
  const value = row.value?.value;
  if (isHostRow(row)) return { value: value === undefined ? '' : String(value), label: typeof row.value?.label === 'string' ? row.value.label : '' };
  if (isMultiRow(row) || isFileRow(row)) return [...listOf(value)];
  if (isHostListRow(row)) {
    const labels = listOf(row.value?.label);
    return listOf(value).map((option, index) => ({ value: option, label: labels[index] ?? '' }));
  }
  if (row.field?.type === 'CHECKBOX') return value === true;
  return value === undefined ? '' : String(value);
};

const isPair = (input: unknown): input is HostInput => typeof input === 'object' && input !== null && !Array.isArray(input);
const samePair = (a: HostInput, b: HostInput): boolean => a.value.trim() === b.value.trim() && a.label.trim() === b.label.trim();
const isBlankPair = (pair: HostInput): boolean => pair.value.trim() === '' && pair.label.trim() === '';
/** The lines of a multiple selection of site options that hold something. */
const filledPairs = (pairs: readonly HostInput[]): HostInput[] => pairs.filter((pair) => !isBlankPair(pair));

/** The items of a list input: option values, or lines of value and label. */
const itemsOf = (input: FieldInput): readonly (string | HostInput)[] | undefined => (Array.isArray(input) ? (input as readonly (string | HostInput)[]) : undefined);
const sameItem = (a: string | HostInput | undefined, b: string | HostInput | undefined): boolean => (isPair(a) && isPair(b) ? samePair(a, b) : a === b);

function sameInput(a: FieldInput, b: FieldInput): boolean {
  const [left, right] = [itemsOf(a), itemsOf(b)];
  if (left !== undefined && right !== undefined) {
    // Lines of site options compare without the empty ones the agent left.
    const [x, y] = [left.filter((item) => !isPair(item) || !isBlankPair(item)), right.filter((item) => !isPair(item) || !isBlankPair(item))];
    return x.length === y.length && x.every((item, i) => sameItem(item, y[i]));
  }
  return isPair(a) && isPair(b) ? samePair(a, b) : a === b;
}
function isEmpty(input: FieldInput): boolean {
  const items = itemsOf(input);
  if (items !== undefined) return items.every((item) => isPair(item) && isBlankPair(item));
  return isPair(input) ? isBlankPair(input) : input === '';
}

/**
 * The values to send for what the agent changed, by key: `null` clears a value, a number field sends a number. A value the type refuses is answered as its problem, with
 * the codes of the API's `customFieldErrors`, so the form says it before a request leaves.
 */
export function changedValues(rows: readonly FieldRow[], inputs: Readonly<Record<string, FieldInput>>): { readonly values: Record<string, FieldValue>; readonly problems: Record<string, CustomFieldErrorReason> } {
  const values: Record<string, FieldValue> = {};
  const problems: Record<string, CustomFieldErrorReason> = {};
  for (const row of rows) {
    const field = row.field;
    const input = inputs[row.key];
    if (field === undefined || input === undefined || sameInput(input, inputOf(row))) continue;
    if (isEmpty(input)) {
      values[row.key] = null;
      continue;
    }
    const items = itemsOf(input);
    if (items !== undefined) {
      const host = isHostListRow(row);
      const given = host ? filledPairs(items.filter(isPair)).map((pair) => ({ value: pair.value, label: pair.label })) : items.filter((item): item is string => typeof item === 'string');
      const checked = checkCustomFieldValue(field, given, host ? 'LABELLED' : undefined);
      if (!checked.ok) problems[row.key] = checked.reason;
      else if (host) values[row.key] = listOf(checked.value).map((value, index) => ({ value, label: listOf(checked.label)[index] ?? '' }));
      else values[row.key] = [...listOf(checked.value)];
      continue;
    }
    if (isPair(input)) {
      const checked = checkCustomFieldValue(field, { value: input.value, label: input.label }, 'LABELLED');
      if (checked.ok) values[row.key] = { value: String(checked.value), label: typeof checked.label === 'string' ? checked.label : '' };
      else problems[row.key] = checked.reason;
      continue;
    }
    const raw = field.type === 'NUMBER' && typeof input === 'string' ? Number(input) : input;
    const checked = checkCustomFieldValue(field, raw);
    if (checked.ok && !Array.isArray(checked.value)) values[row.key] = checked.value as string | number | boolean;
    else if (!checked.ok) problems[row.key] = checked.reason;
  }
  return { values, problems };
}
