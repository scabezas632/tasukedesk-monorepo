import type { CustomFieldDefinitionType, CustomFieldValueProblem } from '../domain/ticket-custom-fields.js';

/** ADR-0145 §6: why an answer of the page was not saved. A code of a closed set, which the page says in the customer's language. */
export type FieldAnswerProblem =
  | 'REQUIRED'
  | CustomFieldValueProblem
  | 'TOO_MANY_FILES'
  | 'FILE_TYPE'
  /** An Excel workbook of before 2007 with macros, or with a password that hides whether it has them (ADR-0180 §3). */
  | 'FILE_MACROS'
  | 'FILE_NAME'
  | 'FILE_EMPTY'
  | 'FILE_TOO_LARGE'
  | 'FILE_REJECTED'
  /** The files of all the fields together pass the quota of the ticket (ADR-0143 §5). */
  | 'FILES_QUOTA'
  /** The customer replaced files so many times that the ticket takes no more of them in its fields (ADR-0163 §8). */
  | 'TOO_MANY_CHANGES'
  /** The field took its last file meanwhile: it has no room for another (ADR-0163 §8). */
  | 'FILES_FULL'
  /** Somebody else gave the field a value after the link did, so the link may not replace it (ADR-0163 §8). */
  | 'CHANGED'
  /** The uploads of the customer passed their limit (ADR-0111 §3), the scanner does not answer, or the file could not be given to the field: to try again later. */
  | 'FILES_LATER';

export type FieldAnswerProblems = Readonly<Record<string, FieldAnswerProblem>>;

const NUMBER = /^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d{1,3})?$/i;
/** `1.250` and `1,250` are a thousand and something for some people and one and something for others: read as either, it could be wrong by a thousand. */
const GROUPED = /^[+-]?[1-9]\d{0,2}[.,]\d{3}$/;

/**
 * The value an answer of an HTML form gives a field, or `undefined` for a blank one: a form only sends text. What cannot be read as the field's type is given as it
 * came, so the field's own check refuses it. A `FILE` field's answer is its files, never text.
 */
export function answerValueOf(type: CustomFieldDefinitionType, raw: readonly string[]): unknown {
  const given = raw.map((text) => text.trim()).filter((text) => text !== '');
  const [first] = given;
  if (first === undefined || type === 'FILE') return undefined;
  switch (type) {
    case 'NUMBER':
      return NUMBER.test(first) && !GROUPED.test(first) ? Number(first.replace(',', '.')) : first;
    case 'CHECKBOX':
      return first === 'true' ? true : first === 'false' ? false : first;
    case 'MULTI_SELECT':
      return [...new Set(given)];
    case 'TEXT':
    case 'DATE':
    case 'SELECT':
      return first;
  }
}
