import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { CustomFieldFill, CustomFieldRule, CustomFieldType, ruleRank } from './custom-field-catalog.js';
import type { CustomFieldDefinitionSnapshot } from './custom-field-catalog.js';
import type { TopicSnapshot } from './topic-tree.js';

/**
 * ADR-0118 §4-§5: the form a customer fills for a topic, worked out the same way by the API (OpenTicket, the customer edit) and the widget. Pure and
 * framework-free: it reads plain snapshots, so the vectors in `packages/contracts/src/fixtures/custom-field-form-vectors.json` pin both implementations.
 */

/** What the resolver reads of a definition. */
export type FormField = Pick<CustomFieldDefinitionSnapshot, 'id' | 'key' | 'type' | 'fill' | 'options' | 'defaultRule' | 'archived' | 'condition'>;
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

/** The value of a controller as a condition compares it: a SELECT's option value, "true"/"false" for a CHECKBOX; `undefined` when it holds nothing comparable. */
function comparable(field: FormField, value: unknown): string | undefined {
  if (field.type === CustomFieldType.CHECKBOX) return typeof value === 'boolean' ? String(value) : undefined;
  if (field.type === CustomFieldType.SELECT) return typeof value === 'string' ? value : undefined;
  return undefined;
}

/**
 * The rule of every active MANUAL field, in catalog order (§4-§5). A field's base rule is its topic's, else the nearest ancestor's, else its `defaultRule`.
 * A condition is met only when its controller is not HIDDEN (after the controller's own condition) and holds one of its values; a met condition raises the
 * rule to `raiseTo` and never lowers it. The catalog keeps chains at two levels without cycles; a cycle in corrupt data resolves as "not met".
 */
export function resolveCustomFieldForm(input: ResolveCustomFieldFormInput): ResolvedCustomField[] {
  const active = input.fields.filter((f) => !f.archived && f.fill === CustomFieldFill.MANUAL);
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
      const value = comparable(controller, input.values[controller.key]);
      if (visible && value !== undefined && condition.values.includes(value)) rule = condition.raiseTo;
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

/** A value as a ticket keeps it, and for a SELECT the label of its option at that moment (§3). */
export interface CheckedCustomFieldValue {
  readonly value: string | number | boolean;
  readonly label?: string;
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
 * boolean, SELECT the value of one of its options (answered with the option's label as the snapshot). Whether the field may take a value at all (archived,
 * hidden for the topic) is the use case's question.
 */
export function checkCustomFieldValue(field: Pick<FormField, 'type' | 'options'>, value: unknown): Result<CheckedCustomFieldValue, CustomFieldValueProblem> {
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
    case CustomFieldType.SELECT: {
      if (typeof value !== 'string') return Err('TYPE');
      const option = field.options.find((o) => o.value === value);
      return option === undefined ? Err('NOT_AN_OPTION') : Ok({ value: option.value, label: option.label });
    }
    case CustomFieldType.MULTI_SELECT:
      return Err('TYPE'); // the catalog refuses MULTI_SELECT fields until phase 3 opens them, so no form holds one yet
  }
}
