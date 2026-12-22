import type { FileCategory } from '../../shared/kernel/file-category.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { CustomFieldInvalidError, CustomFieldNotAvailableError } from './ticketing.errors.js';
import type { CustomFieldError } from './ticketing.errors.js';

/**
 * ADR-0118 §3, §6, §10: the custom field values a ticket keeps, and the rules that decide which values a request may give. The catalog, the topic rules and the
 * check of each value against its type belong to the products context, which answers them as a `CustomFieldForm` through a ticketing port; this module decides,
 * from that plain data, what the ticket keeps and what it refuses, so the domain imports nothing of products (golden rules 3 and 8).
 *
 * Values are text a person wrote (a TEXT) or a choice: they never appear in a log line, a span, an error message or an integration (golden rule 7). Only the
 * field's id and key do.
 */

export type TicketCustomFieldScalar = string | number | boolean;
/** Any value a ticket keeps (§2, Q8): a scalar, or the chosen option values of a MULTI_SELECT. */
export type TicketCustomFieldData = TicketCustomFieldScalar | readonly string[];
/** The label snapshot of a SELECT's option, or one per chosen option of a MULTI_SELECT. */
export type TicketCustomFieldLabel = string | readonly string[];

/** The types of a field as ticketing reads them (ADR-0118 §2): the products context's, written again so the domain imports nothing of it. */
export type CustomFieldDefinitionType = 'TEXT' | 'NUMBER' | 'DATE' | 'CHECKBOX' | 'SELECT' | 'MULTI_SELECT' | 'FILE';
/** Who knew a value (§2). */
export type CustomFieldValueFill = 'MANUAL' | 'SUGGESTED' | 'CONTEXT';
/** Where a SELECT's options come from (§7): the catalog, or the host product (the customer's token). */
export type CustomFieldValueSource = 'STATIC' | 'HOST';
/** How a CONTEXT value arrived (§8): unsigned from the page, or signed in the customer's token. */
export type CustomFieldValueTrust = 'PAGE' | 'TOKEN';

/**
 * One value of a ticket (§3): a field by id and key, the `type` and `fill` its field had when the value was written (a move or a split compares them with the
 * destination's, Q10), the `trust` of a CONTEXT value, its typed value and, for a SELECT or MULTI_SELECT, the label snapshot of its option(s). A field without
 * value is absent.
 *
 * `type` is absent on a value written before phase 3: the field's type never changes and a field is never deleted (only archived), so whoever needs it reads it
 * from the catalog; inferring it from the value is not possible (a TEXT may look like a DATE). `fill` is always there: phase 2 took MANUAL fields only, so the
 * repository reads an older value as MANUAL, which is exactly what it was.
 */
export interface TicketCustomFieldValue {
  readonly fieldId: string;
  readonly key: string;
  readonly type?: CustomFieldDefinitionType;
  readonly fill: CustomFieldValueFill;
  readonly trust?: CustomFieldValueTrust;
  readonly value: TicketCustomFieldData;
  readonly label?: TicketCustomFieldLabel;
  /**
   * ADR-0163 §8: the request whose link filled the value, which may replace it while nobody else changes it: any other change writes a value without it. Absent on
   * every other value, the ones stored before it included. It stays in the ticket: no response, event or integration carries it.
   */
  readonly fieldRequestId?: string;
}

export type CustomFieldFormRule = 'HIDDEN' | 'OPTIONAL' | 'REQUIRED';
export type CustomFieldValueProblem = 'TYPE' | 'EMPTY' | 'TOO_LONG' | 'MULTILINE' | 'INVALID_DATE' | 'NOT_AN_OPTION';

/** What the products context said of a value given for a field: the value as the ticket keeps it (trimmed, a SELECT with its label), or why it does not fit. */
export type CheckedCustomFieldValue = { readonly ok: true; readonly value: TicketCustomFieldData; readonly label?: TicketCustomFieldLabel } | { readonly ok: false; readonly problem: CustomFieldValueProblem };

