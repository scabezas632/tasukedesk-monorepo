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

/** Called by the fetch mutator for every non-2xx response. */
export async function toApiError(response: Response): Promise<TasukeApiError> {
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
  if (!isRecord(body)) return new TasukeApiError({ status: response.status });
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
  });
}
