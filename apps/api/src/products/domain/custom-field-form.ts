import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { CustomFieldFill, CustomFieldRule, CustomFieldSource, CustomFieldType, MAX_HOST_OPTION_LABEL, MAX_HOST_OPTION_VALUE, MAX_HOST_OPTIONS_PER_FIELD, ruleRank } from './custom-field-catalog.js';
import type { CustomFieldDefinitionSnapshot } from './custom-field-catalog.js';
import type { TopicSnapshot } from './topic-tree.js';

/**
 * ADR-0118 §4-§5: the form a customer fills for a topic, worked out the same way by the API (OpenTicket, the customer edit) and the widget. Pure and
 * framework-free: it reads plain snapshots, so the vectors in `packages/contracts/src/fixtures/custom-field-form-vectors.json` pin both implementations.
 */

/** What the resolver reads of a definition. */
export type FormField = Pick<CustomFieldDefinitionSnapshot, 'id' | 'key' | 'type' | 'fill' | 'source' | 'options' | 'defaultRule' | 'archived' | 'condition'>;

/** One option a product signed for a HOST field (§7). */
export interface HostOption {
  readonly value: string;
  readonly label: string;
}

/**
 * Where the values of a HOST SELECT come from (§7): the options the customer's token signed, by field key (a HOST field the token brings none for is left out of
 * the form, REQUIRED or not); `'LABELLED'`, a product's backend or an agent, who give any `{ value, label }`. Absent, the field's own `options`: the form the API
 * already filled with the token's options (`GET /v1/me/form`), left out when empty.
 */
export type HostOptions = Readonly<Record<string, readonly HostOption[]>> | 'LABELLED';
/** What the resolver reads of a topic: where it hangs and the rules it fixes. */
export type FormTopic = Pick<TopicSnapshot, 'id' | 'parentTopicId' | 'fieldRules'>;

/** Where the base rule of a field came from: the topic itself, an ancestor of it, or the field's `defaultRule`. */
export type CustomFieldRuleSource = 'TOPIC' | 'INHERITED' | 'DEFAULT';

export interface ResolvedCustomField {
  readonly fieldId: string;
  readonly key: string;
  /** The final rule: the base rule raised by a met condition, never lowered. */
  readonly rule: CustomFieldRule;
  readonly ruleSource: CustomFieldRuleSource;
  /** The topic whose rule is the base rule (the topic itself for `TOPIC`, the ancestor for `INHERITED`); `null` for `DEFAULT`. */
  readonly ruleTopicId: string | null;
  /** Whether a met condition raised the rule above the base rule. */
  readonly raisedByCondition: boolean;
}

export interface ResolveCustomFieldFormInput {
  readonly fields: readonly FormField[];
  readonly topics: readonly FormTopic[];
  /** The ticket's topic; `null` (or one not in `topics`) resolves every field to its `defaultRule`. */
  readonly topicId: string | null;
  /** The values given so far, by field key. Only what conditions compare is read here; validating them is `checkCustomFieldValue`'s job. */
  readonly values: Readonly<Record<string, unknown>>;
  /** Where HOST fields take their options (§7); absent, their own. */
  readonly hostOptions?: HostOptions | undefined;
}

/** The options a SELECT offers: a STATIC one its own, a HOST one the token's for its key (none when it brings none), or its own when no token options are given. */
function optionsOf(field: Pick<FormField, 'key' | 'options'> & { readonly source?: string | undefined }, hostOptions: HostOptions | undefined): readonly HostOption[] {
  if (field.source !== CustomFieldSource.HOST || hostOptions === undefined || hostOptions === 'LABELLED') return field.options;
  return Object.hasOwn(hostOptions, field.key) ? (hostOptions[field.key] ?? []) : [];
}

/** Whether a field is in the customer's form at all (§2, §7, §8): active, MANUAL or SUGGESTED (never CONTEXT), and a HOST one only with options to choose from. */
function isInForm(field: FormField, hostOptions: HostOptions | undefined): boolean {
  if (field.archived || field.fill === CustomFieldFill.CONTEXT) return false;
  return field.source !== CustomFieldSource.HOST || hostOptions === 'LABELLED' || optionsOf(field, hostOptions).length > 0;
}

interface BaseRule {
  rule: CustomFieldRule;
  ruleSource: CustomFieldRuleSource;
  ruleTopicId: string | null;
}

/** The base rule of a field: the nearest topic on the path to the root that fixes one, else the default. */
function baseRuleOf(field: FormField, path: readonly FormTopic[]): BaseRule {
  for (const [index, topic] of path.entries()) {
    const fixed = topic.fieldRules?.find((r) => r.fieldId === field.id);
    if (fixed !== undefined) return { rule: fixed.rule, ruleSource: index === 0 ? 'TOPIC' : 'INHERITED', ruleTopicId: topic.id };
  }
  return { rule: field.defaultRule, ruleSource: 'DEFAULT', ruleTopicId: null };
}