/** What a person is shown of a field to fill it in (ADR-0118 §10): its label, help, type and, for a SELECT, its options. Never whether it is shared with integrations. */
export interface CustomFieldDefinition {
  readonly label: string;
  readonly help: string | null;
  readonly type: CustomFieldDefinitionType;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  /** ADR-0143 §2: only a `FILE` field: how many files it admits (1..10) and the categories it accepts (none: any type the installation allows). */
  readonly maxFiles?: number;
  readonly accepts?: FileCategory[];
}

/** One field of the product's catalog as the form of a ticket sees it, in catalog order. */
export interface CustomFieldFormEntry {
  readonly fieldId: string;
  readonly key: string;
  /** The field's type and fill, stamped on every value written for it. */
  readonly type: CustomFieldDefinitionType;
  readonly fill: CustomFieldValueFill;
  /** Exactly for a CONTEXT field. */
  readonly trust?: CustomFieldValueTrust;
  /** `HOST` for a SELECT whose options the customer's token (or the caller) gives, with their label (§7); absent: `STATIC`. */
  readonly source?: CustomFieldValueSource;
  /** How the field is shown; absent from a form built without it (a fake that only decides what a ticket keeps). */
  readonly definition?: CustomFieldDefinition;
  /** The rule for the ticket's topic with the given values (conditions included); `null` for a field no form shows: archived, or a fill this phase does not take. */
  readonly rule: CustomFieldFormRule | null;
  readonly visibleToCustomer: boolean;
  /** The check of the value given for this key, present exactly when one was given. */
  readonly checked?: CheckedCustomFieldValue;
  /** ADR-0118 §8, a CONTEXT field only: the value the request's context keeps for it (declared, through the channel of its trust, of its type). */
  readonly context?: Extract<CheckedCustomFieldValue, { readonly ok: true }>;
  /**
   * ADR-0120 §5 «Unificar»: the ids of the fields unified with this one, under which a ticket may hold its value: the organization field a product's field is being
   * unified into (a ticket the task already rewrote), or the product's fields merged into this organization field (a ticket it has not rewritten yet).
   */
  readonly unifiedFieldIds?: readonly string[];
}

export interface CustomFieldForm {
  readonly fields: readonly CustomFieldFormEntry[];
}

/**
 * Who gives the values: the request that opens the ticket, an agent of the product, the customer who owns it (§6, §10), or the customer who answers the link of a
 * request (`REQUEST`, ADR-0145 §7).
 */
export const CustomFieldEditor = { OPEN: 'OPEN', AGENT: 'AGENT', CUSTOMER: 'CUSTOMER', REQUEST: 'REQUEST' } as const;
export type CustomFieldEditor = (typeof CustomFieldEditor)[keyof typeof CustomFieldEditor];

/** The values a request gives, by key. `null` (or a missing value) is "no value": nothing is stored at opening, and an edit clears the field. */
export type CustomFieldChanges = Readonly<Record<string, unknown>>;

/** One field whose value entered, changed or left, as `TicketCustomFieldsChanged` carries it. */
export interface CustomFieldChange {
  readonly fieldId: string;
  readonly key: string;
  readonly from: CustomFieldSnapshotValue | null;
  readonly to: CustomFieldSnapshotValue | null;
}

export interface CustomFieldSnapshotValue {
  readonly value: TicketCustomFieldData;
  readonly label?: TicketCustomFieldLabel;
}

const isNoValue = (raw: unknown): boolean => raw === null || raw === undefined;

/**
 * Whether the editor may give a value to (or clear) the field: a field of the catalog the form shows and does not hide, and for the customer one they see. Through
 * the link of a request, one the customer is asked for: seeing it after sending is no matter, as when a ticket is opened (ADR-0145 §7).
 */
function isAvailable(entry: CustomFieldFormEntry | undefined, editor: CustomFieldEditor): entry is CustomFieldFormEntry {
  if (entry === undefined || entry.rule === null || entry.rule === 'HIDDEN') return false;
  if (editor === CustomFieldEditor.REQUEST) return isAskedOfCustomer(entry);
  return editor !== CustomFieldEditor.CUSTOMER || entry.visibleToCustomer;
}

