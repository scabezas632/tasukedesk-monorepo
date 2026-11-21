import { CustomFieldErrorReason } from './generated/models.js';
import type { CustomFieldError } from './generated/models.js';

/** One invalid field of a validation problem: `pointer` is a JSON Pointer in URI-fragment form. */
export interface FieldProblem {
  readonly pointer: string;
  readonly detail: string;
  readonly code?: string;
}

export interface TasukeApiErrorInit {
  status: number;
  code?: string | undefined;
  type?: string | undefined;
  title?: string | undefined;
  detail?: string | undefined;
  instance?: string | undefined;
  traceId?: string | undefined;
  errors?: readonly FieldProblem[] | undefined;
  field?: string | undefined;
  reason?: string | undefined;
  retryAfterSeconds?: number | undefined;
  members?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * Every non-2xx answer of the API (RFC 9457 problem or not). Clients localize through `code`, never by
 * parsing `title` or `detail` (ADR-0014).
 */
export class TasukeApiError extends Error {
  readonly status: number;
  /** Stable domain error code; `UNKNOWN` when the body was not a problem. */
  readonly code: string;
  readonly type: string;
  readonly title: string;
  readonly detail: string;
  readonly instance: string | undefined;
  readonly traceId: string | undefined;
  readonly errors: readonly FieldProblem[];
  /** The input a field-scoped refusal names (`INVALID_PRODUCT_DATA` → `timeZone`): read it instead of parsing `detail`. Never a value. */
  readonly field: string | undefined;
  /** The fixed reason code of that refusal, when it has one (`INVALID_SLA_SETTINGS` → `INVALID_HOLIDAY`). */
  readonly reason: string | undefined;
  /** Seconds to wait, from a `Retry-After` header in delay-seconds form (a 429 or a 503), at most a day; `undefined` when absent or in any other form. */
  readonly retryAfterSeconds: number | undefined;
  /**
   * Every member of the problem body outside the RFC 9457 standard ones (`type`, `title`, `status`, `detail`, `instance`), as parsed JSON: `code`, `traceId`, and
   * the extensions a problem carries.
   */
  readonly members: Readonly<Record<string, unknown>>;

  constructor(init: TasukeApiErrorInit) {
    super(init.detail ?? init.title ?? `HTTP ${init.status}`);
    this.name = 'TasukeApiError';
    this.status = init.status;
    this.code = init.code ?? 'UNKNOWN';
    this.type = init.type ?? 'about:blank';
    this.title = init.title ?? '';
    this.detail = init.detail ?? '';
    this.instance = init.instance;
    this.traceId = init.traceId;
    this.errors = init.errors ?? [];
    this.field = init.field;
    this.reason = init.reason;
    this.retryAfterSeconds = init.retryAfterSeconds;
    this.members = Object.freeze({ ...init.members });
  }
}

const NO_RESPONSE_MESSAGE = 'The request to Tasuke Desk failed before a response was received';

/**
 * The request did not produce a usable answer: offline, DNS, CORS, connection reset, a body that broke
 * mid-stream, or a success body that is not valid JSON. `cause` never carries body content.
 *
 * `status` tells the two families apart. It is `undefined` when no response arrived (the request may not
 * have reached the server). It is the HTTP status when the server did answer but the body could not be
 * read: after a 2xx the operation was very likely applied, so a caller must not blindly retry a
 * non-idempotent write.
 */
export class TasukeNetworkError extends Error {
  readonly status: number | undefined;

  constructor(cause: unknown, message: string = NO_RESPONSE_MESSAGE, status?: number) {
    super(message, { cause });
    this.name = 'TasukeNetworkError';
    this.status = status;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

function toFieldProblem(entry: unknown): FieldProblem {
  const record = isRecord(entry) ? entry : {};
  const code = str(record['code']);
  return {
    pointer: str(record['pointer']) ?? '#',
    detail: str(record['detail']) ?? '',
    ...(code !== undefined && { code }),
  };
}

/** The longest wait the client reports: a header that asks for more (a mistake, or something hostile) is bounded to a day. */
export const MAX_RETRY_AFTER_SECONDS = 86_400;

/** `Retry-After` as whole seconds (RFC 9110 delay-seconds), at most a day; the HTTP-date form and anything that is not plain digits are not read. */
function retryAfterSecondsOf(response: Response): number | undefined {
  const value = response.headers.get('retry-after')?.trim();
  if (value === undefined || !/^\d+$/.test(value)) return undefined;
  return Math.min(Number(value), MAX_RETRY_AFTER_SECONDS);
}

/** Called by the fetch mutator for every non-2xx response. */
export async function toApiError(response: Response): Promise<TasukeApiError> {
  const retryAfterSeconds = retryAfterSecondsOf(response);
  const isProblem = (response.headers.get('content-type') ?? '').toLowerCase().includes('application/problem+json');
  let body: unknown;
  if (isProblem) {
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
  } else {
    // Never leave an unread body behind: in Node the connection is not released until it is consumed.
    await response.body?.cancel().catch(() => undefined);
  }
  if (!isRecord(body)) return new TasukeApiError({ status: response.status, retryAfterSeconds });
  const errors = Array.isArray(body['errors']) ? (body['errors'] as unknown[]).filter(isRecord).map(toFieldProblem) : [];
  return new TasukeApiError({
    status: response.status,
    code: str(body['code']),
    type: str(body['type']),
    title: str(body['title']),
    detail: str(body['detail']),
    instance: str(body['instance']),
    traceId: str(body['traceId']),
    errors,
    field: str(body['field']),
    reason: str(body['reason']),
    retryAfterSeconds,
    members: membersOf(body),
  });
}

const STANDARD_MEMBERS: ReadonlySet<string> = new Set(['type', 'title', 'status', 'detail', 'instance']);

function membersOf(body: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(body).filter(([name]) => !STANDARD_MEMBERS.has(name)));
}

const CUSTOM_FIELD_REASONS: ReadonlySet<unknown> = new Set(Object.values(CustomFieldErrorReason));
const CUSTOM_FIELD_CODES: ReadonlySet<string> = new Set(['CUSTOM_FIELD_INVALID', 'CUSTOM_FIELD_NOT_AVAILABLE']);
const isCustomFieldError = (value: unknown): value is CustomFieldError => isRecord(value) && typeof value['key'] === 'string' && CUSTOM_FIELD_REASONS.has(value['reason']);

/**
 * The keys a 422 `CUSTOM_FIELD_INVALID` or `CUSTOM_FIELD_NOT_AVAILABLE` refuses (ADR-0118 §3), each with its fixed reason and never a value, in catalog order. An
 * entry that cannot be read, or with a reason this client does not know yet, is left out. `undefined` for any other error, or when the member is not a list.
 */
export function customFieldErrorsOf(error: TasukeApiError): readonly CustomFieldError[] | undefined {
  const errors = CUSTOM_FIELD_CODES.has(error.code) ? error.members['customFieldErrors'] : undefined;
  return Array.isArray(errors) ? errors.filter(isCustomFieldError).map(({ key, reason }) => ({ key, reason })) : undefined;
}
