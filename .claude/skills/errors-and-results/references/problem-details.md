# Problem Details: implementation reference

Rules and member table are in `../SKILL.md`. Snippets were type-checked with TypeScript 6.0
(`strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `nodenext`) against
`@nestjs/common` / `@nestjs/core` 12.1.2, Zod 4.6 and `@opentelemetry/api`. Names are illustrative.
Everything under `infrastructure/http` may import Nest; none of it is domain or application code.

Facts checked in `@nestjs/common` 12.1.2: there is no built-in Problem Details support (the default
body is `{ statusCode, message, error? , errorCode? }`); `HttpExceptionOptions` has `errorCode`;
`StandardSchemaValidationPipe` accepts `exceptionFactory(issues)`; `HttpAdapterHost.httpAdapter`
offers `getRequestUrl`, `setHeader` and `reply`. The HTTP adapter is Express (ADR-0022). **Not
verified here:** that Express keeps a pre-set `application/problem+json` `Content-Type` through Nest's
`reply`; the e2e test below proves it.

## Config

`PROBLEM_TYPE_BASE_URI` is an environment value validated by the Zod env schema (an absolute URL,
for example `https://desk.example.com/problems`). It is a stable identifier namespace; the URIs do
not have to be dereferenceable, but RFC 9457 recommends that they lead to documentation.

## Mapping table, exceptions and conversion

```ts
// infrastructure/http/domain-error-problems.ts
type DomainErrorClass = abstract new (...args: never[]) => DomainError;

export const DOMAIN_ERROR_PROBLEMS = [
  // [class, HTTP status, stable title (English, never localized)]
  [ReplyNotAllowedError, HttpStatus.FORBIDDEN, 'Reply not allowed'],
  [TicketNotFoundError, HttpStatus.NOT_FOUND, 'Ticket not found'],
  [ConcurrencyError, HttpStatus.CONFLICT, 'Concurrent modification'],
  [EmptyReplyError, HttpStatus.UNPROCESSABLE_ENTITY, 'Empty reply'],
] as const satisfies ReadonlyArray<readonly [DomainErrorClass, number, string]>;
```

Add a test that walks every `DomainError` subclass exported by the contexts and fails when one has
no row (keep a list of error modules, or use a registry populated by a base-class helper).

```ts
// infrastructure/http/problem-exceptions.ts
export class DomainProblemException extends HttpException {
  constructor(readonly domainError: DomainError) {
    super(domainError.code, HttpStatus.INTERNAL_SERVER_ERROR); // real status comes from the table
  }
}

export class ValidationProblemException extends HttpException {
  constructor(readonly issues: readonly StandardSchemaV1.Issue[]) {
    super('VALIDATION_FAILED', HttpStatus.BAD_REQUEST);
  }
}

/** The single Result-to-HTTP conversion point; controllers call it, never `throw` per endpoint. */
export function orProblem<T>(result: Result<T, DomainError>): T {
  if (result.isErr()) throw new DomainProblemException(result.unwrapErr());
  return result.unwrap();
}
```

`Result<T, ReplyToCustomerError>` is accepted where `Result<T, DomainError>` is expected, so every
use case result goes through the same helper.

## Validation: issues to `errors[]`

```ts
// wire the pipe (APP_PIPE in AppModule)
new StandardSchemaValidationPipe({ exceptionFactory: (issues) => new ValidationProblemException(issues) });

// infrastructure/http/validation-problems.ts
const escapeSegment = (segment: string) => segment.replaceAll('~', '~0').replaceAll('/', '~1');

/** JSON Pointer in URI-fragment form, like the RFC 9457 example ('#/profile/color'). '#' is the root. */
export function toPointer(path: StandardSchemaV1.Issue['path']): string {
  const segments = (path ?? []).map((segment) =>
    escapeSegment(String(typeof segment === 'object' ? segment.key : segment)));
  return segments.length === 0 ? '#' : `#/${segments.join('/')}`;
}

export function toFieldProblems(issues: readonly StandardSchemaV1.Issue[]): FieldProblem[] {
  return issues.map((issue) => {
    // Zod issues carry `code` at runtime, but the Standard Schema type does not declare it.
    const code = 'code' in issue && typeof issue.code === 'string' ? issue.code : undefined;
    return {
      pointer: toPointer(issue.path),
      // schema messages are i18n keys or codes (zod-4); Zod's default 'unrecognized_keys' text echoes
      // client-sent key names, so it is replaced by a fixed string
      detail: code === 'unrecognized_keys' ? 'Unrecognized property' : issue.message,
      ...(code !== undefined && { code }),
    };
  });
}
```

The pointer is relative to the validated input (body, query object or path params). Never copy
`issue.input` or any received value into the response.

## Pure conversion and the filter

`toProblem` has no request or response objects, so it is unit-tested directly.

```ts
export interface ProblemContext { readonly baseUri: string; readonly instance: string; readonly traceId?: string }
export interface ProblemOutcome { readonly problem: ProblemDetails; readonly level: 'warn' | 'error'; readonly logCode?: string }

