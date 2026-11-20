import { checkCustomFieldValue } from '@tasuke/sdk';
import type { CustomField, CustomFieldCatalog, CustomFieldErrorReason, TicketCustomFieldValue, Topic } from '@tasuke/sdk';
import { activeFields } from './custom-fields';
import { rulesFor } from './form-rules';

/**
 * ADR-0118 §3, §6, §10: the «Campos» section of a ticket. Each value is named by its field's label from the catalog, the fields its topic shows come first (empty ones too,
 * so the agent sees what is missing), and the values the topic no longer shows are kept apart («No aplican a este tema»), with those of archived fields. A required field
 * without a value is flagged («Faltan campos obligatorios»): an e-mail ticket opens without them, and a change of topic does not ask for them. The API decides again on save.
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

/** The section's rows, from the catalog and the topics of the ticket's product; without a catalog, every value by its key, as it is. */
export function ticketFieldsView(values: readonly TicketCustomFieldValue[], catalog: CustomFieldCatalog | undefined, topics: readonly Topic[], topicId: string | null): TicketFieldsView {
  if (catalog === undefined) return { applicable: values.map((value) => rowOf(value, undefined)), notApplicable: [], missing: [] };
  const byField = new Map(values.map((value) => [value.fieldId, value]));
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
export function valueText(row: FieldRow, words: { readonly yes: string; readonly no: string }): string {
  const value = row.value;
  if (value === undefined) return '';
  if (typeof value.value === 'boolean') return value.value ? words.yes : words.no;
  if (value.label !== undefined) return typeof value.label === 'string' ? value.label : value.label.join(', ');
  if (Array.isArray(value.value)) return value.value.join(', ');
  return row.field?.options.find((option) => option.value === value.value)?.label ?? String(value.value);
}

/** What an input of the edit form holds: text for most types, a boolean for a checkbox. */
export type FieldInput = string | boolean;

export const inputOf = (row: FieldRow): FieldInput => {
  const value = row.value?.value;
  if (row.field?.type === 'CHECKBOX') return value === true;
  return value === undefined ? '' : String(value);
};

/**
 * The values to send for what the agent changed, by key: `null` clears a value, a number field sends a number. A value the type refuses is answered as its problem, with
 * the codes of the API's `customFieldErrors`, so the form says it before a request leaves.
 */
export function changedValues(rows: readonly FieldRow[], inputs: Readonly<Record<string, FieldInput>>): { readonly values: Record<string, string | number | boolean | null>; readonly problems: Record<string, CustomFieldErrorReason> } {
  const values: Record<string, string | number | boolean | null> = {};
  const problems: Record<string, CustomFieldErrorReason> = {};
  for (const row of rows) {
    const field = row.field;
    const input = inputs[row.key];
    if (field === undefined || input === undefined || input === inputOf(row)) continue;
    if (input === '') {
      values[row.key] = null;
      continue;
    }
    const raw = field.type === 'NUMBER' && typeof input === 'string' ? Number(input) : input;
    const checked = checkCustomFieldValue(field, raw);
    if (checked.ok) values[row.key] = checked.value;
    else problems[row.key] = checked.reason;
  }
  return { values, problems };
}
