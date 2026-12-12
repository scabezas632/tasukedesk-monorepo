/**
 * ADR-0118 §4-§5, §2-§3: the form a customer fills for a topic, worked out in the browser exactly as the API works it out (`apps/api` products/domain/
 * custom-field-form.ts), so the widget shows, hides and requires the same fields OpenTicket asks for, and the admin panel's «Formulario» preview shows what the
 * widget will. A port, not a copy of the API's code: the SDK has no runtime dependency, so it reads plain shapes (the customer form's or the admin catalog's) and
 * answers plain objects. The vectors in `packages/contracts/src/fixtures/custom-field-form-vectors.json` pin both implementations to the same cases.
 */

export type CustomFieldRule = 'HIDDEN' | 'OPTIONAL' | 'REQUIRED';

/** What the resolver reads of a field: the customer form's shape, with the catalog's `fill`, `source` and `archived` when it has them (the form lists active MANUAL and SUGGESTED ones only). */
export interface FormField {
  readonly id: string;
  readonly key: string;
  readonly type: string;
  readonly fill?: string | undefined;
  /** `HOST` for a SELECT whose options the customer's token signs (§7); anything else is `STATIC`. */
  readonly source?: string | undefined;
  readonly archived?: boolean | undefined;
  readonly options: readonly { readonly value: string; readonly label: string }[];
  readonly defaultRule: string;
  readonly condition: { readonly fieldId: string; readonly values: readonly string[]; readonly raiseTo: string } | null;
}

/** What the resolver reads of a topic: where it hangs and the rules it fixes. */
export interface FormTopic {
  readonly id: string;
  readonly parentTopicId: string | null;
  readonly fieldRules?: readonly { readonly fieldId: string; readonly rule: string }[] | undefined;
}

export type CustomFieldRuleSource = 'TOPIC' | 'INHERITED' | 'DEFAULT';

export interface ResolvedCustomField {
  readonly fieldId: string;
  readonly key: string;
  readonly rule: CustomFieldRule;
  readonly ruleSource: CustomFieldRuleSource;
  readonly ruleTopicId: string | null;
  readonly raisedByCondition: boolean;
}

export interface ResolveCustomFieldFormInput {
  readonly fields: readonly FormField[];
  readonly topics: readonly FormTopic[];
  /** The ticket's topic; `null` (or one not in `topics`) resolves every field to its `defaultRule`. */
  readonly topicId: string | null;
  /** The values given so far, by key. Only what conditions compare is read here. */
  readonly values: Readonly<Record<string, unknown>>;
  /** Where HOST fields take their options (§7); absent, their own (what `GET /v1/me/form` filled in from the token). */
  readonly hostOptions?: HostOptions | undefined;
}

/** One option a product signed for a HOST field (§7). */
export interface HostOption {
  readonly value: string;
  readonly label: string;
}

/**
 * Where the values of a HOST SELECT come from (§7), as the API reads it: the options the customer's token signed, by field key (a HOST field without any is left
 * out of the form, REQUIRED or not); `'LABELLED'`, a product's backend or an agent, who give any `{ value, label }`. Absent, the field's own `options`, left out
 * when empty: the widget reads `GET /v1/me/form`, whose HOST fields already carry the token's options.
 */
export type HostOptions = Readonly<Record<string, readonly HostOption[]>> | 'LABELLED';

/** ADR-0118 §7: the limits of a HOST value given as `{ value, label }`, as the API's catalog has them. */
const MAX_HOST_OPTION_VALUE = 100;
const MAX_HOST_OPTION_LABEL = 120;
/** ADR-0118 §7: the options a token may offer for one HOST field, and so the most a labelled HOST MULTI_SELECT takes. */
const MAX_HOST_OPTIONS_PER_FIELD = 200;

/** The options a SELECT offers: a STATIC one its own, a HOST one the token's for its key (none when it brings none), or its own when no token options are given. */
function optionsOf(field: Pick<FormField, 'key' | 'options' | 'source'>, hostOptions: HostOptions | undefined): readonly HostOption[] {
  if (field.source !== 'HOST' || hostOptions === undefined || hostOptions === 'LABELLED') return field.options;
  return Object.hasOwn(hostOptions, field.key) ? (hostOptions[field.key] ?? []) : [];
}