const GENERIC_5XX = 'An unexpected error occurred';
const typeOf = (baseUri: string, code: string) => `${baseUri}/${code.toLowerCase().replaceAll('_', '-')}`;

export function toProblem(exception: unknown, ctx: ProblemContext): ProblemOutcome {
  const base = { instance: ctx.instance, ...(ctx.traceId !== undefined && { traceId: ctx.traceId }) };

  const domainError = exception instanceof DomainProblemException ? exception.domainError
    : exception instanceof DomainError ? exception // thrown by mistake: still mapped, but see the filter log
    : undefined;
  if (domainError) {
    const row = DOMAIN_ERROR_PROBLEMS.find(([type]) => domainError instanceof type);
    if (row) {
      const [, status, title] = row;
      return { level: status >= 500 ? 'error' : 'warn', logCode: domainError.code, problem: {
        type: typeOf(ctx.baseUri, domainError.code), title, status,
        detail: status >= 500 ? GENERIC_5XX : domainError.message, // domain messages are PII-free by contract
        code: domainError.code, ...base } };
    }
    return { level: 'error', logCode: domainError.code, problem: generic(500, base) }; // unmapped: the table test prevents it
  }

  if (exception instanceof ValidationProblemException) {
    return { level: 'warn', logCode: 'VALIDATION_FAILED', problem: {
      type: typeOf(ctx.baseUri, 'VALIDATION_FAILED'), title: 'Validation failed', status: 422,
      detail: 'The request is not valid', code: 'VALIDATION_FAILED', ...base,
      errors: toFieldProblems(exception.issues) } };
  }

  if (exception instanceof HttpException) { // Nest built-ins: unknown route, 405, guards, body too large...
    const status = exception.getStatus();
    if (status >= 500) return { level: 'error', problem: generic(status, base) };
    const code = exception.errorCode; // Nest 12 option: new UnauthorizedException('...', { errorCode: 'AUTHENTICATION_REQUIRED' })
    const title = STATUS_CODES[status] ?? 'Error'; // RFC: for about:blank the title is the HTTP reason phrase
    return { level: 'warn', ...(code !== undefined && { logCode: code }), problem: {
      type: code === undefined ? 'about:blank' : typeOf(ctx.baseUri, code), title, status,
      detail: `${title}.`, // never exception.message: framework text is not reviewed for PII
      ...(code !== undefined && { code }), ...base } };
  }

  return { level: 'error', problem: generic(500, base) };
}

function generic(status: number, base: { instance: string; traceId?: string }): ProblemDetails {
  return { type: 'about:blank', title: STATUS_CODES[status] ?? 'Internal Server Error', status, detail: GENERIC_5XX, ...base };
}
```

```ts
// infrastructure/http/problem-details.filter.ts   (APP_FILTER; the only writer of error bodies)
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(
    private readonly httpAdapterHost: HttpAdapterHost, // use the adapter host, not Express types, so the filter stays testable
    @Inject(PROBLEM_TYPE_BASE_URI) private readonly baseUri: string,
    private readonly logger: PinoLogger,
  ) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const http = host.switchToHttp();
    const instance = String(httpAdapter.getRequestUrl(http.getRequest())).split('?')[0] ?? '/'; // no query string
    const traceId = trace.getActiveSpan()?.spanContext().traceId;
    const { problem, level, logCode } = toProblem(exception, {
      baseUri: this.baseUri, instance, ...(traceId !== undefined && { traceId }),
    });

    // Log once, here (observability-logging). Constant message, ids and codes in fields; `err` only for 5xx.
    this.logger[level](
      { status: problem.status, ...(logCode !== undefined && { code: logCode }), ...(level === 'error' && { err: exception }) },
      'request_failed',
    );

    const response = http.getResponse();
    httpAdapter.setHeader(response, 'Content-Type', 'application/problem+json');
    httpAdapter.reply(response, problem, problem.status);
  }
}
```

Registration: one `APP_FILTER` provider. With a single catch-all there is no filter-order issue;
if specific filters are added later, declare the catch-all first (`nestjs`).
A `DomainError` reaching the filter without `orProblem` means a use case threw an expected outcome:
the filter still answers correctly, and the table test plus review should remove the throw.

## Contracts (`packages/contracts`)

```ts
export const fieldProblemSchema = z.object({
  pointer: z.string(), // '#/profile/color'
  detail: z.string(),
  code: z.string().optional(),
});

export const problemDetailsSchema = z
  .object({
    type: z.string(), // absolute URI or 'about:blank'
    title: z.string(),
    status: z.number().int().min(400).max(599),
    detail: z.string(),
    instance: z.string(), // path without query string
    code: z.string().optional(), // domain error code
    traceId: z.string().optional(),
  })
  .meta({ id: 'ProblemDetails' });
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

export const validationProblemDetailsSchema = problemDetailsSchema
  .extend({ code: z.literal('VALIDATION_FAILED'), errors: z.array(fieldProblemSchema).min(1) })
  .meta({ id: 'ValidationProblemDetails' });