/** The topic and its ancestors, the topic first; empty when there is no topic or it is not in the tree. A cycle (corruption) stops the walk. */
function pathOf(topicId: string | null, topics: readonly FormTopic[]): FormTopic[] {
  const byId = new Map(topics.map((t) => [t.id, t]));
  const path: FormTopic[] = [];
  for (let current = topicId === null ? undefined : byId.get(topicId); current !== undefined && !path.includes(current); current = current.parentTopicId === null ? undefined : byId.get(current.parentTopicId)) {
    path.push(current);
  }
  return path;
}

/**
 * The values of a controller as a condition compares them: a SELECT's option value, "true"/"false" for a CHECKBOX, the option values a MULTI_SELECT's list holds
 * (a condition is met when it contains one, Q8); empty when it holds nothing comparable.
 */
function comparable(field: FormField, value: unknown): readonly string[] {
  if (field.type === CustomFieldType.CHECKBOX) return typeof value === 'boolean' ? [String(value)] : [];
  if (field.type === CustomFieldType.SELECT) return typeof value === 'string' ? [value] : [];
  if (field.type === CustomFieldType.MULTI_SELECT) return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  return [];
}

/**
 * The rule of every active MANUAL and SUGGESTED field, in catalog order (§4-§5, §7): a SUGGESTED field is a MANUAL one whose value the page preloads, a HOST
 * one without options to choose from is left out (not shown, not required), and a CONTEXT field is never in the form (§8). A field's base rule is its topic's, else the nearest ancestor's, else its `defaultRule`.
 * A condition is met only when its controller is not HIDDEN (after the controller's own condition) and holds one of its values (a MULTI_SELECT: contains one); a met condition raises the
 * rule to `raiseTo` and never lowers it. The catalog keeps chains at two levels without cycles; a cycle in corrupt data resolves as "not met".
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
    if (condition !== null && controller !== undefined && !resolving.has(controller.id) && ruleRank(condition.raiseTo) > ruleRank(rule)) {
      const visible = resolve(controller).rule !== CustomFieldRule.HIDDEN;
      const values = comparable(controller, input.values[controller.key]);
      if (visible && values.some((value) => condition.values.includes(value))) rule = condition.raiseTo;
    }
    const result: ResolvedCustomField = { fieldId: field.id, key: field.key, ...base, rule, raisedByCondition: rule !== base.rule };
    resolving.delete(field.id);
    resolved.set(field.id, result);
    return result;
  };

  return active.map(resolve);
}

/** Why a value does not fit its field (ADR-0118 §2-§3). Fixed codes: what P3 reports per key, never the value itself. */
export type CustomFieldValueProblem = 'TYPE' | 'EMPTY' | 'TOO_LONG' | 'MULTILINE' | 'INVALID_DATE' | 'NOT_AN_OPTION';

/** A HOST value a product's backend or an agent gives: `{ value, label }`, nothing else. */
const isLabelled = (value: unknown): value is { readonly value: unknown; readonly label: unknown } =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 2 && Object.hasOwn(value, 'value') && Object.hasOwn(value, 'label');

/** One trimmed line of 1..`max` characters, or why not. */
function lineOf(raw: unknown, max: number): Result<string, CustomFieldValueProblem> {
  if (typeof raw !== 'string') return Err('TYPE');
  const text = raw.trim().normalize('NFC');
  if (text === '') return Err('EMPTY');
  if (/[\r\n]/.test(text)) return Err('MULTILINE');
  return characterCount(text) > max ? Err('TOO_LONG') : Ok(text);
}

/** One chosen option: its value and the label the ticket keeps as the snapshot. */
interface ChosenOption {
  readonly value: string;
  readonly label: string;
}

/** §7: a HOST option a product's backend or an agent gives, `{ value, label }` with a value of up to 100 characters and a label of up to 120. */
function labelledOptionOf(value: unknown): Result<ChosenOption, CustomFieldValueProblem> {
  if (!isLabelled(value)) return Err('TYPE');
  const option = lineOf(value.value, MAX_HOST_OPTION_VALUE);
  if (option.isErr()) return option;
  const label = lineOf(value.label, MAX_HOST_OPTION_LABEL);
  return label.isErr() ? label : Ok({ value: option.unwrap(), label: label.unwrap() });
}

/** One option value of `options`, with its label. */
const optionAmong =
  (options: readonly HostOption[]) =>
  (value: unknown): Result<ChosenOption, CustomFieldValueProblem> => {
    if (typeof value !== 'string') return Err('TYPE');
    const option = options.find((o) => o.value === value);
    return option === undefined ? Err('NOT_AN_OPTION') : Ok({ value: option.value, label: option.label });
  };

/**
 * ADR-0118 §2, Q8: a MULTI_SELECT's value, a non-empty list of distinct options (each one checked by `item`), at most `max` of them: the option values in the
 * order given, with the label snapshot of each in the same order. A repeated option is `TYPE` (a list of options is a set), more than `max` is `TOO_LONG`.
 */
