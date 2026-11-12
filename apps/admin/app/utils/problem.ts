import type { WidgetAppearanceBreaksProductsProblemProductsItem, WidgetContrastViolation } from '@tasuke/sdk';

const record = (value: unknown): Record<string, unknown> | undefined => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined);

/**
 * The code of a failed BFF call: the `code` of the Problem Details it forwarded (the copy is chosen by it, never by `title` or `detail`), else UNKNOWN.
 * `$fetch` puts the body of the answer in `error.data`, and Nitro makes that body from the error of the route, so the problem is one level further in: `error.data.data.code`.
 * An error that already is the problem (`error.data.code`) reads too.
 */
export function problemCode(error: unknown): string {
  const code = problemMember(error, 'code');
  return typeof code === 'string' ? code : 'UNKNOWN';
}

const CODE = /^[A-Z][A-Z0-9_]*$/;

/** A member of the problem a failed BFF call forwarded, read where `problemCode` reads the code. */
function problemMember(error: unknown, member: string): unknown {
  const body = record(record(error)?.data);
  return record(body?.data)?.[member] ?? body?.[member];
}

/**
 * The `reason` of a failed BFF call: the fixed code the API adds to some refusals (the validator that refused a move, ADR-0064 §4), read instead of `detail`.
 * `undefined` when the problem has none, or when it is not a SCREAMING_SNAKE_CASE code.
 */
export function problemReason(error: unknown): string | undefined {
  const reason = problemMember(error, 'reason');
  return typeof reason === 'string' && CODE.test(reason) ? reason : undefined;
}

/** One entry of the `errors[]` of a VALIDATION_FAILED refusal: its JSON Pointer and issue code. Never its `detail`, which no copy is chosen by. */
export interface ProblemFieldError {
  readonly pointer: string;
  readonly code?: string;
}

/** The `errors[]` a failed BFF call forwarded, read where `problemCode` reads the code; entries without a pointer are left out. Empty when it has none. */
export function problemFieldErrors(error: unknown): ProblemFieldError[] {
  const errors = problemMember(error, 'errors');
  return (Array.isArray(errors) ? errors : []).flatMap((item) => {
    const entry = record(item);
    if (typeof entry?.pointer !== 'string') return [];
    return [typeof entry.code === 'string' ? { pointer: entry.pointer, code: entry.code } : { pointer: entry.pointer }];
  });
}

const FIELD = /^[a-zA-Z][a-zA-Z0-9]*$/;

/**
 * The `field` of a failed BFF call: the input or the section a field-scoped refusal names (ADR-0014), a plain identifier: a quick reply's `title` or `topicIds`
 * (ADR-0080), the API token Zendesk refused or the brands of a mapping (ADR-0079). Read instead of `detail`; `undefined` when the problem has none, or when it is
 * not a field name.
 */
export function problemField(error: unknown): string | undefined {
  const field = problemMember(error, 'field');
  return typeof field === 'string' && FIELD.test(field) ? field : undefined;
}

const CONTRAST_FIELD = /^colors\.(light|dark)\.(ink|accentInk|accent|headerInk|edge)$/;
const HEX_COLOR = /^#[0-9a-f]{6}$/;

/** Only a violation whose field is an editable colour and whose suggestion is `#rrggbb`: the panel paints the suggestion, so nothing else is ever taken for one. */
const isViolation = (value: unknown): value is WidgetContrastViolation => {
  const entry = record(value);
  return (
    (entry?.theme === 'light' || entry?.theme === 'dark') &&
    typeof entry.pair === 'string' &&
    typeof entry.ratio === 'number' &&
    typeof entry.required === 'number' &&
    typeof entry.field === 'string' &&
    CONTRAST_FIELD.test(entry.field) &&
    typeof entry.suggestion === 'string' &&
    HEX_COLOR.test(entry.suggestion)
  );
};

const violationsIn = (value: unknown): WidgetContrastViolation[] | undefined => (Array.isArray(value) && value.length > 0 && value.every(isViolation) ? value : undefined);

/**
 * The `violations` of a failed BFF call refused as `WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT` (ADR-0107 §20): per pair, the colour to change (`field`) and a passing
 * `suggestion`. `undefined` for any other refusal, or when the list is missing or malformed.
 */
export function problemContrastViolations(error: unknown): WidgetContrastViolation[] | undefined {
  return problemMember(error, 'code') === 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT' ? violationsIn(problemMember(error, 'violations')) : undefined;
}

/**
 * The `products` of a failed BFF call refused as `WIDGET_APPEARANCE_BREAKS_PRODUCTS` (ADR-0107 §22), each with its violations. `undefined` for any other refusal,
 * or when the list is missing or malformed.
 */
export function problemContrastBreaks(error: unknown): WidgetAppearanceBreaksProductsProblemProductsItem[] | undefined {
  if (problemMember(error, 'code') !== 'WIDGET_APPEARANCE_BREAKS_PRODUCTS') return undefined;
  const products = problemMember(error, 'products');
  const valid = (value: unknown): value is WidgetAppearanceBreaksProductsProblemProductsItem => {
    const entry = record(value);
    return typeof entry?.productId === 'string' && typeof entry.productName === 'string' && violationsIn(entry.violations) !== undefined;
  };
  return Array.isArray(products) && products.length > 0 && products.every(valid) ? products : undefined;
}

/** `errors.<code>` when the catalog has copy for it, else `errors.UNKNOWN`. Only an API code shape can build a key, so a message of the catalog (`retryAfter`) is never taken for a reason. */
export function problemMessageKey(code: string, hasMessage: (key: string) => boolean): string {
  const key = `errors.${code}`;
  return CODE.test(code) && hasMessage(key) ? key : 'errors.UNKNOWN';
}
