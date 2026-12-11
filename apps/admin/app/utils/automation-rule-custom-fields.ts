import { automationCustomFieldPlaceholderOf } from '@tasuke/sdk';
import type { AutomationCondition, CustomField } from '@tasuke/sdk';

/**
 * ADR-0118 §13 (Q6): what an automation rule may do with the custom fields of its product. The API is the authority (it checks every field against the catalog
 * when the rule is saved); the editor only offers what it would accept.
 */
export type CustomFieldCondition = Extract<AutomationCondition, { field: 'CUSTOM_FIELD' }>;
export type CustomFieldOperator = CustomFieldCondition['operator'];

/** The types a condition compares and the operators of each: SELECT and CHECKBOX is / is not, NUMBER is / greater / less than, MULTI_SELECT contains. */
const OPERATORS: Readonly<Partial<Record<CustomField['type'], readonly CustomFieldOperator[]>>> = {
  SELECT: ['IS', 'IS_NOT'],
  CHECKBOX: ['IS', 'IS_NOT'],
  NUMBER: ['IS', 'GT', 'LT'],
  MULTI_SELECT: ['CONTAINS'],
};

export const customFieldOperators = (type: CustomField['type']): readonly CustomFieldOperator[] => OPERATORS[type] ?? [];

/** A CONTEXT field the page reports (unsigned) never decides nor is shown by a rule (ADR-0118 §8). */
const decides = (field: CustomField): boolean => field.fill !== 'CONTEXT' || field.trust === 'TOKEN';

/** The fields a condition may test, in catalog order: active ones that may decide and that a condition compares, and any the rule already names (archived since). */
export function conditionCustomFields(fields: readonly CustomField[], heldIds: readonly string[]): CustomField[] {
  return fields.filter((field) => decides(field) && customFieldOperators(field.type).length > 0 && (!field.archived || heldIds.includes(field.id)));
}

/** The value of the field select for a custom field, apart from the fixed fields (`PRIORITY`, `TOPIC`, …). */
const CHOICE_PREFIX = 'custom:';
export const customFieldChoiceValue = (fieldId: string): string => `${CHOICE_PREFIX}${fieldId}`;
export const customFieldIdOfChoice = (value: string): string | undefined => (value.startsWith(CHOICE_PREFIX) ? value.slice(CHOICE_PREFIX.length) : undefined);

/** A new condition on a field: its first operator (greater than for a NUMBER) and a value of its kind (the first static option, if any). */
export function emptyCustomFieldCondition(field: CustomField): CustomFieldCondition {
  const base = { field: 'CUSTOM_FIELD' as const, fieldId: field.id };
  switch (field.type) {
    case 'CHECKBOX':
      return { ...base, operator: 'IS', value: true };
    case 'NUMBER':
      return { ...base, operator: 'GT', value: 0 };
    case 'MULTI_SELECT':
      return { ...base, operator: 'CONTAINS', value: field.options[0]?.value ?? '' };
    default:
      return { ...base, operator: 'IS', value: field.options[0]?.value ?? '' };
  }
}

/** Whether a custom field condition is ready to save: a value, and a number that is one. */
export const customFieldConditionInvalid = (condition: CustomFieldCondition): boolean =>
  condition.value === '' || (typeof condition.value === 'number' && !Number.isFinite(condition.value));

/** ADR-0143 §11: a FILE field holds attachment ids, so it is never a placeholder (its value would leak into a note or a notice). */
const placeholdersOf = (fields: readonly CustomField[]): string[] => fields.filter((field) => field.type !== 'FILE').map((field) => `{{${automationCustomFieldPlaceholderOf(field.key)}}}`);

/** The custom field placeholders a note of a rule may hold: every active field but a CONTEXT one the page reports. */
export const noteFieldPlaceholders = (fields: readonly CustomField[]): string[] => placeholdersOf(fields.filter((field) => !field.archived && decides(field)));

/** The custom field placeholders a customer notice may hold (golden rule 1): only active fields the customer sees, never a CONTEXT one. */
export const noticeFieldPlaceholders = (fields: readonly CustomField[]): string[] =>
  placeholdersOf(fields.filter((field) => !field.archived && field.fill !== 'CONTEXT' && field.visibleToCustomer));
