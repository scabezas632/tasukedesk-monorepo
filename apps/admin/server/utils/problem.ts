import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import { TENANT_SUSPENDED } from '../../shared/utils/login-error-codes';

/** Codes the login page has copy for (`errors.<code>`). Anything else shows as `UNKNOWN`: a code from outside is never reflected into a page. */
const LOGIN_CODES: ReadonlySet<string> = new Set(['AUTHENTICATION_FAILED', 'RATE_LIMITED', 'IDENTITY_PROVIDER_UNAVAILABLE', 'AUTHENTICATION_NOT_CONFIGURED', 'SIGN_IN_RESTART_REQUIRED', 'IDENTITY_LINKED_TO_ANOTHER_AGENT']);

/**
 * F84: the API answers 403 TENANT_SUSPENDED only to a token Tasuke signed for the agent (Q4), so at sign-in it comes from `GET /v1/me` once the session opened: the agent proved
 * who they are. A sign-in that merely names a suspended organization is refused by the API as an unknown one (the generic 401) and never reaches this.
 */
export const isTenantSuspended = (error: unknown): boolean => error instanceof TasukeApiError && error.status === 403 && error.code === TENANT_SUSPENDED;

export function loginFailureCode(error: unknown): string {
  if (error instanceof TasukeNetworkError) return 'API_UNREACHABLE';
  if (isTenantSuspended(error)) return TENANT_SUSPENDED;
  if (error instanceof TasukeApiError && LOGIN_CODES.has(error.code)) return error.code;
  return 'UNKNOWN';
}

export interface BffProblem {
  readonly statusCode: number;
  readonly data: {
    readonly code: string;
    readonly title?: string;
    readonly detail?: string;
    readonly instance?: string;
    readonly type?: string;
    readonly traceId?: string;
    readonly errors?: ReadonlyArray<{ readonly pointer: string; readonly detail: string; readonly code?: string }>;
    /** The input a field-scoped refusal names, and its fixed reason code: what the panel reads instead of `detail`. */
    readonly field?: string;
    readonly reason?: string;
    /** The other extension members of the problem (the `openDependencies` of a `TICKET_HAS_OPEN_DEPENDENCIES` refusal, ADR-0110), JSON-safe values only. */
    readonly [member: string]: unknown;
  };
  readonly headers?: Record<string, string>;
}

/**
 * The answer of the BFF to a failed call of the API: the status and the Problem Details of the API as they are (the API's problem is already free of personal data),
 * plus `Retry-After` when there is one. An API that cannot be reached is a 503 `API_UNREACHABLE`. A fault of the BFF itself is not a problem to forward:
 * `undefined`, so the caller rethrows it and Nitro answers 500.
 */
export function problemOf(error: unknown): BffProblem | undefined {
  if (error instanceof TasukeNetworkError) return { statusCode: 503, data: { code: 'API_UNREACHABLE' } };
  if (!(error instanceof TasukeApiError)) return undefined;
  const data: Mutable<BffProblem['data']> = { code: error.code };
  if (error.title !== '') data.title = error.title;
  if (error.detail !== '') data.detail = error.detail;
  if (error.instance !== undefined) data.instance = error.instance;
  if (error.type !== 'about:blank') data.type = error.type;
  if (error.traceId !== undefined) data.traceId = error.traceId;
  if (error.errors.length > 0) data.errors = error.errors;
  if (error.field !== undefined) data.field = error.field;
  if (error.reason !== undefined) data.reason = error.reason;
  for (const [member, value] of Object.entries(error.members)) {
    if (member in data || PARSED_MEMBERS.has(member) || INTERNAL_MEMBERS.has(member)) continue;
    const safe = jsonSafe(value, 0);
    if (safe !== undefined) data[member] = safe;
  }
  return {
    statusCode: error.status,
    data,
    ...(error.retryAfterSeconds === undefined ? {} : { headers: { 'retry-after': String(error.retryAfterSeconds) } }),
  };
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** Members the SDK already parsed into its own properties: forwarded from those, never again from the raw body. */
const PARSED_MEMBERS: ReadonlySet<string> = new Set(['code', 'title', 'detail', 'instance', 'type', 'status', 'traceId', 'errors', 'field', 'reason']);
/** Names that would carry the internals of a fault rather than a refusal: never forwarded, whatever the API sent. */
const INTERNAL_MEMBERS: ReadonlySet<string> = new Set(['stack', 'cause']);
const MAX_MEMBER_DEPTH = 8;

/** A copy with only what JSON can carry (strings, finite numbers, booleans, null, arrays and plain objects), nested at most 8 levels; `undefined` for anything else. */
function jsonSafe(value: unknown, depth: number): unknown {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (depth >= MAX_MEMBER_DEPTH || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) return value.flatMap((item) => {
    const safe = jsonSafe(item, depth + 1);
    return safe === undefined ? [] : [safe];
  });
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return undefined;
  const entries = Object.entries(value).flatMap(([key, item]) => {
    if (INTERNAL_MEMBERS.has(key)) return [];
    const safe = jsonSafe(item, depth + 1);
    return safe === undefined ? [] : [[key, safe] as const];
  });
  return Object.fromEntries(entries);
}
