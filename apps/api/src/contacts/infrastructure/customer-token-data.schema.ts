import { z } from 'zod';
import type { CustomerTokenData } from '../application/ports/customer-token.verifier.js';

// ADR-0118 §7, §8. The contacts context does not import the products catalog: these mirror its key pattern and HOST caps (`MAX_HOST_OPTION_*`,
// `CUSTOM_FIELD_KEY_PATTERN`, `MAX_ACTIVE_CUSTOM_FIELDS`), which the token cannot exceed anyway, since only declared keys are ever read (F4).

/** The catalog's field key pattern: a letter, then letters, digits or `_`, 40 at most. It never matches `__proto__`. */
export const TOKEN_FIELD_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** At most as many keys per claim as a product may have active fields. */
export const MAX_TOKEN_CLAIM_KEYS = 20;
export const MAX_TOKEN_FIELD_OPTIONS = 200;
export const MAX_TOKEN_OPTION_VALUE = 100;
export const MAX_TOKEN_OPTION_LABEL = 120;
/** Q5: a CONTEXT text is at most 200 characters. */
export const MAX_TOKEN_CONTEXT_TEXT = 200;
/** §7 "el claim completo tiene un tope de tamaño": the whole `tasuke_fields`, serialized, in UTF-8 bytes. Under the usual 16 KiB of request headers. */
export const MAX_TOKEN_FIELDS_CLAIM_BYTES = 16 * 1024;

const fieldKey = z.string().regex(TOKEN_FIELD_KEY_PATTERN);
const withAtMostKeys = (record: object): boolean => Object.keys(record).length <= MAX_TOKEN_CLAIM_KEYS;
/** `z.record` silently skips a `__proto__` key; a claim with a key outside the pattern is refused, not quietly cut, so the raw keys are checked first. */
const keyed = <T extends z.ZodType>(schema: T) =>
  z.unknown().refine((raw) => typeof raw !== 'object' || raw === null || Object.keys(raw).every((key) => TOKEN_FIELD_KEY_PATTERN.test(key))).pipe(schema);

const hostOption = z.object({ value: z.string().min(1).max(MAX_TOKEN_OPTION_VALUE), label: z.string().trim().min(1).max(MAX_TOKEN_OPTION_LABEL) });
const hostOptions = z
  .array(hostOption)
  .max(MAX_TOKEN_FIELD_OPTIONS)
  .refine((options) => new Set(options.map((o) => o.value)).size === options.length); // a value names one option

/** `tasuke_fields`: `{ [key]: { options: [{ value, label }] } }`. Tolerant of other members of an entry (they are dropped), never of a broken one. */
const fieldsClaim = z
  .unknown()
  .refine((raw) => Buffer.byteLength(JSON.stringify(raw)) <= MAX_TOKEN_FIELDS_CLAIM_BYTES) // the claim as signed, members that are dropped included
  .pipe(keyed(z.record(fieldKey, z.object({ options: hostOptions })).refine(withAtMostKeys)));

/** `tasuke_context`: `{ [key]: text | number }` (Q5: TEXT ≤200, NUMBER or a SELECT option value). */
const contextClaim = keyed(z.record(fieldKey, z.union([z.string().max(MAX_TOKEN_CONTEXT_TEXT), z.number()])).refine(withAtMostKeys));

/**
 * The custom field data of a verified payload: `undefined` when it carries neither claim, `'INVALID'` when one breaks its schema or caps (the token is then
 * refused, never truncated: §7). Zod reports no input in its issues and they are dropped here: nothing of a claim is ever echoed or logged (golden rules 7, 10).
 */
export function parseCustomerTokenData(payload: Readonly<Record<string, unknown>>): CustomerTokenData | 'INVALID' | undefined {
  const { tasuke_fields: fields, tasuke_context: context } = payload;
  if (fields === undefined && context === undefined) return undefined;
  const parsedFields = fields === undefined ? undefined : fieldsClaim.safeParse(fields);
  const parsedContext = context === undefined ? undefined : contextClaim.safeParse(context);
  if (parsedFields?.success === false || parsedContext?.success === false) return 'INVALID';
  const fieldOptions = Object.fromEntries(Object.entries(parsedFields?.data ?? {}).map(([key, entry]) => [key, entry.options]));
  return { fieldOptions, context: parsedContext?.data ?? {} };
}