/**
 * Where the ticket keeps the value of a field: by its id, else, during or after an ADR-0120 §5 unification, by the id of a field unified with it
 * (`unifiedFieldIds`) of the same key without regard to letter case and of the same type: the field's own value under the other id, which an edit replaces or
 * clears in place instead of leaving two values of one key. A value of the same key under any other id (an orphan of an unrelated field) is never taken.
 */
function indexOfFieldValue(values: readonly TicketCustomFieldValue[], entry: CustomFieldFormEntry): number {
  const byId = values.findIndex((v) => v.fieldId === entry.fieldId);
  if (byId !== -1 || entry.unifiedFieldIds === undefined || entry.unifiedFieldIds.length === 0) return byId;
  const unified = new Set(entry.unifiedFieldIds);
  const key = entry.key.toLowerCase();
  return values.findIndex((v) => unified.has(v.fieldId) && v.key.toLowerCase() === key && (v.type === undefined || v.type === entry.type));
}

/** The value the ticket keeps for the field of `entry`, under its own id or one unified with it (see `indexOfFieldValue`); `undefined` when it has none. */
export function currentFieldValue(values: readonly TicketCustomFieldValue[], entry: CustomFieldFormEntry): TicketCustomFieldValue | undefined {
  return values[indexOfFieldValue(values, entry)];
}

/** A list value or label is copied, so the aggregate never shares an array. */
const copyData = <T extends TicketCustomFieldData>(data: T): T => (Array.isArray(data) ? ([...(data as readonly string[])] as unknown as T) : data);

/** Two values or labels are the same: equal scalars, or lists with the same items in the same order. */
const sameData = (a: TicketCustomFieldData | undefined, b: TicketCustomFieldData | undefined): boolean => {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => item === b[i]);
  return a === b;
};

const valueOf = (entry: CustomFieldFormEntry, checked: { readonly value: TicketCustomFieldData; readonly label?: TicketCustomFieldLabel }): TicketCustomFieldValue => ({
  fieldId: entry.fieldId,
  key: entry.key,
  type: entry.type,
  fill: entry.fill,
  ...(entry.trust === undefined ? {} : { trust: entry.trust }),
  value: copyData(checked.value),
  ...(checked.label === undefined ? {} : { label: copyData(checked.label) }),
});

const copyValue = (v: TicketCustomFieldValue): TicketCustomFieldValue => ({
  fieldId: v.fieldId,
  key: v.key,
  ...(v.type === undefined ? {} : { type: v.type }),
  fill: v.fill,
  ...(v.trust === undefined ? {} : { trust: v.trust }),
  value: copyData(v.value),
  ...(v.label === undefined ? {} : { label: copyData(v.label) }),
  ...(v.fieldRequestId === undefined ? {} : { fieldRequestId: v.fieldRequestId }),
});

/** A copy of a ticket's values, safe to keep: the aggregate never shares its arrays. */
export const copyCustomFieldValues = (values: readonly TicketCustomFieldValue[]): TicketCustomFieldValue[] => values.map(copyValue);

/**
 * The values the form's conditions read after a change (§5): the stored ones by key, with the given ones over them; a `null` takes a value out. This is what the
 * products context evaluates the rules and checks the values with; validating them is `applyCustomFieldChanges`'.
 */
export function customFieldValuesAfter(current: readonly TicketCustomFieldValue[], changes: CustomFieldChanges): Record<string, unknown> {
  const values = new Map<string, unknown>(current.map((v) => [v.key, v.value]));
  for (const [key, raw] of Object.entries(changes)) {
    if (isNoValue(raw)) values.delete(key);
    else values.set(key, raw);
  }
  return Object.fromEntries(values);
}

/**
 * The values the ticket keeps after a request, or why it is refused (ADR-0118 §3, §6, §10). Every given key must be a field the editor may fill
 * (`NOT_AVAILABLE` otherwise: unknown, archived, hidden for the topic, or not visible to a customer), and every value must fit its field (the products context's
 * check). At opening, every REQUIRED field must have a value. On an edit, the REQUIRED fields it does not name are not asked for (an e-mail ticket opens without
 * them, a topic change does not ask for them), but a REQUIRED field is never cleared. Values it does not name stay as they are, hidden and archived ones included;
 * the value a field already has keeps its label snapshot. Errors list every refused key, in catalog order; `NOT_AVAILABLE` wins the code when any key has it.
 *
 * The answers of a request (`REQUEST`) say which one in `fieldRequestId`, and never take out what somebody else gave: `NOT_AVAILABLE` too (`mayAnswerOver`).
 */
