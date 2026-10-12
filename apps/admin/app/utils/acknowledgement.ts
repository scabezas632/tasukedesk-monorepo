import type { AcknowledgementSettings } from '@tasuke/sdk';

/**
 * The fields an acknowledgement may hold (ADR-0050 §2): the ticket number, the ticket's subject and the product's name. Never the body of a message nor the name of an
 * agent. The API is the authority and refuses any other one; the panel offers these in its field picker and previews them.
 */
export const ACKNOWLEDGEMENT_FIELDS = ['ticket.number', 'ticket.subject', 'product.name'] as const;
export type AcknowledgementField = (typeof ACKNOWLEDGEMENT_FIELDS)[number];

const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;
const isField = (name: string): name is AcknowledgementField => (ACKNOWLEDGEMENT_FIELDS as readonly string[]).includes(name);

/** The template filled with sample values in one pass, as the API fills it: a value that looks like a field is never expanded, an unknown field stays as written. */
export const previewAcknowledgement = (template: string, values: Readonly<Record<AcknowledgementField, string>>): string =>
  template.replace(FIELD, (match, name: string) => (isField(name) ? values[name] : match));

/** The fields of a template the API would refuse, in the order they appear: the screen says so before the admin saves. */
export const unknownAcknowledgementFields = (template: string): string[] => [...template.matchAll(FIELD)].map(([, name]) => name ?? '').filter((name) => !isField(name));

/** The longest body the API keeps, in CHARACTERS: the code points of the trimmed NFC text (never UTF-16 units). */
export const MAX_ACKNOWLEDGEMENT_CHARACTERS = 2000;
export const acknowledgementTooLong = (text: string): boolean => [...text.trim().normalize('NFC')].length > MAX_ACKNOWLEDGEMENT_CHARACTERS;

/** The field picker: `{{field}}` at the cursor (at the end when there is none), and where the cursor goes after it. */
export function insertField(text: string, field: AcknowledgementField, caret: number | undefined): { readonly text: string; readonly caret: number } {
  const at = caret === undefined ? text.length : Math.min(Math.max(caret, 0), text.length);
  const token = `{{${field}}}`;
  return { text: `${text.slice(0, at)}${token}${text.slice(at)}`, caret: at + token.length };
}

/** The subject as an acknowledgement repeats it (ADR-0050 §2): one line, at most 120 characters of its NFC form. The API does the same with the real one. */
export const sampleSubject = (subject: string): string => [...subject.normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').replace(/ {2,}/g, ' ').trim()].slice(0, 120).join('');

export type { AcknowledgementSettings };