/** Whether a field is in the customer's form at all (§2, §7, §8): active, MANUAL or SUGGESTED (never CONTEXT), and a HOST one only with options to choose from. */
function isInForm(field: FormField, hostOptions: HostOptions | undefined): boolean {
  const fill = field.fill ?? 'MANUAL';
  if (field.archived === true || (fill !== 'MANUAL' && fill !== 'SUGGESTED')) return false;
  return field.source !== 'HOST' || hostOptions === 'LABELLED' || optionsOf(field, hostOptions).length > 0;
}

const RULES: readonly CustomFieldRule[] = ['HIDDEN', 'OPTIONAL', 'REQUIRED'];
/** A rule as the API's catalog ranks it; a rule the widget does not know reads as HIDDEN, so it never shows a field the API would not take. */
const ruleOf = (rule: string): CustomFieldRule => RULES.find((known) => known === rule) ?? 'HIDDEN';
const rankOf = (rule: CustomFieldRule): number => RULES.indexOf(rule);

interface BaseRule {
  readonly rule: CustomFieldRule;
  readonly ruleSource: CustomFieldRuleSource;
  readonly ruleTopicId: string | null;
}

/** The nearest topic on the path to the root that fixes a rule for the field, else its default. */
function baseRuleOf(field: FormField, path: readonly FormTopic[]): BaseRule {
  for (const [index, topic] of path.entries()) {
    const fixed = topic.fieldRules?.find((r) => r.fieldId === field.id);
    if (fixed !== undefined) return { rule: ruleOf(fixed.rule), ruleSource: index === 0 ? 'TOPIC' : 'INHERITED', ruleTopicId: topic.id };
  }
  return { rule: ruleOf(field.defaultRule), ruleSource: 'DEFAULT', ruleTopicId: null };
}

/** The topic and its ancestors, the topic first; empty without a topic or for one not in the tree. A cycle (corrupt data) stops the walk. */
function pathOf(topicId: string | null, topics: readonly FormTopic[]): FormTopic[] {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const path: FormTopic[] = [];
  for (let current = topicId === null ? undefined : byId.get(topicId); current !== undefined && !path.includes(current); current = current.parentTopicId === null ? undefined : byId.get(current.parentTopicId)) {
    path.push(current);
  }
  return path;
}

/**
 * A controller's values as a condition compares them: a SELECT's option value, "true"/"false" for a CHECKBOX only when it was answered, the option values a
 * MULTI_SELECT's list holds (met when it contains one, Q8); otherwise nothing.
 */
function comparable(field: FormField, value: unknown): readonly string[] {
  if (field.type === 'CHECKBOX') return typeof value === 'boolean' ? [String(value)] : [];
  if (field.type === 'SELECT') return typeof value === 'string' ? [value] : [];
  if (field.type === 'MULTI_SELECT') return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return [];
}

/**
 * The rule of every active MANUAL and SUGGESTED field, in catalog order: a HOST one without options to choose from is left out, a CONTEXT one never appears. A field's base rule is its topic's, else the nearest ancestor's, else its `defaultRule`. A condition
 * is met only when its controller is not HIDDEN (after its own condition) and holds one of its values (a MULTI_SELECT: contains one); a met condition raises the
 * rule and never lowers it.
 */
export function resolveCustomFieldForm(input: ResolveCustomFieldFormInput): ResolvedCustomField[] {
  const active = input.fields.filter((f) => isInForm(f, input.hostOptions));
  const byId = new Map(active.map((f) => [f.id, f]));
  const path = pathOf(input.topicId, input.topics);
  const resolved = new Map<string, ResolvedCustomField>();
  const resolving = new Set<string>();

  const resolve = (field: FormField): ResolvedCustomField => {
    const known = resolved.get(field.id);
    if (known !== undefined) return known;
    resolving.add(field.id);
    const base = baseRuleOf(field, path);
    let rule = base.rule;
    const { condition } = field;
    const controller = condition === null ? undefined : byId.get(condition.fieldId);
    const raiseTo = condition === null ? undefined : ruleOf(condition.raiseTo);
    if (condition !== null && raiseTo !== undefined && controller !== undefined && !resolving.has(controller.id) && rankOf(raiseTo) > rankOf(rule)) {
      const visible = resolve(controller).rule !== 'HIDDEN';
      const values = comparable(controller, input.values[controller.key]);
      if (visible && values.some((value) => condition.values.includes(value))) rule = raiseTo;
    }
    const result: ResolvedCustomField = { fieldId: field.id, key: field.key, ...base, rule, raisedByCondition: rule !== base.rule };
    resolving.delete(field.id);
    resolved.set(field.id, result);
    return result;
  };

  return active.map(resolve);
}