export function applyCustomFieldChanges(input: {
  readonly form: CustomFieldForm;
  readonly current: readonly TicketCustomFieldValue[];
  readonly changes: CustomFieldChanges;
  readonly editor: CustomFieldEditor;
  readonly fieldRequestId?: string | undefined;
}): Result<TicketCustomFieldValue[], CustomFieldNotAvailableError | CustomFieldInvalidError> {
  const { form, changes, editor } = input;
  const byKey = new Map(form.fields.map((f) => [f.key, f]));
  const rank = (key: string): number => form.fields.findIndex((f) => f.key === key);
  const keys = Object.keys(changes).sort((a, b) => {
    const [ra, rb] = [rank(a), rank(b)];
    if (ra !== rb) return (ra === -1 ? Number.MAX_SAFE_INTEGER : ra) - (rb === -1 ? Number.MAX_SAFE_INTEGER : rb);
    return a < b ? -1 : a > b ? 1 : 0;
  });
  const next = copyCustomFieldValues(input.current);
  const errors: CustomFieldError[] = [];

  for (const key of keys) {
    const entry = byKey.get(key);
    if (!isAvailable(entry, editor)) {
      errors.push({ key, reason: 'NOT_AVAILABLE' });
      continue;
    }
    const at = indexOfFieldValue(next, entry);
    if (isNoValue(changes[key])) {
      if (at === -1) continue;
      if (entry.rule === 'REQUIRED') {
        errors.push({ key, reason: 'REQUIRED' });
        continue;
      }
      next.splice(at, 1);
      continue;
    }
    const { checked } = entry;
    if (checked === undefined) throw new Error('The custom field form lacks the check of a value it was given'); // a wiring bug, never a business outcome
    if (!checked.ok) {
      errors.push({ key, reason: checked.problem });
      continue;
    }
    // The value it has: a STATIC option keeps its label snapshot; a HOST label is the token's or the caller's, so a new one corrects it (§7).
    if (at !== -1 && sameData(next[at]?.value, checked.value) && (entry.source !== 'HOST' || sameData(next[at]?.label, checked.label))) continue;
    const current = next[at];
    if (editor === CustomFieldEditor.REQUEST && !mayAnswerOver(current, checked.value, input.fieldRequestId)) {
      errors.push({ key, reason: 'NOT_AVAILABLE' });
      continue;
    }
    const given = valueOf(entry, checked);
    const answered = editor === CustomFieldEditor.REQUEST && input.fieldRequestId !== undefined && (isEmptyValue(current) || isAnswerOf(current, input.fieldRequestId));
    const kept = answered ? { ...given, fieldRequestId: input.fieldRequestId } : given;
    if (at === -1) next.push(kept);
    else next[at] = kept;
  }

  if (editor === CustomFieldEditor.OPEN) {
    for (const entry of form.fields) {
      if (entry.rule !== 'REQUIRED' || next.some((v) => v.fieldId === entry.fieldId) || errors.some((e) => e.key === entry.key)) continue;
      errors.push({ key: entry.key, reason: 'REQUIRED' });
    }
  }
  if (errors.length === 0) return Ok(next);
  return errors.some((e) => e.reason === 'NOT_AVAILABLE') ? Err(new CustomFieldNotAvailableError(errors)) : Err(new CustomFieldInvalidError(errors));
}

/**
 * ADR-0118 §8: the CONTEXT values a new ticket keeps, in catalog order, with their field's trust: the ones the products context kept from the request's context
 * (declared, active, through the channel of their trust, of their type). Whatever was dropped refuses nothing. Never in an event or a log line (golden rule 7).
 */
