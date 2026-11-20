/**
 * ADR-0118 §4-§5, §2-§3: the form a customer fills for a topic, worked out in the browser exactly as the API works it out (`apps/api` products/domain/
 * custom-field-form.ts), so the widget shows, hides and requires the same fields OpenTicket asks for, and the admin panel's «Formulario» preview shows what the
 * widget will. A port, not a copy of the API's code: the SDK has no runtime dependency, so it reads plain shapes (the customer form's or the admin catalog's) and
 * answers plain objects. The vectors in `packages/contracts/src/fixtures/custom-field-form-vectors.json` pin both implementations to the same cases.
 */

export type CustomFieldRule = 'HIDDEN' | 'OPTIONAL' | 'REQUIRED';

/** What the resolver reads of a field: the customer form's shape, with the catalog's `fill` and `archived` when it has them (the form lists active MANUAL ones only). */
export interface FormField {
  readonly id: string;
  readonly key: string;
  readonly type: string;
  readonly fill?: string | undefined;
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

/** A controller's value as a condition compares it: a SELECT's option value, "true"/"false" for a CHECKBOX only when it was answered; otherwise nothing. */
function comparable(field: FormField, value: unknown): string | undefined {
  if (field.type === 'CHECKBOX') return typeof value === 'boolean' ? String(value) : undefined;
  if (field.type === 'SELECT') return typeof value === 'string' ? value : undefined;
  return undefined;
}

/**
 * The rule of every active MANUAL field, in catalog order. A field's base rule is its topic's, else the nearest ancestor's, else its `defaultRule`. A condition
 * is met only when its controller is not HIDDEN (after its own condition) and holds one of its values; a met condition raises the rule and never lowers it.
 */
export function resolveCustomFieldForm(input: ResolveCustomFieldFormInput): ResolvedCustomField[] {
  const active = input.fields.filter((f) => f.archived !== true && (f.fill ?? 'MANUAL') === 'MANUAL');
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
      const value = comparable(controller, input.values[controller.key]);
      if (visible && value !== undefined && condition.values.includes(value)) rule = raiseTo;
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

export type CheckedCustomFieldValue = { readonly ok: true; readonly value: string | number | boolean; readonly label?: string } | { readonly ok: false; readonly reason: CustomFieldValueProblem };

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

/**
 * Whether a value fits the type of its field, as the API checks it: TEXT one trimmed line of 1..500 characters, NUMBER a finite number, DATE a calendar
 * `YYYY-MM-DD`, CHECKBOX a boolean, SELECT one of its options' values (answered with the option's label).
 */
export function checkCustomFieldValue(field: Pick<FormField, 'type' | 'options'>, value: unknown): CheckedCustomFieldValue {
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
      if (typeof value !== 'string') return refused('TYPE');
      const option = field.options.find((o) => o.value === value);
      return option === undefined ? refused('NOT_AN_OPTION') : { ok: true, value: option.value, label: option.label };
    }
    default:
      return refused('TYPE');
  }
}

/** The topics of `GET /v1/me/form`, which name their id `topicId`, as the resolver reads them. */
export function formTopicsOf(topics: readonly { readonly topicId: string; readonly parentTopicId: string | null; readonly fieldRules: readonly { readonly fieldId: string; readonly rule: string }[] }[]): FormTopic[] {
  return topics.map(({ topicId, parentTopicId, fieldRules }) => ({ id: topicId, parentTopicId, fieldRules }));
}