/** Why a value does not fit its field, with the codes the API's `customFieldErrors` uses. */
export type CustomFieldValueProblem = 'TYPE' | 'EMPTY' | 'TOO_LONG' | 'MULTILINE' | 'INVALID_DATE' | 'NOT_AN_OPTION';

/** A checked value: a MULTI_SELECT's is the list of option values, with one label per option in the same order. */
export type CheckedCustomFieldValue =
  | { readonly ok: true; readonly value: string | number | boolean | readonly string[]; readonly label?: string | readonly string[] }
  | { readonly ok: false; readonly reason: CustomFieldValueProblem };

/** ADR-0118 §2: a TEXT is one line of up to 500 characters (code points). */
export const MAX_CUSTOM_FIELD_TEXT = 500;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const daysIn = (year: number, month: number): number => [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;

/** A `YYYY-MM-DD` that names a day of the calendar, by arithmetic: no clock, no zone. */
function isCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month);
}

const refused = (reason: CustomFieldValueProblem): CheckedCustomFieldValue => ({ ok: false, reason });

/** A HOST value a product's backend or an agent gives: `{ value, label }`, nothing else. */
const isLabelled = (value: unknown): value is { readonly value: unknown; readonly label: unknown } =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 2 && Object.hasOwn(value, 'value') && Object.hasOwn(value, 'label');

/** One trimmed line of 1..`max` characters (code points), or why not. */
function lineOf(raw: unknown, max: number): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: CustomFieldValueProblem } {
  if (typeof raw !== 'string') return { ok: false, reason: 'TYPE' };
  const text = raw.trim().normalize('NFC');
  if (text === '') return { ok: false, reason: 'EMPTY' };
  if (/[\r\n]/.test(text)) return { ok: false, reason: 'MULTILINE' };
  return [...text].length > max ? { ok: false, reason: 'TOO_LONG' } : { ok: true, text };
}

type ChosenOption = { readonly ok: true; readonly value: string; readonly label: string } | { readonly ok: false; readonly reason: CustomFieldValueProblem };

/** §7: a HOST option given as `{ value, label }`, a value of up to 100 characters and a label of up to 120. */
function labelledOptionOf(value: unknown): ChosenOption {
  if (!isLabelled(value)) return { ok: false, reason: 'TYPE' };
  const option = lineOf(value.value, MAX_HOST_OPTION_VALUE);
  if (!option.ok) return option;
  const label = lineOf(value.label, MAX_HOST_OPTION_LABEL);
  return label.ok ? { ok: true, value: option.text, label: label.text } : label;
}

/** One option value of `options`, with its label. */
const optionAmong =
  (options: readonly HostOption[]) =>
  (value: unknown): ChosenOption => {
    if (typeof value !== 'string') return { ok: false, reason: 'TYPE' };
    const option = options.find((o) => o.value === value);
    return option === undefined ? { ok: false, reason: 'NOT_AN_OPTION' } : { ok: true, value: option.value, label: option.label };
  };

