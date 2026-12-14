import { escapeMarkdownText } from '@tasuke/sdk';

/**
 * What the templates of the automatic notices to the customer share (the acknowledgement, ADR-0050 §2, and the escalation notice, ADR-0053 §2): `{{field}}` placeholders
 * from a fixed list, filled in one pass, and a limit in characters. Each notice names its own fields; the API is the authority and refuses any other one.
 */
const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** The template filled in one pass, as the API fills it: a value that looks like a field is never expanded, a field without a value stays as written. */
export const fillTemplate = (template: string, values: Readonly<Record<string, string>>): string =>
  template.replace(FIELD, (match, name: string) => (Object.hasOwn(values, name) ? (values[name] ?? match) : match));

/**
 * A template of the markdown subset (a signature, a quick reply, ADR-0087 §5-§6) filled in one pass as the API fills it: each value goes in as LITERAL text
 * (escaped), so a name with `**` or `[` never produces formatting or a link.
 */
export const fillTemplateAsText = (template: string, values: Readonly<Record<string, string>>): string =>
  fillTemplate(template, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, escapeMarkdownText(value)])));

/** The fields of a template outside the allowed ones, in the order they appear: the screen says so before the admin saves. */
export const unknownTemplateFields = (template: string, allowed: readonly string[]): string[] =>
  [...template.matchAll(FIELD)].map(([, name]) => name ?? '').filter((name) => !allowed.includes(name));

/** Whether a text is longer than the API keeps, in CHARACTERS: the code points of the trimmed NFC text (never UTF-16 units). */
export const templateTooLong = (text: string, max: number): boolean => [...text.trim().normalize('NFC')].length > max;

/** What a field is kept apart from by a space: a word, or what closes one. Not an opening sign, a `#` or a path. */
const ENDS_A_WORD = /[\p{L}\p{N}.,;:!?)»}]$/u;

/** The field picker: `{{field}}` at the cursor (at the end when there is none), and where the cursor goes after it. */
export function insertField(text: string, field: string, caret: number | undefined): { readonly text: string; readonly caret: number } {
  const at = caret === undefined ? text.length : Math.min(Math.max(caret, 0), text.length);
  const token = `${ENDS_A_WORD.test(text.slice(0, at)) ? ' ' : ''}{{${field}}}`;
  return { text: `${text.slice(0, at)}${token}${text.slice(at)}`, caret: at + token.length };
}
