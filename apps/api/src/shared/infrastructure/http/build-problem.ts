// Pure Problem Details assembly (RFC 9457, ADR-0014). No Nest imports: unit-tested directly.
import { STATUS_CODES } from 'node:http';
import type { ProblemDetails, ValidationProblemDetails } from '@tasuke/contracts';
import type { DomainError } from '../../kernel/domain-error.js';
import { problemRowFor } from './domain-error-problems.js';
import { toFieldProblems } from './validation-problems.js';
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

/** The `field` and `reason` members of a field-scoped refusal: only what the error opted into (a field name and a fixed code), never a value. */
function problemFieldMembers(error: DomainError): Pick<ProblemDetails, 'field' | 'reason'> {
  const scoped = error.problemField;
  if (scoped === undefined) return {};
  return { field: scoped.field, ...(scoped.reason !== undefined && { reason: scoped.reason }) };
}

export function buildProblem(source: ProblemSource, ctx: ProblemContext): ProblemOutcome {
  const base: Base = { instance: ctx.instance, ...(ctx.traceId !== undefined && { traceId: ctx.traceId }) };

  switch (source.kind) {
    case 'domain': {
      const row = problemRowFor(source.error);
      if (row === undefined) {
        // Unmapped: the completeness test prevents it; never leak the message.
        return { level: 'error', logCode: source.error.code, problem: generic(500, base) };
      }
      const is5xx = row.status >= 500;
      return {
        level: is5xx ? 'error' : 'warn',
        logCode: source.error.code,
        problem: {
          type: typeOf(ctx.baseUri, source.error.code),
          title: row.title,
          status: row.status,
          detail: is5xx ? GENERIC_5XX : source.error.message, // domain messages are PII-free by contract
          code: source.error.code,
          ...(!is5xx && problemFieldMembers(source.error)),
          ...base,
        },
      };
    }
    case 'validation':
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
          errors: toFieldProblems(source.issues),
        },
      };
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
