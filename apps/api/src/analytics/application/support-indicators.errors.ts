import { DomainError } from '../../shared/kernel/domain-error.js';

/** ADR-0164 §2: the day asked for has not ended in the time zone of the product. Its counts would change, so they are not answered. */
export class SupportDayNotFinishedError extends DomainError {
  readonly code = 'SUPPORT_DAY_NOT_FINISHED';
  constructor() {
    super('The day has not ended in the time zone of the product: ask for a finished one', { problemField: { field: 'date' } });
  }
}

/**
 * ADR-0164: the day holds more tickets than one request reads (`MAX_SUPPORT_DAY_FACTS`). A partial count is never answered. The limit bounds the read and is not a
 * value of the request, so the problem carries no number (golden rule 7).
 */
export class SupportDayTooLargeError extends DomainError {
  readonly code = 'SUPPORT_DAY_TOO_LARGE';
  constructor() {
    super('The day holds too many tickets to count', { problemField: { field: 'date' } });
  }
}
