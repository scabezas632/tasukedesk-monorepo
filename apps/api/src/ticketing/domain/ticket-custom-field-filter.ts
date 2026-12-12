import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CustomFieldCatalogField, CustomFieldDefinitionType } from './ticket-custom-fields.js';

/**
 * ADR-0118 §10, §14, Q9: the inbox filter by custom field value. Within ONE product, a clause names a field of its catalog by id, an operator and a value; which
 * operator a field takes depends on its type, and that rule is the domain's (golden rule 3), never only the panel's:
 *
 * - `is` for a SELECT (an option value) and a CHECKBOX (`true` or `false`);
 * - `includes` for a MULTI_SELECT: the tickets whose value has ANY of the options asked (the clause repeated, one option each);
 * - `gte` and `lte` for a NUMBER and a DATE (`YYYY-MM-DD`): from, to, or both;
 * - never a TEXT: it is text a person wrote, and the inbox does not search it;
 * - never a FILE: its value is attachment ids (ADR-0143 §11).
 *
 * An archived field and a CONTEXT field are filtered like the others: their values stay on the tickets. Every clause of the query applies (AND).
 */

/** The operators of a clause. */
export type CustomFieldFilterOperator = 'is' | 'includes' | 'gte' | 'lte';

/** The rule above as data, per type, for whoever lists what a field takes (ADR-0104 §5, `list_ticket_fields`): none for a TEXT. `customFieldFiltersOf` is the check. */
export const CUSTOM_FIELD_FILTER_OPERATORS: Readonly<Record<CustomFieldDefinitionType, readonly CustomFieldFilterOperator[]>> = {
  SELECT: ['is'],
  CHECKBOX: ['is'],
  MULTI_SELECT: ['includes'],
  NUMBER: ['gte', 'lte'],
  DATE: ['gte', 'lte'],
  TEXT: [],
  FILE: [],
};

/** One clause as the caller wrote it: the field's id (canonical), the operator and the value, both still text. */
export interface CustomFieldFilterClause {
  readonly fieldId: string;
  readonly op: string;
  readonly value: string;
}

/** What the store is asked of one field: its value equal to one, holding any of several, or within a range (a bound may be missing). */
export type CustomFieldFilter =
  | { readonly fieldId: string; readonly match: 'EQUALS'; readonly value: string | boolean }
  | { readonly fieldId: string; readonly match: 'ANY_OF'; readonly values: readonly string[] }
  | { readonly fieldId: string; readonly match: 'RANGE'; readonly gte?: number | string; readonly lte?: number | string };

/** The longest option value a clause may name (ADR-0118 §7: the limit of a HOST value; a static option is shorter). */
const MAX_OPTION_VALUE = 100;
const NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `<fieldId>:<op>:<value>`: the first two colons separate, the value keeps any other one. `undefined` when the id is not one or a part is empty. */
export function customFieldFilterClauseOf(text: string): CustomFieldFilterClause | undefined {
  const first = text.indexOf(':');
  const second = first < 0 ? -1 : text.indexOf(':', first + 1);
  if (second < 0) return undefined;
  const fieldId = canonicalUuid(text.slice(0, first));
  const [op, value] = [text.slice(first + 1, second), text.slice(second + 1)];
  return fieldId === undefined || op.length === 0 || value.length === 0 ? undefined : { fieldId, op, value };
}

const isCalendarDate = (text: string): boolean => {
  const parts = DATE.exec(text);
  if (parts === null) return false;
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

/** A bound of a range of the field's type, or `undefined` when the text is not one. */
const boundOf = (type: 'NUMBER' | 'DATE', text: string): number | string | undefined => {
  if (type === 'DATE') return isCalendarDate(text) ? text : undefined;
  const value = NUMBER.test(text) ? Number(text) : Number.NaN;
  return Number.isFinite(value) ? value : undefined;
};

/**
 * The filters of the clauses against the product's catalog (`catalog`, archived fields included), one per field in the order first asked; `undefined` when any clause
 * names a field the catalog lacks, an operator its type does not take or a value that is not of its type, or when two clauses of a field contradict each other (two
 * values of `is`, two bounds of one side, operators of two kinds). Nothing of a value is ever repeated: the caller only learns the query was refused.
 */
export function customFieldFiltersOf(clauses: readonly CustomFieldFilterClause[], catalog: readonly CustomFieldCatalogField[]): readonly CustomFieldFilter[] | undefined {
  const fields = new Map(catalog.map((f) => [f.fieldId, f]));
  const filters = new Map<string, CustomFieldFilter>();
  for (const clause of clauses) {
    const field = fields.get(clause.fieldId);
    if (field === undefined) return undefined;
    const next = filterOf(field, clause, filters.get(field.fieldId));
    if (next === undefined) return undefined;
    filters.set(field.fieldId, next);
  }
  return [...filters.values()];
}

/** One clause merged into what its field already asked (`before`), or `undefined` when it does not fit. */
function filterOf(field: CustomFieldCatalogField, clause: CustomFieldFilterClause, before: CustomFieldFilter | undefined): CustomFieldFilter | undefined {
  const { fieldId } = field;
  switch (field.type) {
    case 'SELECT':
    case 'CHECKBOX': {
      if (clause.op !== 'is') return undefined;
      const value = field.type === 'SELECT' ? optionValueOf(clause.value) : clause.value === 'true' ? true : clause.value === 'false' ? false : undefined;
      if (value === undefined) return undefined;
      if (before !== undefined) return before.match === 'EQUALS' && before.value === value ? before : undefined;
      return { fieldId, match: 'EQUALS', value };
    }
    case 'MULTI_SELECT': {
      const value = clause.op === 'includes' ? optionValueOf(clause.value) : undefined;
      if (value === undefined || (before !== undefined && before.match !== 'ANY_OF')) return undefined;
      const values = before === undefined ? [] : before.values;
      return { fieldId, match: 'ANY_OF', values: values.includes(value) ? values : [...values, value] };
    }
    case 'NUMBER':
    case 'DATE': {
      if (clause.op !== 'gte' && clause.op !== 'lte') return undefined;
      const bound = boundOf(field.type, clause.value);
      if (bound === undefined || (before !== undefined && (before.match !== 'RANGE' || before[clause.op] !== undefined))) return undefined;
      const range = before?.match === 'RANGE' ? before : { fieldId, match: 'RANGE' as const };
      return clause.op === 'gte' ? { ...range, gte: bound } : { ...range, lte: bound };
    }
    case 'TEXT':
      return undefined; // Q9: text a person wrote is never a filter of the inbox
    case 'FILE':
      return undefined; // ADR-0143 §11: attachment ids are never a filter of the inbox
    default: {
      const unknown: never = field.type;
      throw new Error(`Unknown custom field type: ${String(unknown)}`);
    }
  }
}

const optionValueOf = (text: string): string | undefined => (text.length > 0 && text.length <= MAX_OPTION_VALUE ? text : undefined);
