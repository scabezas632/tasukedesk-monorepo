import { DomainError } from '../../shared/kernel/domain-error.js';

/** A setting of the public pages that cannot be: names the field, never the value (golden rule 7). */
export class InvalidStatusPageDataError extends DomainError {
  readonly code = 'INVALID_STATUS_PAGE_DATA';
  constructor(readonly field: 'slug' | 'timeZone') {
    super(`Invalid status page data: ${field}`, { problemField: { field } });
  }
}

/** ADR-0173 §8: a link of a system never leads to the page of another. */
export class StatusPageAddressTakenError extends DomainError {
  readonly code = 'STATUS_PAGE_ADDRESS_TAKEN';
  constructor() {
    super('Another status page has that address', { problemField: { field: 'slug' } });
  }
}
