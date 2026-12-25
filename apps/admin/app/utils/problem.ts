import type { CustomFieldErrorReason } from '@tasuke/sdk';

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

/** ADR-0170 §6: which question of an exam a refusal is about, counted from 1 (`question`), read where `problemCode` reads the code; `undefined` when it names none. */
export function problemQuestion(error: unknown): number | undefined {
  const question = problemMember(error, 'question');
  return Number.isInteger(question) && (question as number) > 0 ? (question as number) : undefined;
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

/**
 * ADR-0118 §3: the keys a refused change of custom field values names (`customFieldErrors`), each with its reason, read where `problemCode` reads the code. Only
 * well-formed entries; empty when it names none.
 */
export function problemCustomFieldErrors(error: unknown): Array<{ key: string; reason: CustomFieldErrorReason }> {
  const listed = problemMember(error, 'customFieldErrors');
  return (Array.isArray(listed) ? listed : []).flatMap((item) => {
    const entry = record(item);
    return typeof entry?.key === 'string' && typeof entry.reason === 'string' && CUSTOM_FIELD_REASONS.has(entry.reason) ? [{ key: entry.key, reason: entry.reason as CustomFieldErrorReason }] : [];
  });
}
const CUSTOM_FIELD_REASONS: ReadonlySet<string> = new Set(['TYPE', 'EMPTY', 'TOO_LONG', 'MULTILINE', 'INVALID_DATE', 'NOT_AN_OPTION', 'REQUIRED', 'NOT_AVAILABLE']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ADR-0118 §5: the field a `CUSTOM_FIELD_CONTROLS_OTHERS` refusal names (the one whose condition the field controls), when it is an id; `undefined` otherwise. */
export function problemDependentFieldId(error: unknown): string | undefined {
  const dependent = problemMember(error, 'dependentFieldId');
  return typeof dependent === 'string' && UUID.test(dependent) ? dependent : undefined;
}

/** `errors.<code>` when the catalog has copy for it, else `errors.UNKNOWN`. Only an API code shape can build a key, so a message of the catalog (`retryAfter`) is never taken for a reason. */
export function problemMessageKey(code: string, hasMessage: (key: string) => boolean): string {
  const key = `errors.${code}`;
  return CODE.test(code) && hasMessage(key) ? key : 'errors.UNKNOWN';
}

/**
 * ADR-0110 §3: the open dependencies a `TICKET_HAS_OPEN_DEPENDENCIES` refusal lists (`openDependencies`), read where `problemCode` reads the code. Only well-formed entries; empty when
 * it lists none.
 */
export function problemOpenDependencies(error: unknown): Array<{ ticketId: string; number: string; productId: string }> {
  const listed = problemMember(error, 'openDependencies');
  return (Array.isArray(listed) ? listed : []).flatMap((item) => {
    const entry = record(item);
    return typeof entry?.ticketId === 'string' && typeof entry.number === 'string' && typeof entry.productId === 'string' ? [{ ticketId: entry.ticketId, number: entry.number, productId: entry.productId }] : [];
  });
}

/** ADR-0120 §7: the products an `ORGANIZATION_CUSTOM_FIELD_IN_USE` refusal names (`productIds`), only the string ones; empty when it names none. */
export function problemProductIds(error: unknown): string[] {
  const listed = problemMember(error, 'productIds');
  return (Array.isArray(listed) ? listed : []).filter((item): item is string => typeof item === 'string');
}
