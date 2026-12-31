import { DomainError } from '../../shared/kernel/domain-error.js';

/** What of a card the API names when it refuses it (ADR-0192 §1 to §3). */
export type ReportCardField = 'title' | 'measure' | 'hours' | 'groupings' | 'filters' | 'shape' | 'width';

export type ReportCardFieldReason =
  | 'REQUIRED'
  | 'TOO_LONG'
  | 'TOO_MANY'
  | 'INVALID'
  | 'REPEATED'
  /** The measure has no such dimension, or is not a time. */
  | 'NOT_FOR_MEASURE'
  /** A figure has no groups, bars need one and a line needs the time. */
  | 'NOT_FOR_GROUPINGS'
  | 'TIME_NOT_FIRST';

/** A card breaks a rule of ADR-0192. Names the field and a fixed reason, never what was typed (golden rule 7). */
export class InvalidReportCardError extends DomainError {
  readonly code = 'INVALID_REPORT_CARD';
  constructor(
    readonly field: ReportCardField,
    readonly reason: ReportCardFieldReason,
  ) {
    super(`Invalid report card: ${field} (${reason})`, { problemField: { field, reason } });
  }
}