export function contextCustomFieldValues(form: CustomFieldForm): TicketCustomFieldValue[] {
  return form.fields.flatMap((entry) => (entry.fill === 'CONTEXT' && entry.trust !== undefined && entry.context !== undefined ? [valueOf(entry, entry.context)] : []));
}

/**
 * One field of a product's catalog as a move or a split reads it (ADR-0118 §11): its id, key, type, fill, trust (a CONTEXT field's), source (a HOST SELECT's) and
 * whether it is archived. Plain data the products context answers; never its label, options or rules.
 */
export interface CustomFieldCatalogField {
  readonly fieldId: string;
  readonly key: string;
  readonly type: CustomFieldDefinitionType;
  readonly fill: CustomFieldValueFill;
  readonly trust?: CustomFieldValueTrust;
  readonly source?: CustomFieldValueSource;
  /** A STATIC SELECT's or MULTI_SELECT's options, in order (with their current labels); absent for every other field. */
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  readonly archived: boolean;
  /** ADR-0118 §13: whether the customer sees the value (never a CONTEXT field); absent: no, so a customer notice never shows it (golden rule 1). */
  readonly visibleToCustomer?: boolean;
  /** The field's label as the admin wrote it now: what an integration names a value by (§12). Absent from a reader that does not need it. */
  readonly label?: string;
  /** ADR-0118 §12: whether the value may reach an integration; absent: no, so nothing is shared by default. */
  readonly sharedWithIntegrations?: boolean;
  /** ADR-0143 §2: only a `FILE` field: how many files it admits and the categories it accepts, what a move or a split copies files by (§9). */
  readonly maxFiles?: number;
  readonly accepts?: FileCategory[];
}

const CHECKBOX_TEXT: Readonly<Record<CustomerLanguage, Readonly<Record<'true' | 'false', string>>>> = { es: { true: 'Sí', false: 'No' }, en: { true: 'Yes', false: 'No' } };

/** What a template shows of one value: a SELECT's label (its value without one), a MULTI_SELECT's labels, a CHECKBOX in `language`, the rest as stored. */
function customFieldTextOf(v: TicketCustomFieldValue, language: CustomerLanguage): string {
  if (typeof v.value === 'boolean') return CHECKBOX_TEXT[language][v.value ? 'true' : 'false'];
  if (Array.isArray(v.value)) {
    const labels = Array.isArray(v.label) && v.label.length === v.value.length ? (v.label as readonly string[]) : (v.value as readonly string[]);
    return labels.join(', ');
  }
  return typeof v.label === 'string' ? v.label : String(v.value);
}

/**
 * ADR-0118 §13: the text a rule's template shows of each value the ticket keeps that `include` lets through, by key (a field without value is absent and renders as
 * nothing). Which values each template may show is the caller's: a customer notice only those the customer sees (golden rule 1), a note never a PAGE one.
 */
export function customFieldTextsOf(values: readonly TicketCustomFieldValue[], include: (value: TicketCustomFieldValue) => boolean, language: CustomerLanguage): Record<string, string> {
  return Object.fromEntries(values.filter((v) => v.type !== 'FILE' && include(v)).map((v) => [v.key, customFieldTextOf(v, language)])); // ADR-0143 §11: a FILE has no text, only attachment ids
}

/**
 * ADR-0118 §13: the texts an internal note may show (a rule's note, a quick reply in a note): every value but one of a CONTEXT field the page reports (trust PAGE
 * decides and shows nothing, §8), by the catalog and by the value alike.
 */
export function noteCustomFieldTextsOf(catalog: readonly CustomFieldCatalogField[], values: readonly TicketCustomFieldValue[], language: CustomerLanguage): Record<string, string> {
  const page = new Set(catalog.filter((field) => field.type === 'FILE' || (field.fill === 'CONTEXT' && field.trust !== 'TOKEN')).map((field) => field.fieldId));
  return customFieldTextsOf(values, (v) => !page.has(v.fieldId) && v.trust !== 'PAGE', language);
}

/**
 * ADR-0118 §13, golden rule 1: the texts what reaches the customer may show (a rule's notice, a quick reply in a reply to the customer): only the values of the
 * fields the customer sees NOW, never a CONTEXT one.
 */
