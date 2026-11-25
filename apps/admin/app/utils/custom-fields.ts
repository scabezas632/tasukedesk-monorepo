import type { AddCustomFieldRequest, ChangeCustomFieldRequest, CustomField, CustomFieldCatalog, CustomFieldCondition, CustomFieldOption } from '@tasuke/sdk';

/**
 * ADR-0118 §2: what the «Formulario» page reads of a product's custom field catalog. The API keeps every rule (a key taken, the limit, the chains of conditions); these
 * helpers only say what the page shows and catch what is plainly malformed before a request leaves, with the limits the API uses.
 */

export const FIELD_TYPES = ['TEXT', 'NUMBER', 'DATE', 'CHECKBOX', 'SELECT', 'MULTI_SELECT'] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export const FIELD_RULES = ['HIDDEN', 'OPTIONAL', 'REQUIRED'] as const;
export type FieldRule = (typeof FIELD_RULES)[number];
/** ADR-0118 §2: who knows the value: the customer, the customer confirming what the page suggests, or the product alone. */
export const FIELD_FILLS = ['MANUAL', 'SUGGESTED', 'CONTEXT'] as const;
export type FieldFill = (typeof FIELD_FILLS)[number];
/** ADR-0118 §7: a list's options, fixed in the catalog or sent by the product in the customer's token. */
export const FIELD_SOURCES = ['STATIC', 'HOST'] as const;
export type FieldSource = (typeof FIELD_SOURCES)[number];
/** ADR-0118 §8: a context value, unsigned from the page or signed in the customer's token. */
export const FIELD_TRUSTS = ['PAGE', 'TOKEN'] as const;
export type FieldTrust = (typeof FIELD_TRUSTS)[number];
/** ADR-0118 §8 (Q5): a context field is a text, a number or a list of fixed options; never a MULTI_SELECT (Q8). */
const CONTEXT_TYPES: readonly FieldType[] = ['TEXT', 'NUMBER', 'SELECT'];
/** The types whose values are options: a list (one) and a multiple selection (several, Q8). */
const OPTION_TYPES: readonly string[] = ['SELECT', 'MULTI_SELECT'];

/** ADR-0118 §2 limits, the API's. */
export const MAX_FIELD_LABEL = 60;
export const MAX_FIELD_HELP = 200;
export const MAX_FIELD_OPTIONS = 100;
const KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const OPTION_VALUE = /^[A-Za-z0-9_-]{1,60}$/;

/** The active fields in form order, then the archived ones (the API lists them in that order; the page keeps it). */
export const activeFields = (catalog: CustomFieldCatalog): CustomField[] => catalog.fields.filter((field) => !field.archived);
/** The archived fields the product may restore; one unified into an organization field (ADR-0120 §5) is that field now, which the list already shows. */
export const archivedFields = (catalog: CustomFieldCatalog): CustomField[] => catalog.fields.filter((field) => field.archived && field.mergedInto == null); // absent or null: not merged
/** ADR-0118 §9: the active fields the customer's form may show (MANUAL and SUGGESTED), and the active CONTEXT ones, which the page lists apart. */
export const formFields = (catalog: CustomFieldCatalog): CustomField[] => activeFields(catalog).filter((field) => field.fill !== 'CONTEXT');
export const contextFields = (catalog: CustomFieldCatalog): CustomField[] => activeFields(catalog).filter((field) => field.fill === 'CONTEXT');

/**
 * The i18n keys of the sentences that say what the customer does with a field: a context field by how its value arrives, a list of site options by where they come
 * from, any other by its type; a suggested one adds that the page may choose it first.
 */
export function fieldSentenceKeys(field: Pick<CustomField, 'type' | 'fill' | 'source' | 'trust'>): string[] {
  if (field.fill === 'CONTEXT') return [`config.formFields.trusts.${field.trust ?? 'PAGE'}.sentence`];
  const host = field.type === 'MULTI_SELECT' ? 'config.formFields.sources.HOST.multiSentence' : 'config.formFields.sources.HOST.sentence';
  const base = field.source === 'HOST' ? host : `config.formFields.types.${field.type}.sentence`;
  return field.fill === 'SUGGESTED' ? [base, 'config.formFields.fills.SUGGESTED.sentence'] : [base];
}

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
  /** ADR-0118 §2, §7, §8: chosen once, with the type; `trust` only for a CONTEXT field, `HOST` only for a list the customer fills. */
  fill: FieldFill;
  source: FieldSource;
  trust: FieldTrust | null;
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
export const emptyDraft = (): FieldDraft => ({ label: '', key: '', type: 'TEXT', fill: 'MANUAL', source: 'STATIC', trust: null, help: '', options: [], defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null });

/**
 * What the dialog edits of an existing field: its kind and its text, and the part a product decides when it is a product's field. A field of the organization
 * (ADR-0120 §3) has no rule, condition or visibility: the draft takes the defaults, which the organization's requests never send.
 */
export type FieldDefinition = Pick<CustomField, 'label' | 'key' | 'type' | 'fill' | 'source' | 'trust' | 'help' | 'options'> &
  Partial<Pick<CustomField, 'defaultRule' | 'visibleToCustomer' | 'sharedWithIntegrations' | 'condition'>>;

