import { DomainError } from '../../shared/kernel/domain-error.js';

/** What of a card the API names when it refuses it (ADR-0192 §1 to §3). */
export type ReportCardField = 'title' | 'measure' | 'hours' | 'groupings' | 'filters' | 'shape' | 'place';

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
  | 'TIME_NOT_FIRST'
  /** Another card before it has one of its cells. */
  | 'OVERLAPS';

/** A card breaks a rule of ADR-0192. Names the field and a fixed reason, never what was typed (golden rule 7). */
export class InvalidReportCardError extends DomainError {
  readonly code = 'INVALID_REPORT_CARD';
  constructor(
    readonly field: ReportCardField,
    readonly reason: ReportCardFieldReason,
    /** Which card of the dashboard, from 0; none when a card is tried on its own. */
    readonly position?: number,
  ) {
    super(`Invalid report card: ${field} (${reason})`, { problemField: { field: position === undefined ? field : `cards.${String(position)}.${field}`, reason } });
  }
}

export type ReportDashboardField = 'name' | 'periodDays' | 'minimumRole' | 'cards' | 'productIds';
export type ReportDashboardFieldReason = 'REQUIRED' | 'TOO_LONG' | 'TOO_FEW' | 'TOO_MANY' | 'INVALID' | 'REPEATED' | 'ABOVE_OWN_ROLE';

/** A dashboard breaks a rule of ADR-0192. `ABOVE_OWN_ROLE`: nobody publishes for a role above their own (§4). */
export class InvalidReportDashboardError extends DomainError {
  readonly code = 'INVALID_REPORT_DASHBOARD';
  constructor(
    readonly field: ReportDashboardField,
    readonly reason: ReportDashboardFieldReason,
  ) {
    super(`Invalid report dashboard: ${field} (${reason})`, { problemField: { field, reason } });
  }
}

/** No such dashboard in the product, or one the caller may not see (a 404 either way: nobody learns it exists). */
export class ReportDashboardNotFoundError extends DomainError {
  readonly code = 'REPORT_DASHBOARD_NOT_FOUND';
  constructor() {
    super('No such report dashboard');
  }
}

/** No such card in the dashboard, or one with figures by agent that the caller may not see (a 404 either way, as the dashboard). */
export class ReportCardNotFoundError extends DomainError {
  readonly code = 'REPORT_CARD_NOT_FOUND';
  constructor() {
    super('No such report card');
  }
}

/** The period holds more than one card reads (ADR-0192 §5). A figure is never partial, so it is refused: a shorter period fits, and a filter would not help. */
export class ReportPeriodTooLargeError extends DomainError {
  readonly code = 'REPORT_PERIOD_TOO_LARGE';
  constructor() {
    super('The period holds too much to report: choose a shorter one', { problemField: { field: 'from' } });
  }
}

/** The product, or the organization (ADR-0192 §8), already keeps the most dashboards it may. */
export class ReportDashboardLimitReachedError extends DomainError {
  readonly code = 'REPORT_DASHBOARD_LIMIT_REACHED';
  constructor(
    readonly limit: number,
    owner: 'product' | 'organization' = 'product',
  ) {
    super(`The ${owner} already keeps ${String(limit)} report dashboards`);
  }
}