export function customerCustomFieldTextsOf(catalog: readonly CustomFieldCatalogField[], values: readonly TicketCustomFieldValue[], language: CustomerLanguage): Record<string, string> {
  const seen = new Set(catalog.filter((field) => field.type !== 'FILE' && field.visibleToCustomer === true && field.fill !== 'CONTEXT').map((field) => field.fieldId));
  return customFieldTextsOf(values, (v) => seen.has(v.fieldId) && v.fill !== 'CONTEXT', language);
}

/**
 * ADR-0118 §11, Q10: the values the new ticket of a move or a split to another product keeps, in the original's order: each one whose key is an ACTIVE field of the
 * destination's catalog (`to`) with the same type and fill, and for a CONTEXT value the same trust. It takes the destination field's id and type and keeps its value
 * as it is: no topic rules, and a field the destination requires is not asked for. An option value lands only where the destination can hold it: the same source
 * as its field in the original's catalog (`from`), HOST keeping its label (the token's or the caller's), STATIC only when the value (every item of a
 * MULTI_SELECT) is an option of the destination field, whose label it then takes. A value written before phase 3 has no `type`: its field in `from` says it.
 * Without that field, a value with no type or an option value stays behind, as does every other value. Keys are compared exactly, as the token claims and the
 * requests name them.
 */
export function inheritedCustomFieldValues(input: { readonly values: readonly TicketCustomFieldValue[]; readonly from: readonly CustomFieldCatalogField[]; readonly to: readonly CustomFieldCatalogField[] }): TicketCustomFieldValue[] {
  return input.values.flatMap((v): TicketCustomFieldValue[] => {
    const type = v.type ?? input.from.find((f) => f.fieldId === v.fieldId)?.type;
    const target = input.to.find((f) => f.key === v.key && !f.archived);
    if (type === 'FILE') return []; // ADR-0143 §9: the ids are the original ticket's files; the copies a move or a split makes are given to the new ticket's fields by its own step
    if (type === undefined || target === undefined || target.type !== type || target.fill !== v.fill) return [];
    if (v.fill === 'CONTEXT' && (v.trust === undefined || target.trust !== v.trust)) return [];
    const kept = { ...copyValue(v), fieldId: target.fieldId, key: target.key, type: target.type };
    delete kept.fieldRequestId; // the link is of the original ticket
    if (type !== 'SELECT' && type !== 'MULTI_SELECT') return [kept];
    const origin = input.from.find((f) => f.fieldId === v.fieldId);
    if (origin === undefined || (origin.source ?? 'STATIC') !== (target.source ?? 'STATIC')) return [];
    if (target.source === 'HOST') return [kept];
    const labelOf = (item: string): string | undefined => target.options?.find((o) => o.value === item)?.label;
    const items: readonly unknown[] = Array.isArray(v.value) ? v.value : [v.value];
    const labels = items.map((item) => (typeof item === 'string' ? labelOf(item) : undefined));
    if (labels.some((label) => label === undefined)) return [];
    return [{ ...kept, label: Array.isArray(v.value) ? (labels as string[]) : (labels[0] as string) }];
  });
}

/** One FILE value of a move or a split: the destination field that takes the files (by its limits) and the ids of the original ticket's files, in order. */
export interface InheritedFileField {
  readonly fieldId: string;
  readonly key: string;
  readonly fill: CustomFieldValueFill;
  readonly maxFiles: number;
  readonly accepts: FileCategory[];
  readonly attachmentIds: readonly string[];
  /** The field of the original ticket the files are listed in: a file counts only when its row is in this field. */
  readonly originFieldId: string;
}

/**
 * ADR-0143 §9: the FILE values of a move or a split whose key is an ACTIVE `FILE` field of the destination's catalog with the same fill (`inheritedCustomFieldValues`
 * leaves them out: their ids are the original ticket's files). The files themselves are copied by the move, which keeps the ones that fit the field (`maxFiles` in
 * order, `accepts`) and gives the new ticket's value the ids of the copies.
 */
