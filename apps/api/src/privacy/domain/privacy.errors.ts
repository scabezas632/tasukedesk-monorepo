import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and closed reasons only: never who asked, nor what for (golden rule 7).

/** ADR-0191 §2: only the «Responsable de privacidad» attends these requests. */
export class PersonalDataNotAllowedError extends DomainError {
  readonly code = 'PERSONAL_DATA_NOT_ALLOWED';
  constructor() {
    super('The actor cannot attend the requests about personal data');
  }
}

export type PersonalDataRequestField = 'name' | 'email' | 'askedOn' | 'ticketNumber' | 'contactIds' | 'copyAddresses' | 'ticketId' | 'messageId';

/** What of a request cannot be: names the field, never the value. */
export class InvalidPersonalDataRequestError extends DomainError {
  readonly code = 'INVALID_PERSONAL_DATA_REQUEST';
  constructor(readonly field: PersonalDataRequestField) {
    super(`Invalid personal data request: ${field}`, { problemField: { field } });
  }
}

export class PersonalDataRequestNotFoundError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_FOUND';
  constructor() {
    super('The personal data request does not exist');
  }
}

/** It was answered or rejected: a new request takes its place. */
export class PersonalDataRequestClosedError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_CLOSED';
  constructor() {
    super('The personal data request is closed');
  }
}

/** ADR-0191 §1: a deadline is extended once, while it runs, and never the one of a freeze. */
export class PersonalDataRequestNotExtendableError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_EXTENDABLE';
  constructor(readonly reason: 'ALREADY_EXTENDED' | 'EXPIRED' | 'FREEZE') {
    super(`The deadline cannot be extended: ${reason}`);
  }
}

/** Nothing is answered to somebody who may be another person. */
export class PersonalDataIdentityNotCheckedError extends DomainError {
  readonly code = 'PERSONAL_DATA_IDENTITY_NOT_CHECKED';
  constructor() {
    super('The identity of the person is not checked yet');
  }
}

/** ADR-0191 §4: an erasure ends when it is carried out and checked, not when somebody says so. */
export class PersonalDataErasureNotDoneError extends DomainError {
  readonly code = 'PERSONAL_DATA_ERASURE_NOT_DONE';
  constructor() {
    super('The erasure was not carried out');
  }
}

/** ADR-0191 §4: only an erasure says who the person is and what is left out of it. */
export class PersonalDataRequestNotErasureError extends DomainError {
  readonly code = 'PERSONAL_DATA_REQUEST_NOT_ERASURE';
  constructor() {
    super('The personal data request is not an erasure');
  }
}
