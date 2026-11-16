import { DomainError } from '../../shared/kernel/domain-error.js';

/**
 * ADR-0114: the period asked for holds more tickets than the report reads (`MAX_TIME_IN_STATUS_FACTS`). The report never answers a partial figure, so it refuses
 * and names `from`: a shorter period fits. The limit is a bound of the read, not a value of the request, so the problem carries no number (golden rule 7).
 */
export class TimeInStatusPeriodTooLargeError extends DomainError {
  readonly code = 'TIME_IN_STATUS_PERIOD_TOO_LARGE';
  constructor() {
    super('The period holds too many tickets to report: choose a shorter one', { problemField: { field: 'from' } });
  }
}