export function inheritedFileFields(input: { readonly values: readonly TicketCustomFieldValue[]; readonly from: readonly CustomFieldCatalogField[]; readonly to: readonly CustomFieldCatalogField[] }): InheritedFileField[] {
  return input.values.flatMap((v): InheritedFileField[] => {
    const type = v.type ?? input.from.find((f) => f.fieldId === v.fieldId)?.type;
    const target = input.to.find((f) => f.key === v.key && !f.archived);
    if (type !== 'FILE' || target === undefined || target.type !== 'FILE' || target.fill !== v.fill || !Array.isArray(v.value)) return [];
    return [{ fieldId: target.fieldId, key: target.key, fill: target.fill, maxFiles: target.maxFiles ?? 1, accepts: [...(target.accepts ?? [])], attachmentIds: [...(v.value as readonly string[])], originFieldId: v.fieldId }];
  });
}

const snapshotOf = (v: TicketCustomFieldValue | undefined): CustomFieldSnapshotValue | null =>
  v === undefined ? null : { value: copyData(v.value), ...(v.label === undefined ? {} : { label: copyData(v.label) }) };

/** The fields whose value entered, changed or left between two lists: the ones of `before` in its order, then the new ones in `after`'s. Empty when nothing did. */
export function customFieldChangesBetween(before: readonly TicketCustomFieldValue[], after: readonly TicketCustomFieldValue[]): CustomFieldChange[] {
  const changes: CustomFieldChange[] = [];
  for (const old of before) {
    const now = after.find((v) => v.fieldId === old.fieldId);
    if (now !== undefined && sameData(now.value, old.value) && sameData(now.label, old.label)) continue;
    changes.push({ fieldId: old.fieldId, key: old.key, from: snapshotOf(old), to: snapshotOf(now) });
  }
  for (const now of after) {
    if (before.some((v) => v.fieldId === now.fieldId)) continue;
    changes.push({ fieldId: now.fieldId, key: now.key, from: null, to: snapshotOf(now) });
  }
  return changes;
}

/**
 * What the customer reads of a ticket's values (§10): those of ACTIVE fields visible to the customer and not hidden for the ticket's topic, the ones they may edit.
 * A field the catalog no longer knows, an archived one, an internal one and a hidden one stay for the agents only.
 */
/** A field the customer may edit on their ticket, with how it is shown and whether it may be left empty (ADR-0118 §10). */
export interface CustomerEditableCustomField extends CustomFieldDefinition {
  readonly fieldId: string;
  readonly key: string;
  readonly required: boolean;
}

/**
 * ADR-0118 §10: the fields the customer may edit on their ticket, in catalog order, empty ones included: the active ones visible to them and not hidden for the
 * topic (with the stored values the form was asked with), the same set whose values they read. A field the form gives no definition of is left out.
 */
export function customerEditableCustomFields(form: CustomFieldForm): CustomerEditableCustomField[] {
  return form.fields.flatMap((entry) => {
    if (!isAvailable(entry, CustomFieldEditor.CUSTOMER) || entry.definition === undefined) return [];
    const { label, help, type, options, maxFiles, accepts } = entry.definition;
    const files = { ...(maxFiles === undefined ? {} : { maxFiles }), ...(accepts === undefined ? {} : { accepts: [...accepts] }) };
    return [{ fieldId: entry.fieldId, key: entry.key, label, help, type, options: options.map((o) => ({ value: o.value, label: o.label })), ...files, required: entry.rule === 'REQUIRED' }];
  });
}

/**
 * ADR-0145: whether the customer is asked for a field by e-mail: only one they alone know, filled by hand and with no options of the product's. Who writes by e-mail
 * never went through the product, so a value it suggests, the options it signs (a `projectId`) and its context are unknown to them; the agent fills those in.
 */
const isAskedOfCustomer = (entry: CustomFieldFormEntry): boolean => entry.fill === 'MANUAL' && entry.source !== 'HOST';

/** A list with nothing left (a FILE field whose files were all taken out, ADR-0143 §3) is as empty as no value. */
export const isEmptyValue = (value: TicketCustomFieldValue | undefined): boolean => value === undefined || (Array.isArray(value.value) && value.value.length === 0);