/** The draft of an existing field, to edit it. */
export const fieldDraftOf = (field: FieldDefinition): FieldDraft => ({
  label: field.label,
  key: field.key,
  type: FIELD_TYPES.find((type) => type === field.type) ?? 'TEXT',
  fill: FIELD_FILLS.find((fill) => fill === field.fill) ?? 'MANUAL',
  source: FIELD_SOURCES.find((source) => source === field.source) ?? 'STATIC',
  trust: FIELD_TRUSTS.find((trust) => trust === field.trust) ?? null,
  help: field.help ?? '',
  options: field.options.map((option) => ({ label: option.label, value: option.value })),
  defaultRule: FIELD_RULES.find((rule) => rule === field.defaultRule) ?? 'OPTIONAL',
  visibleToCustomer: field.visibleToCustomer ?? true,
  sharedWithIntegrations: field.sharedWithIntegrations ?? false,
  condition: field.condition === null || field.condition === undefined ? null : { fieldId: field.condition.fieldId, values: [...field.condition.values], raiseTo: field.condition.raiseTo },
});

/** What is plainly wrong with a draft before it is sent; empty when nothing is. The key is checked only for a new field: it never changes afterwards. */
export function draftProblems(draft: FieldDraft, isNew: boolean): DraftProblems {
  const problems: DraftProblems = {};
  const label = draft.label.trim();
  if (label === '') problems.label = 'EMPTY';
  else if (length(label) > MAX_FIELD_LABEL) problems.label = 'TOO_LONG';
  if (isNew && !KEY.test(draft.key.trim())) problems.key = draft.key.trim() === '' ? 'EMPTY' : 'KEY_FORMAT';
  if (length(draft.help.trim()) > MAX_FIELD_HELP) problems.help = 'TOO_LONG';
  if (hasStaticOptions(draft)) {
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

/** Whether the administrator writes the options of a draft: a list or a multiple selection with fixed ones (one of site options takes them from the token). */
export const hasStaticOptions = (draft: Pick<FieldDraft, 'type' | 'source'>): boolean => OPTION_TYPES.includes(draft.type) && draft.source === 'STATIC';

/** The options a draft sends: only a list of fixed options has them, trimmed. */
export const draftOptions = (draft: FieldDraft): CustomFieldOption[] => (hasStaticOptions(draft) ? draft.options.map((option) => ({ label: option.label.trim(), value: option.value.trim() })) : []);

/** The fills a type takes: context only for a text, a number or a list (Q5). */
export const fillChoices = (type: FieldType): FieldFill[] => FIELD_FILLS.filter((fill) => fill !== 'CONTEXT' || CONTEXT_TYPES.includes(type));
/** Where a draft's options may come from: the site only for a list or a multiple selection the customer fills (§7, Q8); a context list has fixed options. */
export const sourceChoices = (draft: Pick<FieldDraft, 'type' | 'fill'>): FieldSource[] => (OPTION_TYPES.includes(draft.type) && draft.fill !== 'CONTEXT' ? [...FIELD_SOURCES] : ['STATIC']);

/**
 * A draft with its type, fill or source changed, kept to what the catalog accepts (F3): a fill the type does not take falls back to MANUAL, a source the draft does
 * not take to STATIC, a context field gets a trust (PAGE until chosen) and loses what the customer would see, and a list of site options its fixed options.
 */
export function withKind(draft: FieldDraft, change: Partial<Pick<FieldDraft, 'type' | 'fill' | 'source' | 'trust'>>): FieldDraft {
  const next = { ...draft, ...change };
  if (!fillChoices(next.type).includes(next.fill)) next.fill = 'MANUAL';
  if (!sourceChoices(next).includes(next.source)) next.source = 'STATIC';
  if (next.source === 'HOST') next.options = [];
  if (next.fill === 'CONTEXT') return { ...next, trust: next.trust ?? 'PAGE', defaultRule: 'OPTIONAL', visibleToCustomer: false, condition: null };
  return { ...next, trust: null, visibleToCustomer: draft.fill === 'CONTEXT' ? true : next.visibleToCustomer };
}

/** The editable part a draft sends; a CONTEXT field keeps the default rule, is never seen by the customer and takes no condition (§2, §8). */
export function changeRequestOf(draft: FieldDraft): ChangeCustomFieldRequest {
  const help = draft.help.trim();
  const context = draft.fill === 'CONTEXT';
  return {
    label: draft.label.trim(),
    help: help === '' ? null : help,
    options: draftOptions(draft),
    defaultRule: context ? 'OPTIONAL' : draft.defaultRule,
    visibleToCustomer: context ? false : draft.visibleToCustomer,
    sharedWithIntegrations: draft.sharedWithIntegrations,
    condition: context ? null : draft.condition,
  };
}

/** A new field as the API takes it: its key and kind (fixed for life), `trust` only for a CONTEXT field, then its editable part. */
export function addRequestOf(draft: FieldDraft): AddCustomFieldRequest {
  const kind = { key: draft.key.trim(), type: draft.type, fill: draft.fill, source: draft.source, ...(draft.fill === 'CONTEXT' ? { trust: draft.trust ?? 'PAGE' } : {}) };
  return { ...kind, ...changeRequestOf(draft) };
}
