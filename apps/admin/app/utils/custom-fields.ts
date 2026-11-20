import type { CustomField, CustomFieldCatalog, CustomFieldCondition, CustomFieldOption } from '@tasuke/sdk';

/**
 * ADR-0118 §2: what the «Formulario» page reads of a product's custom field catalog. The API keeps every rule (a key taken, the limit, the chains of conditions); these
 * helpers only say what the page shows and catch what is plainly malformed before a request leaves, with the limits the API uses.
 */

export const FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_RULES = ['HIDDEN', 'OPTIONAL', 'REQUIRED'] as const;
export type FieldRule = (typeof FIELD_RULES)[number];

/** ADR-0118 §2 limits, the API's. */
export const MAX_FIELD_LABEL = 60;
export const MAX_FIELD_HELP = 200;
export const MAX_FIELD_OPTIONS = 100;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const OPTION_VALUE = /^[A-Za-z0-9_-]{1,60}$/;

/** The active fields in form order, then the archived ones (the API lists them in that order; the page keeps it). */
export const activeFields = (catalog: CustomFieldCatalog): CustomField[] => catalog.fields.filter((field) => !field.archived);
export const archivedFields = (catalog: CustomFieldCatalog): CustomField[] => catalog.fields.filter((field) => field.archived);

/** How many active fields the product has and its ceiling (20, the platform's): the page says it and offers no new field at the ceiling. */
export function fieldLimit(catalog: CustomFieldCatalog): { readonly active: number; readonly max: number; readonly reached: boolean } {
  const active = activeFields(catalog).length;
  return { active, max: catalog.maxActiveFields, reached: active >= catalog.maxActiveFields };
}

/** The active order with one field moved a place up or down; the same order when it cannot move. */
export function moveField(ids: readonly string[], fieldId: string, direction: 'up' | 'down'): string[] {
  const order = [...ids];
  const from = order.indexOf(fieldId);
  const to = direction === 'up' ? from - 1 : from + 1;
  if (from < 0 || to < 0 || to >= order.length) return order;
  [order[from], order[to]] = [order[to] as string, order[from] as string];
  return order;
}

/** The letters of a text without accents, in ASCII («Versión de la app» → «Version de la app»). */
const ascii = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, ' ').trim();

/** A key proposed from the name, in camelCase, a letter first, up to 40 characters («Versión de la app» → `versionDeLaApp`); empty when the name gives none. */
export function keyFromLabel(label: string): string {
  const words = ascii(label).replace(/^[^A-Za-z]+/, '').split(' ').filter((word) => word !== '');
  return words.map((word, index) => (index === 0 ? word.toLowerCase() : word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())).join('').slice(0, 40);
}

/** An option value proposed from its name, in lower case with hyphens («App móvil» → `app-movil`), up to 60 characters. */
export const optionValueFromLabel = (label: string): string => ascii(label).toLowerCase().split(' ').filter((word) => word !== '').join('-').slice(0, 60);

/** What the dialog of a field edits: the text as typed, checked on submit. */
export interface FieldDraft {
  label: string;
  key: string;
  type: FieldType;
  help: string;
  options: { label: string; value: string }[];
  defaultRule: FieldRule;
  visibleToCustomer: boolean;
  sharedWithIntegrations: boolean;
  /** ADR-0118 §5: the one condition of the field, or none. */
  condition: CustomFieldCondition | null;
}

export type DraftProblem = 'EMPTY' | 'TOO_LONG' | 'KEY_FORMAT' | 'OPTIONS_EMPTY' | 'OPTION_VALUE_FORMAT' | 'OPTION_VALUE_DUPLICATE' | 'TOO_MANY_OPTIONS' | 'CONDITION_VALUES_EMPTY';
/** The inputs of the dialog that a problem points at; an option's are `options.<index>.label` and `options.<index>.value`. */
export type DraftProblems = Partial<Record<string, DraftProblem>>;

const length = (text: string): number => [...text.normalize('NFC')].length;

/** A draft for a new field: a line of text, optional by default, seen by the customer and kept from integrations (ADR-0118 §2 defaults). */
export const emptyDraft = (): FieldDraft => ({ label: '', key: '', type: 'TEXT', help: '', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null });

/** The draft of an existing field, to edit it. */
export const fieldDraftOf = (field: CustomField): FieldDraft => ({
  label: field.label,
  key: field.key,
  type: FIELD_TYPES.find((type) => type === field.type) ?? 'TEXT',
  help: field.help ?? '',
  options: field.options.map((option) => ({ label: option.label, value: option.value })),
  defaultRule: FIELD_RULES.find((rule) => rule === field.defaultRule) ?? 'OPTIONAL',
  visibleToCustomer: field.visibleToCustomer,
  sharedWithIntegrations: field.sharedWithIntegrations,
  condition: field.condition === null ? null : { fieldId: field.condition.fieldId, values: [...field.condition.values], raiseTo: field.condition.raiseTo },
});

/** What is plainly wrong with a draft before it is sent; empty when nothing is. The key is checked only for a new field: it never changes afterwards. */
export function draftProblems(draft: FieldDraft, isNew: boolean): DraftProblems {
  const problems: DraftProblems = {};
  const label = draft.label.trim();
  if (label === '') problems.label = 'EMPTY';
  else if (length(label) > MAX_FIELD_LABEL) problems.label = 'TOO_LONG';
  if (isNew && !KEY.test(draft.key.trim())) problems.key = draft.key.trim() === '' ? 'EMPTY' : 'KEY_FORMAT';
  if (length(draft.help.trim()) > MAX_FIELD_HELP) problems.help = 'TOO_LONG';
  if (draft.type === 'SELECT') {
    if (draft.options.length === 0) problems.options = 'OPTIONS_EMPTY';
    else if (draft.options.length > MAX_FIELD_OPTIONS) problems.options = 'TOO_MANY_OPTIONS';
    const seen = new Set<string>();
    draft.options.forEach((option, index) => {
      const optionLabel = option.label.trim();
      if (optionLabel === '') problems[`options.${index}.label`] = 'EMPTY';
      else if (length(optionLabel) > MAX_FIELD_LABEL) problems[`options.${index}.label`] = 'TOO_LONG';
      const value = option.value.trim();
      if (!OPTION_VALUE.test(value)) problems[`options.${index}.value`] = value === '' ? 'EMPTY' : 'OPTION_VALUE_FORMAT';
      else if (seen.has(value)) problems[`options.${index}.value`] = 'OPTION_VALUE_DUPLICATE';
      seen.add(value);
    });
  }
  if (draft.condition !== null && draft.condition.values.length === 0) problems.condition = 'CONDITION_VALUES_EMPTY';
  return problems;
}

/** The options a draft sends: only a SELECT has them, trimmed. */
export const draftOptions = (draft: FieldDraft): CustomFieldOption[] => (draft.type === 'SELECT' ? draft.options.map((option) => ({ label: option.label.trim(), value: option.value.trim() })) : []);
