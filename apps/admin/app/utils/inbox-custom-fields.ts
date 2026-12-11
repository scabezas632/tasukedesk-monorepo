import type { CustomField, TicketListItem } from '@tasuke/sdk';
import type { CustomFieldClause, Filters } from './ticket-query';
import { valueText } from './ticket-custom-fields';

/**
 * ADR-0118 §10, Q9: what the inbox offers of the product's custom fields: a filter by value on the types that have one (a SELECT or a CHECKBOX «is», a MULTI_SELECT
 * «includes» any of its options, a NUMBER or a DATE from and to; never a TEXT) and a column per chosen field. The API checks every clause again against the catalog.
 */
const FILTERABLE: ReadonlySet<string> = new Set(['SELECT', 'CHECKBOX', 'MULTI_SELECT', 'NUMBER', 'DATE']);

/** The active fields a filter can take, in form order. */
export const filterableFields = (fields: readonly CustomField[]): CustomField[] => fields.filter((field) => !field.archived && FILTERABLE.has(field.type));
/** The active fields a column can show, in form order: any type. */
export const columnFields = (fields: readonly CustomField[]): CustomField[] => fields.filter((field) => !field.archived);

/** The clauses with the ones of `fieldId` replaced by `next` (none takes that field's filter off); the other fields' keep their order, the new ones go last. */
export const withFieldClauses = (clauses: readonly CustomFieldClause[], fieldId: string, next: readonly CustomFieldClause[]): CustomFieldClause[] => [
  ...clauses.filter((clause) => clause.fieldId !== fieldId),
  ...next,
];

export interface FieldWords {
  readonly yes: string;
  readonly no: string;
  /** ADR-0143 §11: a FILE column shows how many files, never their ids («1 archivo», «N archivos»). */
  readonly files?: (count: number) => string;
  /** The words of a lower and an upper bound («desde 10», «hasta 2026-12-31»). */
  readonly from: (value: string) => string;
  readonly to: (value: string) => string;
}

/** The value a clause names, as the agent reads it: an option by its label, a checkbox as yes or no, a bound with its words. */
const clauseValueText = (clause: CustomFieldClause, field: CustomField | undefined, words: FieldWords): string => {
  if (clause.op === 'gte') return words.from(clause.value);
  if (clause.op === 'lte') return words.to(clause.value);
  if (field?.type === 'CHECKBOX') return clause.value === 'true' ? words.yes : words.no;
  return field?.options.find((option) => option.value === clause.value)?.label ?? clause.value;
};

/** The words of the chip of a clause: the field's label and the value; the value alone for a field the catalog does not (yet) have. */
export const clauseChipText = (clause: CustomFieldClause, field: CustomField | undefined, words: FieldWords): string =>
  field === undefined ? clauseValueText(clause, field, words) : `${field.label}: ${clauseValueText(clause, field, words)}`;

/** The text of a column cell: the row's value of the field as the ticket's «Campos» reads it; empty when the ticket has none. */
export function columnText(item: TicketListItem, field: CustomField, words: Pick<FieldWords, 'yes' | 'no' | 'files'>): string {
  const value = item.customFields?.find((candidate) => candidate.fieldId === field.id);
  return value === undefined ? '' : valueText({ fieldId: field.id, key: field.key, label: field.label, field, value, required: false, archived: field.archived }, words);
}

/**
 * The filters with only the clauses on fields this catalog can filter and the columns of fields it has (the address may come from another product, or the field may
 * have been archived since): the list never asks the API for a field of another product.
 */
export function keptForCatalog(filters: Filters, fields: readonly CustomField[]): Filters {
  const filterable = new Set(filterableFields(fields).map((field) => field.id));
  const shown = new Set(columnFields(fields).map((field) => field.id));
  const { customFields, columns, ...rest } = filters;
  const clauses = (customFields ?? []).filter((clause) => filterable.has(clause.fieldId));
  const kept = (columns ?? []).filter((id) => shown.has(id));
  return { ...rest, ...(clauses.length === 0 ? {} : { customFields: clauses }), ...(kept.length === 0 ? {} : { columns: kept }) };
}