```

`ApiProblems(...)`, the sibling of `@ApiOk`, applies `@ApiResponse({ status, standardSchema })` for
each listed status with `problemDetailsSchema` (and `validationProblemDetailsSchema` for 422) and
declares the `application/problem+json` media type. **Unverified:** whether `@nestjs/swagger` 12
lets a native Standard Schema response declare a media type other than `application/json`; confirm
when `apps/api` is scaffolded (ADR-0013 already flags the `.meta({ id })` naming check). If it
cannot, post-process the generated document in the `api#openapi` entry point.

## @tasuke/sdk (no Zod, no oxide.ts)

```ts
export class TasukeApiError extends Error {
  readonly status: number; readonly code: string; readonly type: string; readonly title: string;
  readonly detail: string; readonly instance: string | undefined; readonly traceId: string | undefined;
  readonly errors: readonly FieldProblem[];
  constructor(init: {
    status: number; code?: string | undefined; type?: string | undefined; title?: string | undefined;
    detail?: string | undefined; instance?: string | undefined; traceId?: string | undefined;
    errors?: readonly FieldProblem[] | undefined;
  }) {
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

/** Called by the orval mutator for every non-2xx response. */
export async function toApiError(response: Response): Promise<TasukeApiError> {
  const isProblem = (response.headers.get('content-type') ?? '').toLowerCase().includes('application/problem+json');
  let body: unknown;
  if (isProblem) {
    try { body = await response.json(); } catch { body = undefined; }
  }
  if (!isRecord(body)) return new TasukeApiError({ status: response.status }); // code: 'UNKNOWN'
  const errors = Array.isArray(body.errors)
    ? body.errors.filter(isRecord).map((e) => ({
        pointer: str(e.pointer) ?? '#', detail: str(e.detail) ?? '', ...(str(e.code) !== undefined && { code: str(e.code)! }),
      }))
    : [];
  return new TasukeApiError({
    status: response.status, code: str(body.code), type: str(body.type), title: str(body.title),
    detail: str(body.detail), instance: str(body.instance), traceId: str(body.traceId), errors,
  });
}
// isRecord / str are the tiny guards from the typescript skill: unknown at the edge, narrowed by hand.
```

Tests: a table of `Response` fixtures (problem with code, validation problem with `errors`, problem
without extensions, HTML 502 from a proxy, JSON that is not a problem, invalid JSON with the problem
media type) asserting the resulting fields and `code: 'UNKNOWN'` for the last four.

## Nuxt BFF

```ts
// apps/admin/server/utils/errors.ts
export function toH3Error(err: unknown): Error {
  if (err instanceof TasukeApiError) {
    return createError({
      statusCode: err.status,
      // the problem is already PII-free; forward it as data, keep Nuxt's own statusMessage
      data: { type: err.type, title: err.title, detail: err.detail, instance: err.instance,
              code: err.code, traceId: err.traceId, errors: err.errors },
    });
  }
  throw err; // not an API error: a bug or a BFF fault, let Nitro answer 500
}
```

The UI reads `error.value?.data?.code`, shows `t('errors.' + code)` (fallback `errors.UNKNOWN`),
maps `data.errors[].pointer` to form fields, and may show `traceId` as a support reference. It never
renders `title` or `detail`.

## HTTP tests

```ts
@Controller()
class ThrowingController {
  @Get('/domain') domain() { return orProblem(Err(new ReplyNotAllowedError())); }
  @Get('/boom') boom(): never { throw new Error('secret internal detail with canary-1@example.test'); }
  @Post('/validated') validated(@Body({ schema: bodySchema }) _: unknown) { return {}; }
}

it('answers a domain Err as application/problem+json', async () => {
  const res = await request(app.getHttpServer()).get('/domain?email=canary-1@example.test').expect(403);
  expect(res.headers['content-type']).toContain('application/problem+json');
  expect(problemDetailsSchema.parse(res.body)).toMatchObject({
    type: `${baseUri}/reply-not-allowed`, title: 'Reply not allowed', status: 403,
    code: 'REPLY_NOT_ALLOWED', instance: '/domain',
  });
  expect(JSON.stringify(res.body)).not.toContain('canary-1'); // no query string, no PII
});

it('hides the cause of an unexpected fault', async () => {
  const res = await request(app.getHttpServer()).get('/boom').expect(500);
  expect(res.body.detail).toBe('An unexpected error occurred');
  expect(JSON.stringify(res.body)).not.toContain('secret internal detail');
});

it('reports validation failures with JSON pointers', async () => {
  const res = await request(app.getHttpServer()).post('/validated').send({ profile: { color: 'x' } }).expect(422);
  expect(validationProblemDetailsSchema.parse(res.body).errors[0]?.pointer).toBe('#/profile/color');
});

it('converts Nest built-in errors (unknown route)', async () => {
  const res = await request(app.getHttpServer()).get('/nope').expect(404);
  expect(res.body).toMatchObject({ type: 'about:blank', title: 'Not Found', status: 404 });
});
```

Build the app with the same `configureApp(app)` and global providers as `main.ts` (`nestjs`).