function checkList(value: unknown, item: (raw: unknown) => Result<ChosenOption, CustomFieldValueProblem>, max: number): Result<CheckedCustomFieldValue, CustomFieldValueProblem> {
  if (!Array.isArray(value)) return Err('TYPE');
  if (value.length === 0) return Err('EMPTY');
  const chosen: ChosenOption[] = [];
  for (const raw of value) {
    const option = item(raw);
    if (option.isErr()) return option;
    chosen.push(option.unwrap());
  }
  if (new Set(chosen.map((o) => o.value)).size !== chosen.length) return Err('TYPE');
  if (chosen.length > max) return Err('TOO_LONG');
  return Ok({ value: chosen.map((o) => o.value), label: chosen.map((o) => o.label) });
}

/** A value as a ticket keeps it, and for a SELECT (one) or a MULTI_SELECT (one per chosen option, in the same order) the label of its option at that moment (§3). */
export interface CheckedCustomFieldValue {
  readonly value: string | number | boolean | readonly string[];
  readonly label?: string | readonly string[];
}

/** ADR-0118 §2: a TEXT is one line of up to 500 characters. */
export const MAX_CUSTOM_FIELD_TEXT = 500;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

const isLeapYear = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
const daysIn = (year: number, month: number): number => [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 0;

/** A `YYYY-MM-DD` that names a day of the calendar: no time, no zone. Arithmetic only, so no clock is read. */
function isCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return month >= 1 && month <= 12 && day >= 1 && day <= daysIn(year, month);
}

/**
 * Whether a value fits the type of its field: TEXT one trimmed line of 1..500 characters, NUMBER a finite number, DATE a calendar `YYYY-MM-DD`, CHECKBOX a
 * boolean, SELECT the value of one of its options (answered with the option's label as the snapshot), MULTI_SELECT a non-empty list of distinct option values
 * (answered with a label per option, at most as many as it offers; `null` is what clears it), FILE a non-empty list of distinct attachment ids, at most `maxFiles`. A HOST field's options are the token's (§7: the label comes from the
 * token, never from the browser), and with `'LABELLED'` a HOST SELECT takes `{ value, label }` and a HOST MULTI_SELECT a list of them (at most 200, what a token may
 * offer) instead. Whether the field may take a value at all (archived, hidden for the topic) is the use case's question.
 */
export function checkCustomFieldValue(
  field: Pick<FormField, 'type' | 'options'> & { readonly source?: string | undefined; readonly key?: string | undefined; readonly maxFiles?: number | undefined },
  value: unknown,
  hostOptions?: HostOptions,
): Result<CheckedCustomFieldValue, CustomFieldValueProblem> {
  const host = field.source === CustomFieldSource.HOST;
  if (host && hostOptions === 'LABELLED') {
    return field.type === CustomFieldType.MULTI_SELECT ? checkList(value, labelledOptionOf, MAX_HOST_OPTIONS_PER_FIELD) : labelledOptionOf(value);
  }
  const options = host ? optionsOf({ key: field.key ?? '', options: field.options, source: field.source }, hostOptions) : field.options;
  switch (field.type) {
    case CustomFieldType.TEXT: {
      if (typeof value !== 'string') return Err('TYPE');
      const text = value.trim().normalize('NFC');
      if (text === '') return Err('EMPTY');
      if (/[\r\n]/.test(text)) return Err('MULTILINE');
      if (characterCount(text) > MAX_CUSTOM_FIELD_TEXT) return Err('TOO_LONG');
      return Ok({ value: text });
    }
    case CustomFieldType.NUMBER:
      return typeof value === 'number' && Number.isFinite(value) ? Ok({ value }) : Err('TYPE');
    case CustomFieldType.DATE:
      if (typeof value !== 'string') return Err('TYPE');
      return isCalendarDate(value) ? Ok({ value }) : Err('INVALID_DATE');
    case CustomFieldType.CHECKBOX:
      return typeof value === 'boolean' ? Ok({ value }) : Err('TYPE');
    case CustomFieldType.SELECT:
      return optionAmong(options)(value);
    case CustomFieldType.MULTI_SELECT:
      return checkList(value, optionAmong(options), options.length);
    case CustomFieldType.FILE:
      return checkFiles(value, field.maxFiles ?? 1);
  }
}

/**
 * ADR-0143 §3: a FILE's value, a non-empty list of distinct attachment ids, at most `max` (the field's `maxFiles`). Like a MULTI_SELECT, a repeated id is `TYPE` and
 * more than `max` is `TOO_LONG`. Whose the files are, their categories and the quota are the ticketing use cases' to check, in the unit of work.
 */
function checkFiles(value: unknown, max: number): Result<CheckedCustomFieldValue, CustomFieldValueProblem> {
  if (!Array.isArray(value)) return Err('TYPE');
  if (value.length === 0) return Err('EMPTY');
  const ids: string[] = [];
  for (const raw of value) {
    if (typeof raw !== 'string') return Err('TYPE');
    if (raw === '') return Err('EMPTY');
    ids.push(raw);
  }
  if (new Set(ids).size !== ids.length) return Err('TYPE');
  return ids.length > max ? Err('TOO_LONG') : Ok({ value: ids });
}
