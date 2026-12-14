import { Err, Ok } from './result.js';
import type { Result } from './result.js';
import { characterCount } from './text.js';

/** Why an admin's notice template is refused: a kind, never the text. */
export type NoticeTemplateProblem = 'UNKNOWN_FIELD' | 'MALFORMED' | 'TOO_LONG';

const FIELD = /\{\{\s*([^{}]*?)\s*\}\}/g;

/**
 * The rule of every admin-written notice template (ADR-0050 §2, ADR-0053 §2): trimmed, NFC, at most `maxLength` characters, every `{{ … }}` one of `fields`
 * and no brace left over; `null` when it is empty.
 */
export function parseNoticeTemplate(raw: string, fields: Pick<ReadonlySet<string>, 'has'>, maxLength: number): Result<string | null, NoticeTemplateProblem> {
  const template = raw.trim().normalize('NFC');
  if (template === '') return Ok(null);
  if (characterCount(template) > maxLength) return Err('TOO_LONG');
  if (template.includes('\u0000')) return Err('MALFORMED');
  for (const [, name] of template.matchAll(FIELD)) {
    if (name === undefined || name === '') return Err('MALFORMED');
    if (!fields.has(name)) return Err('UNKNOWN_FIELD');
  }
  if (/\{\{|\}\}/.test(template.replace(FIELD, ''))) return Err('MALFORMED');
  return Ok(template);
}

/** Whether a parsed template holds the field `name`. */
export const noticeTemplateNames = (template: string, name: string): boolean => [...template.matchAll(FIELD)].some((match) => match[1] === name);

/** Fills a parsed template in one pass: a value is plain text, so a value that looks like a field is never expanded again. */
export function renderNoticeTemplate(template: string, byField: Readonly<Record<string, string>>): string {
  return template.replace(FIELD, (match, name: string) => byField[name] ?? match);
}