/** ADR-0118 §2, Q8: a MULTI_SELECT's value, as the API checks it: a non-empty list of distinct options, at most `max`, with a label per option in the same order. */
function checkList(value: unknown, item: (raw: unknown) => ChosenOption, max: number): CheckedCustomFieldValue {
  if (!Array.isArray(value)) return refused('TYPE');
  if (value.length === 0) return refused('EMPTY');
  const chosen: { value: string; label: string }[] = [];
  for (const raw of value) {
    const option = item(raw);
    if (!option.ok) return refused(option.reason);
    chosen.push({ value: option.value, label: option.label });
  }
  if (new Set(chosen.map((o) => o.value)).size !== chosen.length) return refused('TYPE');
  if (chosen.length > max) return refused('TOO_LONG');
  return { ok: true, value: chosen.map((o) => o.value), label: chosen.map((o) => o.label) };
}

/** ADR-0143 §3: a FILE's value, as the API checks it: a non-empty list of distinct attachment ids, at most `max` (the field's `maxFiles`, 1 when not given). */
function checkFiles(value: unknown, max: number): CheckedCustomFieldValue {
  if (!Array.isArray(value)) return refused('TYPE');
  if (value.length === 0) return refused('EMPTY');
  const ids: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string') return refused('TYPE');
    if (raw === '') return refused('EMPTY');
    ids.push(raw);
  }
  if (new Set(ids).size !== ids.length) return refused('TYPE');
  return ids.length > max ? refused('TOO_LONG') : { ok: true, value: ids };
}

/**
 * Whether a value fits the type of its field, as the API checks it: TEXT one trimmed line of 1..500 characters, NUMBER a finite number, DATE a calendar
 * `YYYY-MM-DD`, CHECKBOX a boolean, SELECT one of its options' values (answered with the option's label), MULTI_SELECT a non-empty list of distinct option values
 * (a label per option; `null` clears it). A HOST field's options are the token's, and with `'LABELLED'` a HOST SELECT takes `{ value, label }` and a HOST
 * MULTI_SELECT a list of them (at most 200) instead.
 */
export function checkCustomFieldValue(field: Pick<FormField, 'type' | 'options'> & { readonly source?: string | undefined; readonly key?: string | undefined; readonly maxFiles?: number | undefined }, value: unknown, hostOptions?: HostOptions): CheckedCustomFieldValue {
  const host = field.source === 'HOST';
  if (host && hostOptions === 'LABELLED') {
    if (field.type === 'MULTI_SELECT') return checkList(value, labelledOptionOf, MAX_HOST_OPTIONS_PER_FIELD);
    const option = labelledOptionOf(value);
    return option.ok ? { ok: true, value: option.value, label: option.label } : refused(option.reason);
  }
  const options = host ? optionsOf({ key: field.key ?? '', options: field.options, source: field.source }, hostOptions) : field.options;
  switch (field.type) {
    case 'TEXT': {
      if (typeof value !== 'string') return refused('TYPE');
      const text = value.trim().normalize('NFC');
      if (text === '') return refused('EMPTY');
      if (/[\r\n]/.test(text)) return refused('MULTILINE');
      if ([...text].length > MAX_CUSTOM_FIELD_TEXT) return refused('TOO_LONG');
      return { ok: true, value: text };
    }
    case 'NUMBER':
      return typeof value === 'number' && Number.isFinite(value) ? { ok: true, value } : refused('TYPE');
    case 'DATE':
      if (typeof value !== 'string') return refused('TYPE');
      return isCalendarDate(value) ? { ok: true, value } : refused('INVALID_DATE');
    case 'CHECKBOX':
      return typeof value === 'boolean' ? { ok: true, value } : refused('TYPE');
    case 'SELECT': {
      const option = optionAmong(options)(value);
      return option.ok ? { ok: true, value: option.value, label: option.label } : refused(option.reason);
    }
    case 'MULTI_SELECT':
      return checkList(value, optionAmong(options), options.length);
    case 'FILE':
      return checkFiles(value, field.maxFiles ?? 1);
    default:
      return refused('TYPE');
  }
}

/** The topics of `GET /v1/me/form`, which name their id `topicId`, as the resolver reads them. */
export function formTopicsOf(topics: readonly { readonly topicId: string; readonly parentTopicId: string | null; readonly fieldRules: readonly { readonly fieldId: string; readonly rule: string }[] }[]): FormTopic[] {
  return topics.map(({ topicId, parentTopicId, fieldRules }) => ({ id: topicId, parentTopicId, fieldRules }));
}