/**
 * ADR-0145: the fields the customer is asked for that the ticket misses, in form order: REQUIRED for its topic (conditions between fields included, as the form was
 * asked) and without a value. Whether the customer sees the field after sending is no matter: the form asks for it when a ticket is opened. The one calculation the
 * rule condition, the notice, the page and the agent's button share.
 */
export function missingCustomerFields(form: CustomFieldForm, values: readonly TicketCustomFieldValue[]): CustomFieldFormEntry[] {
  return emptyCustomerFields(form, values).required;
}

/** The fields the customer is asked for that the form shows now, required or not, in form order, with a value or without. */
export const askedCustomerFields = (form: CustomFieldForm): CustomFieldFormEntry[] => form.fields.filter((entry) => isAskedOfCustomer(entry) && (entry.rule === 'REQUIRED' || entry.rule === 'OPTIONAL'));

/** ADR-0145 §6: every field the customer is asked for that the ticket has no value for, the required ones (what it misses) apart from the optional, each in form order. */
export function emptyCustomerFields(form: CustomFieldForm, values: readonly TicketCustomFieldValue[]): { readonly required: CustomFieldFormEntry[]; readonly optional: CustomFieldFormEntry[] } {
  const empty = askedCustomerFields(form).filter((entry) => isEmptyValue(currentFieldValue(values, entry)));
  return { required: empty.filter((entry) => entry.rule === 'REQUIRED'), optional: empty.filter((entry) => entry.rule === 'OPTIONAL') };
}

/** Whether the value is what the link of the request answered, with nobody else's change after it (ADR-0163 §8). */
export const isAnswerOf = (value: TicketCustomFieldValue | undefined, fieldRequestId: string | undefined): boolean => fieldRequestId !== undefined && value?.fieldRequestId === fieldRequestId;

/**
 * Golden rule 1, ADR-0163 §8: what the link of a request may write over the value a field has: anything over none, or over its own answer; over the files of anybody
 * else, only those files and more.
 */
function mayAnswerOver(current: TicketCustomFieldValue | undefined, value: TicketCustomFieldData, fieldRequestId: string | undefined): boolean {
  if (current === undefined || isEmptyValue(current) || isAnswerOf(current, fieldRequestId)) return true;
  return current.type === 'FILE' && Array.isArray(current.value) && Array.isArray(value) && (current.value as readonly string[]).every((id) => (value as readonly string[]).includes(id));
}

/** A field with a value that the link of a request may still change: `replaceable`, with another answer; `room`, how many more files it takes (0: none, or no file field). */
export interface AnsweredCustomerField {
  readonly entry: CustomFieldFormEntry;
  readonly replaceable: boolean;
  readonly room: number;
}

/** ADR-0163 §8: the fields the customer is asked for that have a value and the link of the request may still change, in form order. The rest of them it never names. */
export function answeredCustomerFields(form: CustomFieldForm, values: readonly TicketCustomFieldValue[], fieldRequestId: string): AnsweredCustomerField[] {
  return askedCustomerFields(form).flatMap((entry) => {
    const current = currentFieldValue(values, entry);
    if (isEmptyValue(current)) return [];
    const replaceable = isAnswerOf(current, fieldRequestId);
    const room = roomForFiles(entry, current);
    return replaceable || room > 0 ? [{ entry, replaceable, room }] : [];
  });
}

/** How many more files a `FILE` field takes, by the limit of its own (ADR-0143 §2); 0 for any other field. */
export const roomForFiles = (entry: CustomFieldFormEntry, current: TicketCustomFieldValue | undefined): number =>
  entry.type === 'FILE' ? Math.max(0, (entry.definition?.maxFiles ?? 1) - (Array.isArray(current?.value) ? current.value.length : 0)) : 0;

export function customerVisibleCustomFields(values: readonly TicketCustomFieldValue[], form: CustomFieldForm): TicketCustomFieldValue[] {
  return copyCustomFieldValues(
    values.filter((v) => {
      const entry = form.fields.find((f) => f.fieldId === v.fieldId);
      return isAvailable(entry, CustomFieldEditor.CUSTOMER);
    }),
  );
}
