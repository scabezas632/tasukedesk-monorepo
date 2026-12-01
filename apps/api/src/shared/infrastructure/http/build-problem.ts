// Pure Problem Details assembly (RFC 9457, ADR-0014). No Nest imports: unit-tested directly.
import { STATUS_CODES } from 'node:http';
import type { ProblemDetails, ValidationProblemDetails } from '@tasuke/contracts';
import { ValidationFailedError } from '../../kernel/domain-error.js';
import type { DomainError } from '../../kernel/domain-error.js';
import { problemRowFor } from './domain-error-problems.js';
import { toFieldProblems, toPointer } from './validation-problems.js';
import type { SchemaIssue } from './validation-problems.js';

/** What went wrong, already classified by the filter. */
export type ProblemSource =
  | { readonly kind: 'domain'; readonly error: DomainError }
  | { readonly kind: 'validation'; readonly issues: readonly SchemaIssue[] }
  | { readonly kind: 'http'; readonly status: number; readonly errorCode?: string }
  | { readonly kind: 'unknown' };

export interface ProblemContext {
  /** Namespace of `type` URIs (`PROBLEM_TYPE_BASE_URI`). */
  readonly baseUri: string;
  /** Request path without query string. */
  readonly instance: string;
  readonly traceId?: string;
}

export interface ProblemOutcome {
  readonly problem: ProblemDetails | ValidationProblemDetails;
  readonly level: 'warn' | 'error';
  readonly logCode?: string;
  /** The error opted into `field`/`reason` members that break the contract, so they were left out of the problem. */
  readonly droppedProblemField?: true;
}

const GENERIC_5XX = 'An unexpected error occurred';

const typeOf = (baseUri: string, code: string): string =>
  `${baseUri}/${code.toLowerCase().replaceAll('_', '-')}`;

type Base = Pick<ProblemDetails, 'instance'> & { traceId?: string };

function generic(status: number, base: Base): ProblemDetails {
  return {
    type: 'about:blank',
    title: STATUS_CODES[status] ?? 'Internal Server Error',
    status,
    detail: GENERIC_5XX,
    ...base,
  };
}

// The patterns of the `field` and `reason` members in the ProblemDetails contract: identifiers (a dotted path for a nested input) and a SCREAMING_SNAKE_CASE
// code, never a value.
const FIELD_MEMBER = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z][A-Za-z0-9]*)*$/;

/** The members RFC 9457 and this API define: an error's own members never take one of these names. */
export const RESERVED_PROBLEM_MEMBERS = ['type', 'title', 'status', 'detail', 'instance', 'code', 'traceId', 'field', 'reason', 'errors'] as const;

/** The extension members an error opted into (ADR-0107: the contrast violations of a widget appearance), without any standard name. */
function extensionMembers(error: DomainError): Readonly<Record<string, unknown>> {
  const members = error.problemMembers;
  if (members === undefined) return {};
  return Object.fromEntries(Object.entries(members).filter(([name]) => !(RESERVED_PROBLEM_MEMBERS as readonly string[]).includes(name)));
}
const REASON_MEMBER = /^[A-Z][A-Z0-9_]*$/;

/**
 * The `field` and `reason` members of a field-scoped refusal, or the `reason` alone of a refusal of the whole resource: only what the error opted into (a field
 * name and a fixed code), never a value. Members that break
 * the contract are dropped whole (`dropped`, for the filter to log without them) rather than risk a value on the wire.
 */
function problemFieldMembers(error: DomainError): { readonly members: Pick<ProblemDetails, 'field' | 'reason'>; readonly dropped: boolean } {
  const scoped = error.problemField;
  if (scoped === undefined) return { members: {}, dropped: false };
  const { field, reason } = scoped;
  const conforms = (field !== undefined || reason !== undefined) && (field === undefined || FIELD_MEMBER.test(field)) && (reason === undefined || REASON_MEMBER.test(reason));
  if (!conforms) return { members: {}, dropped: true };
  return { members: { ...(field !== undefined && { field }), ...(reason !== undefined && { reason }) }, dropped: false };
}

/** `422 VALIDATION_FAILED`: the same problem whether the schema or a use case (`ValidationFailedError`) refused the input. */
function validationProblem(errors: ValidationProblemDetails['errors'], ctx: ProblemContext, base: Base): ProblemOutcome {
  return {
    level: 'warn',
    logCode: 'VALIDATION_FAILED',
    problem: {
      type: typeOf(ctx.baseUri, 'VALIDATION_FAILED'),
      title: 'Validation failed',
      status: 422,
      detail: 'The request is not valid',
      code: 'VALIDATION_FAILED',
      ...base,
      errors,
    },
  };
}

export function buildProblem(source: ProblemSource, ctx: ProblemContext): ProblemOutcome {
  const base: Base = { instance: ctx.instance, ...(ctx.traceId !== undefined && { traceId: ctx.traceId }) };

  switch (source.kind) {
    case 'domain': {
      if (source.error instanceof ValidationFailedError) return validationProblem([{ pointer: toPointer([source.error.field]), detail: 'validation.invalid' }], ctx, base);
      const row = problemRowFor(source.error);
      if (row === undefined) {
        // Unmapped: the completeness test prevents it; never leak the message.
        return { level: 'error', logCode: source.error.code, problem: generic(500, base) };
      }
      const is5xx = row.status >= 500;
      const scoped = is5xx ? { members: {}, dropped: false } : problemFieldMembers(source.error);
      return {
        level: is5xx ? 'error' : 'warn',
        logCode: source.error.code,
        ...(scoped.dropped && { droppedProblemField: true as const }),
        problem: {
          ...(!is5xx && extensionMembers(source.error)),
          type: typeOf(ctx.baseUri, source.error.code),
          title: row.title,
          status: row.status,
          detail: is5xx ? GENERIC_5XX : source.error.message, // domain messages are PII-free by contract
          code: source.error.code,
          ...scoped.members,
          ...base,
        },
      };
    }
    case 'validation':
      return validationProblem(toFieldProblems(source.issues), ctx, base);
    case 'http': {
      if (source.status >= 500) return { level: 'error', problem: generic(source.status, base) };
      const title = STATUS_CODES[source.status] ?? 'Error'; // RFC 9457: about:blank uses the reason phrase
      const { errorCode } = source;
      return {
        level: 'warn',
        ...(errorCode !== undefined && { logCode: errorCode }),
        problem: {
          type: errorCode === undefined ? 'about:blank' : typeOf(ctx.baseUri, errorCode),
          title,
          status: source.status,
          detail: `${title}.`, // never the framework message: it is not reviewed for PII
          ...(errorCode !== undefined && { code: errorCode }),
          ...base,
        },
      };
    }
    case 'unknown':
      return { level: 'error', problem: generic(500, base) };
  }
}
